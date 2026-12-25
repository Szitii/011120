import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";

import { chatPrefsStorageKey, parseChatPreferences, patchChatPreferences, serializeChatPreferences,
  type ChatLocalPreference, type ChatPreferenceMap } from "./chat-preference-model";
export type { ChatLocalPreference, ChatPreferenceMap } from "./chat-preference-model";

const EMPTY_CHAT_PREFERENCES: ChatPreferenceMap = {};

const listeners = new Map<string, Set<(prefs: ChatPreferenceMap) => void>>();
const writes = new Map<string, Promise<unknown>>();

function writePreferences(key: string, chatId: string, patch: ChatLocalPreference, onlyWhenChanged = false) {
  const writing = (writes.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const previous = parseChatPreferences(await AsyncStorage.getItem(key));
    if (onlyWhenChanged) {
      const prev = previous[chatId];
      const matchesUnread = patch.unreadReminder === undefined || prev?.unreadReminder === patch.unreadReminder;
      const matchesHidden = !("hiddenAt" in patch) || prev?.hiddenAt === patch.hiddenAt;
      if (matchesUnread && matchesHidden) return previous;
    }
    const next = patchChatPreferences(previous, chatId, patch);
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

export function saveChatPreference(ownerId: string, chatId: string, patch: ChatLocalPreference) {
  return writePreferences(chatPrefsStorageKey(ownerId), chatId, patch);
}

export function clearChatUnreadReminder(ownerId: string, chatId: string) {
  return writePreferences(chatPrefsStorageKey(ownerId), chatId, { unreadReminder: false, hiddenAt: undefined }, true);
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
