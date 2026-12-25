import { historyKeyword } from "../chat/history-search.ts";
import type { Chat } from "../../../contracts/chat.ts";
import type { DmConversation, DmList } from "../../../contracts/dms.ts";
import type { ChatPreferenceMap } from "./chat-preferences.ts";
import { dmPreferenceKey, isConversationHidden, SUPPORT_PREFERENCE_KEY } from "./chat-preference-model.ts";

export type MixedMessageRow =
  | { kind: "support" }
  | { kind: "chat"; chat: Chat; sortAt: number; pinned: boolean }
  | { kind: "dm"; dm: DmConversation; sortAt: number; pinned: boolean };

export function splitPendingDmRequests(requests: readonly DmConversation[]): DmConversation[] {
  return requests.filter(item => item.state === "REQUEST" && !item.requestedByMe);
}

export function effectiveConversationTime(
  baseIso?: string | null,
  localIso?: string | null,
): string | undefined {
  const baseMs = baseIso ? Date.parse(baseIso) : NaN;
  const localMs = localIso ? Date.parse(localIso) : NaN;
  if (Number.isFinite(localMs) && (!Number.isFinite(baseMs) || localMs > baseMs)) {
    return localIso ?? undefined;
  }
  return baseIso ?? undefined;
}

/** When the newest of the user's own messages that are still on this phone was written. */
export function latestCreatedAt(unsent: readonly { createdAt: string }[]): string | undefined {
  let latest: string | undefined;
  let latestMs = -Infinity;
  for (const { createdAt } of unsent) {
    const ms = Date.parse(createdAt);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latest = createdAt;
    }
  }
  return latest;
}

export function mergeMixedInboxRows(
  chats: readonly Chat[],
  dms: readonly DmConversation[],
  prefs: ChatPreferenceMap,
  supportIndex: number | undefined,
  localActivityAt?: (kind: "chat" | "dm", id: string) => string | undefined,
  supportState?: { latestAt?: string | null; unread?: number },
): MixedMessageRow[] {
  const pinned: (MixedMessageRow & { sortAt: number })[] = [];
  const unpinned: (MixedMessageRow & { sortAt: number })[] = [];

  for (const chat of chats) {
    const displayAt = effectiveConversationTime(chat.lastMessage?.sentAt ?? chat.activeAt, localActivityAt?.("chat", chat.id));
    const sortAt = Date.parse(displayAt ?? "") || 0;
    const isPinned = prefs[chat.id]?.pinned === true;
    const row: MixedMessageRow & { sortAt: number } = { kind: "chat", chat, sortAt, pinned: isPinned };
    if (isPinned) pinned.push(row);
    else unpinned.push(row);
  }

  for (const dm of dms) {
    if (dm.state === "REQUEST" && !dm.requestedByMe) continue;
    const pref = prefs[dmPreferenceKey(dm.id)];
    const displayAt = effectiveConversationTime(dm.lastMessage?.sentAt, localActivityAt?.("dm", dm.id));
    // Hidden up to the server's last message. One of the user's own that did not go out does not bring the row back.
    if (isConversationHidden(pref, dm.lastMessage?.sentAt ?? dm.updatedAt, dm.unread ?? 0)) continue;
    const sortAt = Date.parse(displayAt ?? "") || 0;
    const isPinned = pref?.pinned === true;
    const row: MixedMessageRow & { sortAt: number } = { kind: "dm", dm, sortAt, pinned: isPinned };
    if (isPinned) pinned.push(row);
    else unpinned.push(row);
  }

  pinned.sort((a, b) => b.sortAt - a.sortAt);
  unpinned.sort((a, b) => b.sortAt - a.sortAt);
  const rows: MixedMessageRow[] = [...pinned, ...unpinned];
  const supportPref = prefs[SUPPORT_PREFERENCE_KEY];
  const hideSupport = isConversationHidden(supportPref, supportState?.latestAt, supportState?.unread ?? 0);
  if (supportIndex !== undefined && !hideSupport) {
    if (supportPref?.pinned) {
      rows.unshift({ kind: "support" });
    } else {
      const pos = Math.min(rows.length, Math.max(0, supportIndex));
      rows.splice(pos, 0, { kind: "support" });
    }
  }
  return rows;
}

type DmPages = DmList & { boundary?: DmList["next"]; firstSize?: number; visited?: string[] };

export function mergeDmPages(before: DmPages, result: DmList, more: boolean): DmPages {
  // A changed first-page cursor can leave a gap. Restart pagination at that boundary.
  const stable = !more && result.next && result.next.id === before.boundary?.id
    && result.next.at === before.boundary.at;
  // A page overlap must not replace a fresh inbox preview with an older copy.
  const tail = stable ? before.items.slice(before.firstSize ?? result.items.length) : [];
  const unique = new Map<string, DmConversation>();
  for (const item of more ? [...before.items, ...result.items] : [...result.items, ...tail]) {
    if (!unique.has(item.id)) unique.set(item.id, item);
  }
  const visited = more || stable ? [...(before.visited ?? [])] : [];
  if (more && before.next) visited.push(JSON.stringify([before.next.at, before.next.id]));
  const next = stable ? before.next : result.next;
  return {
    items: [...unique.values()],
    visited,
    next: next && visited.includes(JSON.stringify([next.at, next.id])) ? null : next,
    boundary: more ? before.boundary : result.next,
    firstSize: more ? before.firstSize : result.items.length,
  };
}

export function searchDmInbox(items: readonly DmConversation[], query: string) {
  const keyword = historyKeyword(query);
  if (!keyword) return [];
  return items.filter(item => {
    if (item.state !== "OPEN" && !(item.state === "REQUEST" && item.requestedByMe)) return false;
    return historyKeyword(item.other.displayName).includes(keyword)
      || historyKeyword(item.lastMessage?.body ?? "").includes(keyword);
  });
}
