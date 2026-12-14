import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "../../contracts/chat.ts";
import type { ChatClient } from "../src/chat/client.ts";
import type { DmClient } from "../src/dms/client.ts";
import { withLocalMessages, withLocalDms, voiceAvailability } from "../src/chat/localMessages.ts";
import { selectedMessages, screenshotAlbum, screenshotContent, excerptLines } from "../src/chat/excerpt.ts";

const row = { id: "1", body: "private body", status: "SENT", companionId: null } as ChatMessage;
const other = { ...row, id: "2" };
const items = [other, row];
const chat = { id: "c", lastMessage: other };
const source = {
  getChat: async () => ({ chat, items }),
  listChats: async () => ({ items: [chat] }),
  localHistory: () => new Map([["c", items]]),
} as unknown as ChatClient;

function store() {
  const values = new Map<string,string>();
  return { values, getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); } };
}

test("deletions survive reload and filter history and previews by user, chat and channel", async () => {
  const storage = store();
  const first = withLocalMessages(source, "owner", storage);
  await first.deleteLocalMessages("c", ["2"]);
  const next = withLocalMessages(source, "owner", storage);
  assert.deepEqual((await next.getChat("c")).items, [row]);
  assert.deepEqual(next.localHistory().get("c"), [row]);
  assert.equal((await next.listChats()).items[0].lastMessage, null);
  assert.deepEqual((await next.getChat("another")).items, items);
  assert.deepEqual((await withLocalMessages(source, "other", storage).getChat("c")).items, items);
  const dm = withLocalDms({ read: async () => ({ conversation: chat, items }) } as unknown as DmClient, "owner", storage);
  assert.equal((await dm.read("c")).items.length, 2);
  await dm.deleteLocalMessages("c", ["1"]);
  assert.deepEqual((await dm.read("c")).items, [other]);
  assert.ok([...storage.values].filter(([key]) => key.includes(":deleted:")).every(([, value]) => !value.includes("private body")));
});

test("failed writes retain visible messages and concurrent local deletes merge", async () => {
  const storage = store();
  let fail = true;
  const client = withLocalMessages(source, "owner", { ...storage, setItem: async (key, value) => {
    if (fail) throw Error("full");
    await storage.setItem(key, value);
  } });
  await assert.rejects(client.deleteLocalMessages("c", ["1"]));
  assert.deepEqual((await client.getChat("c")).items, items);
  fail = false;
  await Promise.all(items.map(item => client.deleteLocalMessages("c", [item.id])));
  assert.deepEqual((await client.getChat("c")).items, []);
});

test("selection uses chronology and excludes recalls, media never exports a hidden transcript", () => {
  assert.deepEqual(selectedMessages([other, { ...row, id: "x", status: "RECALLED" }, row], ["2","x","1"]), [row, other]);
  const audio = { ...row, audio: { durationMs: 1500 } };
  assert.equal(screenshotContent(audio)?.text, "");
  const lines = excerptLines([audio], ["1"], () => false);
  assert.deepEqual(lines, [{ id: "1", text: "" }]);
  assert.equal(screenshotContent({ ...row, status: "BLOCKED" }), undefined);
});

test("home album requires the same owned direct companion and owner", () => {
  assert.deepEqual(screenshotAlbum("me", true, "a", "a"), { ownerId: "me", companionId: "a" });
  assert.equal(screenshotAlbum("me", true, "b", "a"), undefined);
  assert.equal(screenshotAlbum("me", false, "a", "a"), undefined);
  assert.equal(screenshotAlbum("me", true), undefined);
  assert.equal(screenshotAlbum("", true, "a", "a"), undefined);
});

test("the voice feature supplies missing capability without overriding explicit server denial", () => {
  assert.equal(voiceAvailability(false, true), false);
  assert.equal(voiceAvailability(undefined, true), true);
  assert.equal(voiceAvailability(undefined, undefined), undefined);
});

test("offline reentry uses only authorized metadata until the client evicts history", async () => {
  const cache = new Map([["c", items]]);
  const client = withLocalMessages({ ...source, localHistory: () => cache }, "owner", store());
  assert.equal(client.cachedChat("c"), undefined);
  await client.getChat("c");
  assert.equal(client.cachedChat("c")?.id, "c");
  assert.equal(client.cachedChat("c")?.lastMessage, null);
  cache.clear();
  assert.equal(client.cachedChat("c"), undefined);
});
