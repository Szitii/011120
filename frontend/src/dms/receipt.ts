import type { ChatDraftStore } from "../chat/draftStore.ts";

// A first send can start under recipient:<id> before the conversation exists.
export async function confirmDm<T extends { conversation: { id: string } }>(
  request: Promise<T>,
  outbox: ChatDraftStore["dmOutbox"] | undefined,
  pendingId: string,
  key: string,
): Promise<T> {
  const result = await request;
  const id = result.conversation.id;
  if (pendingId && pendingId !== id) outbox?.remove(pendingId, key);
  outbox?.remove(id, key);
  return result;
}
