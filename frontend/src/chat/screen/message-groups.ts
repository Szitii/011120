import type { ChatMessage } from "../../../../contracts/chat.ts";
import { chatTimeDivider } from "../message-time.ts";

const BRACKETED_OWNER_ACTIONS: Record<string, { action: string; label: string }> = {
  "向主人挥了挥手": { action: "WAVE", label: "TA 向你挥了挥手" },
  "摸了摸主人的头": { action: "PAT_HEAD", label: "TA 摸了摸你的头" },
  "抱了抱主人": { action: "HUG", label: "TA 抱了抱你" },
  "和主人抱了抱": { action: "HUG", label: "TA 抱了抱你" },
  "和主人贴了贴": { action: "CUDDLE", label: "TA 和你贴了贴" },
  "贴了贴主人": { action: "CUDDLE", label: "TA 和你贴了贴" },
};

const BRACKETED_ACTION_RE = /^[（(]\s*(向主人挥了挥手|摸了摸主人的头|抱了抱主人|和主人抱了抱|和主人贴了贴|贴了贴主人)\s*[）)]$/;

export function normalizeBracketedOwnerAction(body?: string | null): { action: string; label: string } | undefined {
  const trimmed = body?.trim();
  if (!trimmed) return undefined;
  const match = BRACKETED_ACTION_RE.exec(trimmed);
  return match ? BRACKETED_OWNER_ACTIONS[match[1]!] : undefined;
}

export function sameMessageGroup(a?: ChatMessage, b?: ChatMessage): boolean {
  if (!a || !b || a.action || b.action || a.status === "RECALLED" || b.status === "RECALLED") return false;
  if (a.companionId !== b.companionId) return false;
  if (normalizeBracketedOwnerAction(a.body) || normalizeBracketedOwnerAction(b.body)) return false;
  const ta = Date.parse(a.sentAt);
  const tb = Date.parse(b.sentAt);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return Math.abs(ta - tb) <= 3 * 60_000;
}

export type RowPlace = {
  /** The time written above the row. */
  time?: string;
  /** The line for what has not been read stands above it. */
  firstUnread: boolean;
  /** One block with the row above it, and with the one below. */
  joinsOlder: boolean;
  joinsNewer: boolean;
  /** The Companion wrote out an action that stands next to it as an action: once is enough. */
  repeatsAction: boolean;
};

/** Where a row stands between its neighbours. `messages`: newest first; `isLocal`: not confirmed by the server, so in no block. */
export function rowPlace(messages: readonly ChatMessage[], index: number, isLocal: (id: string) => boolean, unreadFrom?: string): RowPlace {
  const item = messages[index]!;
  const older: ChatMessage | undefined = messages[index + 1], newer: ChatMessage | undefined = messages[index - 1];
  const time = chatTimeDivider(item.sentAt, older?.sentAt);
  const firstUnread = unreadFrom === item.id;
  const echoed = !item.images?.length && !item.audio ? normalizeBracketedOwnerAction(item.body) : undefined;
  return {
    time, firstUnread,
    joinsOlder: !!older && !isLocal(older.id) && sameMessageGroup(item, older) && !time && !firstUnread,
    joinsNewer: !!newer && !isLocal(newer.id) && sameMessageGroup(newer, item)
      && !chatTimeDivider(newer.sentAt, item.sentAt) && unreadFrom !== newer.id,
    repeatsAction: !!echoed && [older, newer].some(near => near?.action === echoed.action
      && Math.abs(Date.parse(item.sentAt) - Date.parse(near.sentAt)) <= 2 * 60_000),
  };
}
