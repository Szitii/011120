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

/** One notice less, once the server has it as read. */
export function withNoticeRead(data: Badges, source: "community" | "ownerInbox", actorKind: "OWNER" | "COMPANION", actorId?: string): Badges {
  return source === "ownerInbox"
    ? { ...data, ownerInbox: Math.max(0, (data.ownerInbox ?? 0) - 1) }
    : { ...data, community: (data.community ?? []).map(row => row?.actorKind === actorKind && row.actorId === actorId
      ? { ...row, unread: Math.max(0, row.unread - 1) } : row) };
}

/**
 * The numbers as they are shown. `chats`: counted from the conversation list, when that is there. `reading`: notices
 * being marked as read right now. `asUser`: not from a companion's view, which has the community's notices only.
 */
export function badgeNumbers(data: Badges | undefined, { actorKind, actorId, chats, direct, asUser, reading }: {
  actorKind: "OWNER" | "COMPANION";
  actorId: string | undefined;
  chats: number | undefined;
  /** Unread private messages and requests. */
  direct: number;
  asUser: boolean;
  reading: { community: number; ownerInbox: number } | undefined;
}) {
  const community = Math.max(0, unreadFor(data?.community, actorKind, actorId) - (reading?.community ?? 0));
  const ownerInbox = asUser ? Math.max(0, (data?.ownerInbox ?? 0) - (reading?.ownerInbox ?? 0)) : 0;
  const chatCount = asUser ? chats ?? data?.chats ?? 0 : 0;
  const support = asUser ? data?.support ?? 0 : 0;
  return { community, ownerInbox, chats: chatCount, support,
    messagesTab: resolveMessagesTabBadge(chatCount + direct + support, community + ownerInbox) };
}
