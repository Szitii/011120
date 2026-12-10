import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";

export interface ChatLocalPreference {
  pinned?: boolean;
  muted?: boolean;
}

export type ChatPreferenceMap = Record<string, ChatLocalPreference>;

const EMPTY_CHAT_PREFERENCES: ChatPreferenceMap = {};

export function chatPrefsStorageKey(ownerId: string): string {
  return `companion:chat-prefs:v1:${ownerId}`;
}

export function parseChatPreferences(raw: string | null): ChatPreferenceMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const record = (
      "items" in parsed && parsed.items && typeof parsed.items === "object" && !Array.isArray(parsed.items)
        ? parsed.items
        : parsed
    ) as Record<string, unknown>;
    const next: ChatPreferenceMap = {};
    for (const [chatId, value] of Object.entries(record)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const entry = value as Record<string, unknown>;
      const pinned = entry.pinned === true;
      const muted = entry.muted === true;
      if (pinned || muted) {
        next[chatId] = { pinned, muted };
      }
    }
    return next;
  } catch {
    return {};
  }
}

export function serializeChatPreferences(prefs: ChatPreferenceMap): string {
  const cleaned: ChatPreferenceMap = {};
  for (const [chatId, pref] of Object.entries(prefs)) {
    if (pref.pinned || pref.muted) {
      cleaned[chatId] = { pinned: Boolean(pref.pinned), muted: Boolean(pref.muted) };
    }
  }
  return JSON.stringify({ schemaVersion: 1, items: cleaned });
}

const listeners = new Map<string, Set<(prefs: ChatPreferenceMap) => void>>();
const writes = new Map<string, Promise<unknown>>();

export function patchChatPreferences(prefs: ChatPreferenceMap, chatId: string, patch: ChatLocalPreference): ChatPreferenceMap {
  const { pinned = false, muted = false } = { ...prefs[chatId], ...patch };
  const next = { ...prefs };
  if (pinned || muted) next[chatId] = { pinned, muted };
  else delete next[chatId];
  return next;
}

function writePreferences(key: string, chatId: string, patch: ChatLocalPreference) {
  const writing = (writes.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const next = patchChatPreferences(parseChatPreferences(await AsyncStorage.getItem(key)), chatId, patch);
    if (Object.keys(next).length) await AsyncStorage.setItem(key, serializeChatPreferences(next));
    else await AsyncStorage.removeItem(key);
    listeners.get(key)?.forEach(listener => listener(next));
    return next;
  });
  writes.set(key, writing);
  const finish = () => { if (writes.get(key) === writing) writes.delete(key); };
  void writing.then(finish, finish);
  return writing;
}

export function useChatPreferences(ownerId?: string) {
  const key = ownerId ? chatPrefsStorageKey(ownerId) : undefined;
  const [snapshot, setSnapshot] = useState<{ key: string; prefs?: ChatPreferenceMap; failed?: boolean }>();
  const [busyKey, setBusyKey] = useState<string>();
  const [reloadCount, reload] = useState(0);
  const scope = useRef<{ key: string; confirmed?: ChatPreferenceMap; pending: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!key) return;
    const entry = { key, pending: false } as NonNullable<typeof scope.current>;
    scope.current = entry;
    setBusyKey(undefined);
    let subscribers = listeners.get(key);
    if (!subscribers) listeners.set(key, subscribers = new Set());
    const publish = (prefs: ChatPreferenceMap) => {
      entry.confirmed = prefs;
      if (scope.current === entry) setSnapshot({ key, prefs });
    };
    subscribers.add(publish);
    void (writes.get(key) ?? Promise.resolve()).catch(() => undefined)
      .then(() => AsyncStorage.getItem(key)).then(raw => {
        if (scope.current === entry && !entry.confirmed) publish(parseChatPreferences(raw));
      }).catch(() => {
        if (scope.current === entry && !entry.confirmed) setSnapshot({ key, failed: true });
      });
    return () => {
      if (scope.current === entry) scope.current = undefined;
      subscribers.delete(publish);
      if (!subscribers.size) listeners.delete(key);
    };
  }, [key, reloadCount]);

  const update = useCallback(async (chatId: string, patch: ChatLocalPreference) => {
    const entry = scope.current;
    if (!entry?.confirmed || entry.key !== key || entry.pending) return;
    entry.pending = true;
    setBusyKey(entry.key);
    setSnapshot({ key: entry.key, prefs: patchChatPreferences(entry.confirmed, chatId, patch) });
    try {
      await writePreferences(entry.key, chatId, patch);
    } catch (failure) {
      if (scope.current === entry) setSnapshot({ key: entry.key, prefs: entry.confirmed });
      throw failure;
    } finally {
      entry.pending = false;
      if (scope.current === entry) setBusyKey(undefined);
    }
  }, [key]);

  const current = snapshot?.key === key ? snapshot : undefined;
  return {
    prefs: current?.prefs ?? EMPTY_CHAT_PREFERENCES,
    ready: !!current?.prefs,
    failed: !!current?.failed,
    busy: key !== undefined && busyKey === key,
    retry: () => reload(value => value + 1),
    update,
  };
}
