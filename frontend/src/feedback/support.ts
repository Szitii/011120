import type { Chat, SupportMessage } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client.ts";

export type SupportClient = Required<Pick<ChatClient, "support" | "sendSupport" | "readSupport">>;
export function supportsSupport(client?: ChatClient): client is ChatClient & SupportClient {
  return !!client?.support && !!client.sendSupport && !!client.readSupport;
}

const newestFirst = (a: SupportMessage, b: SupportMessage) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

/** The newest of these messages, or `known` when none of them is newer: reading only moves forward. */
export function newestSupportMessage(known: SupportMessage | undefined, onScreen: readonly SupportMessage[]) {
  return [...(known ? [known] : []), ...onScreen].sort(newestFirst)[0];
}

/** An announcement the team withdrew is no longer in the page that covers its time. */
export function withoutWithdrawn(current: readonly SupportMessage[], page: readonly SupportMessage[]) {
  const oldest = page.at(-1);
  if (!oldest) return current.filter(message => message.kind !== "ANNOUNCEMENT");
  const ids = new Set(page.map(message => message.id));
  return current.filter(message => message.kind !== "ANNOUNCEMENT" || ids.has(message.id) || newestFirst(message, oldest) > 0);
}

export function mergeSupportMessages(current: SupportMessage[], incoming: SupportMessage[]) {
  return [...new Map([...current, ...incoming].map(message => [message.id, message])).values()]
    .sort(newestFirst);
}

export function officialConversationIndex(chats: readonly Chat[], latest: SupportMessage | undefined, pinned: (id: string) => boolean) {
  if (!latest) return chats.length;
  const time = Date.parse(latest.createdAt);
  const index = chats.findIndex(chat => !pinned(chat.id) && Date.parse(chat.lastMessage?.sentAt ?? chat.activeAt) < time);
  return index === -1 ? chats.length : index;
}
