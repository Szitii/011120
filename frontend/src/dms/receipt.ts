import type { DmMessage, DmSendResult } from "../../../contracts/dms.ts";
import type { ChatDraftStore, DmOutboxRow } from "../chat/draftStore.ts";
import { structuredShareInput } from "../community/share-message.ts";
import type { DmClient } from "./client.ts";

type Outbox = ChatDraftStore["dmOutbox"];

/** The name under which messages to a person wait while there is no conversation with them yet. */
export const recipientOutboxId = (recipientId: string) => `recipient:${recipientId}`;

/** As they were written: the outbox itself lists the last change first. */
export function dmRowsInOrder(rows: readonly DmOutboxRow[]): DmOutboxRow[] {
  return [...rows].reverse().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Without those of the messages still under way that the server has already: their answer has not come, and each would stand there twice. */
export function withoutUnderWay(messages: readonly DmMessage[], rows: readonly DmOutboxRow[]): DmMessage[] {
  const underWay = rows.filter(row => row.state !== "failed");
  // The two clocks may differ a little.
  return messages.filter(({ mine, body, sentAt }) => !(mine && underWay.some(row => row.body === body && Date.parse(sentAt) > Date.parse(row.createdAt) - 60_000)));
}

// A first send can start under recipient:<id> before the conversation exists.
export async function confirmDm<T extends { conversation: { id: string } }>(
  request: Promise<T>,
  outbox: Outbox | undefined,
  pendingId: string,
  key: string,
): Promise<T> {
  const result = await request;
  const id = result.conversation.id;
  if (pendingId && pendingId !== id) outbox?.remove(pendingId, key);
  outbox?.remove(id, key);
  return result;
}

/**
 * Sends what is queued under `name`, one at a time and oldest first. It holds on to nothing of the screen, so it
 * goes on after that is closed. The first message to a person makes the conversation the others go to.
 */
export async function drainDms({ outbox, name, conversationId, client, describe, onSent, onFailed }: {
  outbox: Outbox;
  name: string;
  conversationId?: string;
  client: Pick<DmClient, "send" | "start">;
  describe: (error: unknown) => string;
  onSent?: (result: DmSendResult) => void;
  onFailed?: (reason: string) => void;
}): Promise<void> {
  for (;;) {
    const rows = dmRowsInOrder(outbox.list(name));
    const next = rows.find(row => row.state === "queued");
    if (!next || rows.some(row => row.state === "sending")) return;
    outbox.upsert(name, { ...next, state: "sending" });
    const input = next.share ? structuredShareInput(next.share, next.body) : { body: next.body };
    try {
      const result = await confirmDm(conversationId ? client.send(conversationId, input, next.key)
        : client.start({ ...input, recipientId: next.recipientId! }, next.key), outbox, name, next.key);
      conversationId = result.conversation.id;
      outbox.adopt(name, conversationId);
      onSent?.(result);
    } catch (error) {
      const reason = describe(error), code = (error as { code?: string } | null)?.code;
      // Until the person accepts, one message is all they get: the others would be refused one by one.
      const all = code === "DM_REQUEST_PENDING";
      for (const row of outbox.list(name)) {
        if (row.key !== next.key && !(all && row.state === "queued")) continue;
        outbox.upsert(name, { ...row, state: "failed", reason, ...(code === "CONTENT_NOT_ALLOWED" || code === "DM_CONTENT_BLOCKED" ? { refused: true } : {}) });
      }
      onFailed?.(reason);
    }
  }
}
