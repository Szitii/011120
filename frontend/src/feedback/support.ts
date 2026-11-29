import type { Chat, SupportMessage } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client.ts";

export type SupportClient = Required<Pick<ChatClient, "support" | "sendSupport" | "readSupport">>;
export function supportsSupport(client?: ChatClient): client is ChatClient & SupportClient {
  return !!client?.support && !!client.sendSupport && !!client.readSupport;
}

export function mergeSupportMessages(current: SupportMessage[], incoming: SupportMessage[]) {
  return [...new Map([...current, ...incoming].map(message => [message.id, message])).values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function officialConversationIndex(chats: readonly Chat[], latest: SupportMessage | undefined, pinned: (id: string) => boolean) {
  if (!latest) return chats.length;
  const time = Date.parse(latest.createdAt);
  const index = chats.findIndex(chat => !pinned(chat.id) && Date.parse(chat.lastMessage?.sentAt ?? chat.activeAt) < time);
  return index === -1 ? chats.length : index;
}
