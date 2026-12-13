import type { Chat } from "../../../contracts/chat.ts";
import type { DmConversation } from "../../../contracts/dms.ts";
import type { ChatPreferenceMap } from "./chat-preferences.ts";

export type MixedMessageRow =
  | { kind: "support" }
  | { kind: "chat"; chat: Chat; sortAt: number; pinned: boolean }
  | { kind: "dm"; dm: DmConversation; sortAt: number };

export function splitPendingDmRequests(requests: readonly DmConversation[]): DmConversation[] {
  return requests.filter(item => item.state === "REQUEST" && !item.requestedByMe);
}

export function mergeMixedInboxRows(
  chats: readonly Chat[],
  dms: readonly DmConversation[],
  prefs: ChatPreferenceMap,
  supportIndex: number | undefined,
): MixedMessageRow[] {
  const pinned: MixedMessageRow[] = [];
  const unpinned: (MixedMessageRow & { sortAt: number })[] = [];

  for (const chat of chats) {
    const sortAt = Date.parse(chat.lastMessage?.sentAt ?? chat.activeAt ?? "") || 0;
    const isPinned = prefs[chat.id]?.pinned === true;
    const row: MixedMessageRow & { sortAt: number } = { kind: "chat", chat, sortAt, pinned: isPinned };
    if (isPinned) pinned.push(row);
    else unpinned.push(row);
  }

  for (const dm of dms) {
    if (dm.state === "REQUEST" && !dm.requestedByMe) continue;
    const sortAt = Date.parse(dm.lastMessage?.sentAt ?? "") || 0;
    unpinned.push({ kind: "dm", dm, sortAt });
  }

  unpinned.sort((a, b) => b.sortAt - a.sortAt);
  const rows: MixedMessageRow[] = [...pinned, ...unpinned];
  if (supportIndex !== undefined) {
    const pos = Math.min(rows.length, Math.max(0, supportIndex));
    rows.splice(pos, 0, { kind: "support" });
  }
  return rows;
}
