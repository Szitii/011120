export interface ChatLocalPreference {
  pinned?: boolean;
  muted?: boolean;
  unreadReminder?: boolean;
  hiddenAt?: string;
}

export type ChatPreferenceMap = Record<string, ChatLocalPreference>;

export const SUPPORT_PREFERENCE_KEY = "support";

export function chatPrefsStorageKey(ownerId: string): string {
  return `companion:chat-prefs:v1:${ownerId}`;
}

export function dmPreferenceKey(dmId: string): string {
  return `dm:${dmId}`;
}

export function isConversationHidden(
  pref: ChatLocalPreference | undefined,
  latestAt?: string | null,
  unreadCount = 0,
): boolean {
  if (!pref?.hiddenAt) return false;
  if (unreadCount > 0) return false;
  const hiddenMs = Date.parse(pref.hiddenAt);
  if (!Number.isFinite(hiddenMs)) return false;
  const latestMs = latestAt ? Date.parse(latestAt) : NaN;
  if (Number.isFinite(latestMs) && latestMs > hiddenMs) return false;
  return true;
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
      const hiddenAt = typeof entry.hiddenAt === "string" && Number.isFinite(Date.parse(entry.hiddenAt))
        ? entry.hiddenAt
        : undefined;
      if (pinned || muted || unreadReminder || hiddenAt) {
        Object.defineProperty(next, chatId, {
          value: {
            pinned,
            muted,
            ...(unreadReminder ? { unreadReminder } : {}),
            ...(hiddenAt ? { hiddenAt } : {}),
          },
          enumerable: true,
          configurable: true,
          writable: true,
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
    const hiddenAt = typeof pref.hiddenAt === "string" && Number.isFinite(Date.parse(pref.hiddenAt))
      ? pref.hiddenAt
      : undefined;
    if (pref.pinned || pref.muted || pref.unreadReminder || hiddenAt) {
      Object.defineProperty(cleaned, chatId, {
        value: {
          pinned: !!pref.pinned,
          muted: !!pref.muted,
          ...(pref.unreadReminder ? { unreadReminder: true } : {}),
          ...(hiddenAt ? { hiddenAt } : {}),
        },
        enumerable: true,
      });
    }
  }
  return JSON.stringify({ schemaVersion: 1, items: cleaned });
}

export function patchChatPreferences(prefs: ChatPreferenceMap, chatId: string, patch: ChatLocalPreference): ChatPreferenceMap {
  const merged = { ...prefs[chatId], ...patch };
  const pinned = merged.pinned === true;
  const muted = merged.muted === true;
  const unreadReminder = merged.unreadReminder === true;
  const hiddenAt = typeof merged.hiddenAt === "string" && Number.isFinite(Date.parse(merged.hiddenAt))
    ? merged.hiddenAt
    : undefined;
  const next = { ...prefs };
  if (pinned || muted || unreadReminder || hiddenAt) {
    return {
      ...next,
      [chatId]: {
        pinned,
        muted,
        ...(unreadReminder ? { unreadReminder: true } : {}),
        ...(hiddenAt ? { hiddenAt } : {}),
      },
    };
  }
  delete next[chatId];
  return next;
}
