import type { DmConversation, DmList } from "../../../contracts/dms.ts";
import type { ReadReceiptStore } from "../chat/readReceiptCompensation.ts";
import { findConversation, type DmClient } from "../dms/client.ts";
import { dmPreferenceKey, type ChatLocalPreference } from "./chat-preference-model.ts";

type Deps = {
  client: Pick<DmClient, "markRead">;
  readReceipts: Pick<ReadReceiptStore, "record" | "clearIfCovered">;
  hide: (key: string, patch: ChatLocalPreference) => Promise<unknown>;
};

/**
 * Takes a private conversation out of the list until the next message. A row with something unread is always
 * shown, so it is read first: on this phone at once, on the server now or when the connection is back.
 */
export async function hideDm({ id, unread, lastMessage, updatedAt }: Pick<DmConversation, "id" | "unread" | "lastMessage" | "updatedAt">,
  { client, readReceipts, hide }: Deps): Promise<void> {
  const last = unread > 0 ? lastMessage : null;
  if (last) await readReceipts.record({ kind: "dm", conversationId: id, messageId: last.id, sentAt: last.sentAt });
  // The server's time: the phone's own can be ahead of the next message.
  await hide(dmPreferenceKey(id), { hiddenAt: lastMessage?.sentAt ?? updatedAt, pinned: false, unreadReminder: false });
  if (!last) return;
  await client.markRead(id, last.id).then(() => readReceipts.clearIfCovered("dm", id, last.sentAt, last.id), () => undefined);
}

/** The same for whoever was just blocked, when only the person is known. The list may have been read long ago: what they wrote since counts too. */
export async function hideDmWith(personId: string, deps: Deps & {
  client: Pick<DmClient, "markRead" | "list" | "read"> & { cachedDm(id?: string, recipientId?: string): { conversation: DmConversation } | undefined };
}): Promise<void> {
  const known = deps.client.cachedDm(undefined, personId)?.conversation;
  const conversation = known ? await deps.client.read(known.id).then(page => page.conversation, () => known)
    : await findConversation(deps.client, personId, () => true);
  if (conversation) await hideDm(conversation, deps);
}

/** The same when a Companion was blocked: which people that takes along only the server knows, and says with each conversation (from 0.11.0). */
export async function hideBlockedDms(deps: Deps & { client: Pick<DmClient, "markRead" | "list"> }): Promise<void> {
  let cursor: DmList["next"] = null;
  do {
    const page: DmList = await deps.client.list("inbox", cursor ?? undefined);
    for (const item of page.items) if (item.blockedByMe) await hideDm(item, deps);
    cursor = JSON.stringify(page.next) === JSON.stringify(cursor) ? null : page.next;
  } while (cursor);
}
