export interface ChatLocalPreference {
  pinned?: boolean;
  muted?: boolean;
  unreadReminder?: boolean;
}

export type ChatPreferenceMap = Record<string, ChatLocalPreference>;

export function chatPrefsStorageKey(ownerId: string): string {
  return `companion:chat-prefs:v1:${ownerId}`;
}

export function dmPreferenceKey(dmId: string): string {
  return `dm:${dmId}`;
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
      const unreadReminder = entry.unreadReminder === true;
      if (pinned || muted || unreadReminder) {
        Object.defineProperty(next, chatId, {
          value: { pinned, muted, ...(unreadReminder ? { unreadReminder } : {}) }, enumerable: true, configurable: true, writable: true,
        });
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
    if (pref.pinned || pref.muted || pref.unreadReminder) {
      Object.defineProperty(cleaned, chatId, {
        value: { pinned: !!pref.pinned, muted: !!pref.muted, ...(pref.unreadReminder ? { unreadReminder: true } : {}) },
        enumerable: true,
      });
    }
  }
  return JSON.stringify({ schemaVersion: 1, items: cleaned });
}

export function patchChatPreferences(prefs: ChatPreferenceMap, chatId: string, patch: ChatLocalPreference): ChatPreferenceMap {
  const { pinned = false, muted = false, unreadReminder = false } = { ...prefs[chatId], ...patch };
  const next = { ...prefs };
  if (pinned || muted || unreadReminder) return { ...next, [chatId]: { pinned, muted, ...(unreadReminder ? { unreadReminder } : {}) } };
  delete next[chatId];
  return next;
}

