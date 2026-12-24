import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, SupportMessage } from "../../contracts/chat.ts";
import { createChatClient } from "../src/chat/client.ts";
import { mergeSupportMessages, newestSupportMessage, officialConversationIndex, supportsSupport, withoutWithdrawn } from "../src/feedback/support.ts";

test("support uses the dedicated pages, reads up to a message and keeps the original send key", async () => {
  const calls: unknown[][] = [];
  const client = createChatClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return {} as T;
  });
  assert.ok(supportsSupport(client));
  assert.equal(supportsSupport(undefined), false);
  await client.support();
  await client.support("time|message");
  const input = { body: "你好", platform: "IOS" as const };
  await client.sendSupport(input, "same-key");
  await client.sendSupport(input, "same-key");
  await client.readSupport("newest-on-screen");
  await client.readSupport();
  assert.deepEqual(calls, [
    ["GET", "/v0/support"],
    ["GET", "/v0/support?cursor=time%7Cmessage"],
    ["POST", "/v0/support/messages", input, "same-key"],
    ["POST", "/v0/support/messages", input, "same-key"],
    ["PUT", "/v0/support/read", { messageId: "newest-on-screen" }],
    ["PUT", "/v0/support/read"],
  ]);
});

const message = (id: string, createdAt: string): SupportMessage => ({ id, kind: "TEAM", body: id, createdAt });

test("merges paginated and newly received support messages without duplicates", () => {
  const old = message("old", "2026-11-28T20:00:00Z");
  const latest = message("latest", "2026-11-29T20:00:00Z");
  assert.deepEqual(mergeSupportMessages([old, latest], [latest]), [latest, old]);
});

test("the read position only moves forward, whatever scrolls onto the screen", () => {
  const old = message("old", "2026-11-28T20:00:00Z");
  const latest = message("latest", "2026-11-29T20:00:00Z");
  assert.equal(newestSupportMessage(undefined, []), undefined);
  assert.equal(newestSupportMessage(undefined, [old, latest]), latest);
  assert.equal(newestSupportMessage(latest, [old]), latest);
  assert.equal(newestSupportMessage(old, [latest]), latest);
});

test("a withdrawn announcement leaves the screen, older pages and own messages stay", () => {
  const page = [message("c", "2026-11-29T20:00:00Z"), message("b", "2026-11-28T20:00:00Z")];
  const gone: SupportMessage = { ...message("gone", "2026-11-29T10:00:00Z"), kind: "ANNOUNCEMENT" };
  const older: SupportMessage = { ...message("older", "2026-11-01T10:00:00Z"), kind: "ANNOUNCEMENT" };
  const own: SupportMessage = { ...message("own", "2026-11-29T21:00:00Z"), kind: "OWNER" };
  assert.deepEqual(withoutWithdrawn([own, page[0], gone, older], page).map(item => item.id), ["own", "c", "older"]);
  assert.deepEqual(withoutWithdrawn([gone], []), []);
});

test("official chat sorts among unpinned chats by latest message time", () => {
  const chat = (id: string, sentAt: string) => ({ id, lastMessage: { sentAt } }) as Chat;
  const chats = [
    chat("pinned", "2026-11-26T20:00:00Z"),
    chat("newer", "2026-11-29T22:00:00Z"),
    chat("older", "2026-11-29T19:00:00Z"),
  ];
  const pinned = (id: string) => id === "pinned";
  assert.equal(officialConversationIndex(chats, message("official", "2026-11-29T20:00:00Z"), pinned), 2);
  assert.equal(officialConversationIndex(chats, message("official", "2026-11-29T23:00:00Z"), pinned), 1);
  assert.equal(officialConversationIndex(chats, undefined, pinned), 3);
});
