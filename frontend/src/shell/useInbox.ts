import { useMemo } from "react";
import type { ChatClient } from "../chat/client";
import { applyPendingReadToChats, type PendingReadReceipt } from "../chat/readReceiptCompensation";
import { chatUnreadTotal, isCurrentConversation } from "../messages/conversation-summary";
import { useConversationInbox } from "../messages/useConversationInbox";
import type { Route } from "../state/navigation";

/** The conversations, with what was read on this phone already counted as read. */
export function useInbox({ chat, ownerId, active, route, isMuted, readHere, directBanners }: {
  chat: ChatClient | undefined;
  ownerId: string | undefined;
  active: boolean;
  route: Route;
  isMuted: (id: string) => boolean;
  readHere: ReadonlyMap<string, PendingReadReceipt>;
  /** The messages' notifications are on. Without them only a group still shows its banner. */
  directBanners: boolean | undefined;
}) {
  const current = route.type === "chat" ? route : undefined;
  const list = useConversationInbox(chat, ownerId, active, current, isMuted);
  const { error, incoming } = list;
  const items = useMemo(() => list.items && applyPendingReadToChats(list.items, readHere), [list.items, readHere]);
  /** The same list for the pages that offer to share or forward into it. */
  const preview = useMemo(() => chat && { items, error, read: chat.listChats }, [chat, items, error]);
  const unread = useMemo(() => items && chatUnreadTotal(items, isMuted), [items, isMuted]);
  return {
    inbox: { ...list, items }, preview, unread,
    banner: incoming && (!incoming.direct || directBanners) && !isCurrentConversation(incoming, current) ? incoming : undefined,
  };
}
