import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatClient } from "../src/chat/client.ts";

test("submits only selected message IDs and keeps the caller's retry key", async () => {
  const calls: unknown[][] = [];
  const client = createChatClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return { id: "receipt", status: "SUBMITTED", createdAt: "2026-11-29T00:00:00Z" } as T;
  });
  const input = { messageIds: ["selected-before", "selected-current"], reason: "PRIVACY" as const, details: "context" };
  assert.equal((await client.reportChat!("chat/id", input, "original-key")).id, "receipt");
  await client.reportChat!("chat/id", input, "original-key");
  await client.reportChat!("chat/id", { messageIds: ["selected-current"], reason: "OTHER", details: "" }, "new-key");
  assert.deepEqual(calls, [
    ["POST", "/v0/chats/chat%2Fid/reports", input, "original-key"],
    ["POST", "/v0/chats/chat%2Fid/reports", input, "original-key"],
    ["POST", "/v0/chats/chat%2Fid/reports", { messageIds: ["selected-current"], reason: "OTHER" }, "new-key"],
  ]);
});
