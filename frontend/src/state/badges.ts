import type { Badges } from "../../../contracts/chat.ts";

export function mergeBadgeState<T>(
  previous: { key: string; data: T } | undefined,
  key: string,
  data: T,
): { key: string; data: T } {
  if (previous && previous.key === key && JSON.stringify(previous.data) === JSON.stringify(data)) {
    return previous;
  }
  return { key, data };
}

export function unreadFor(rows: Badges["community"] | undefined, kind: "OWNER" | "COMPANION", id?: string) {
  if (!id || !Array.isArray(rows)) return 0;
  const count = rows.find(row => row?.actorKind === kind && row.actorId === id)?.unread;
  return typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0;
}

export type TabBadgeState =
  | { kind: "none" }
  | { kind: "dot" }
  | { kind: "count"; count: number };

function normalizeCount(value: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** 底栏「消息」Tab 强弱分级角标：有未读聊天仅显示聊天数；无未读聊天但有未读通知时降级为小红点。 */
export function resolveMessagesTabBadge(chatUnread: number, noticeUnread: number): TabBadgeState {
  const chats = normalizeCount(chatUnread);
  if (chats > 0) return { kind: "count", count: chats };
  const notices = normalizeCount(noticeUnread);
  if (notices > 0) return { kind: "dot" };
  return { kind: "none" };
}
