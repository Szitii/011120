import test from "node:test";
import assert from "node:assert/strict";
import type { Chat, ChatMessage } from "../../contracts/chat.ts";
import type { DmConversation } from "../../contracts/dms.ts";
import type { ChatClient } from "../src/chat/client.ts";
import type { DmClient } from "../src/dms/client.ts";
import { chatSnapshot, offlineKey, offlinePages } from "../src/chat/offline.ts";
import { excerptText, splitCapturePage } from "../src/chat/excerpt.ts";
import { prepareBatch } from "../src/chat/photoBatch.ts";
import { mergeMixedInboxRows, retainedDmFlag } from "../src/messages/mixed-inbox.ts";
import { withLocalDms, withLocalMessages } from "../src/chat/localMessages.ts";
import { decodeRecord, displayChatContent, encodeChatReply, RECORD_PREFIX } from "../src/chat/chat-content.ts";
import { longMessageLength, readableMessage } from "../src/chat/longMessage.ts";
import { forwardPayloads, sendInOrder } from "../src/chat/forwarding.ts";

const row = (id: string, body: string) => ({ id, body, companionId: null, status: "SENT",
  sentAt: "2026-12-01T00:00:00Z", mentions: [], failure: null, retryable: false } as ChatMessage);
const chat = { id: "c", direct: true, members: [{ companionId: "p" }], typing: [] } as unknown as Chat;
const dm = { id: "c", state: "OPEN", other: { id: "peer" }, canSend: true } as DmConversation;
function memory() {
  const data = new Map<string, string>();
  return { data, async getItem(k: string) { return data.get(k) ?? null; },
    async setItem(k: string, v: string) { data.set(k, v); }, async removeItem(k: string) { data.delete(k); } };
}

test("photo batch runs one decoder at a time, skips broken assets and enforces remaining slots", async () => {
  let active = 0;
  let peak = 0;
  const seen: number[] = [];
  const result = await prepareBatch([1, 2, 3, 4], 3, async id => {
    peak = Math.max(++active, peak);
    seen.push(id);
    await Promise.resolve();
    active--;
    if (id === 2) throw Error("bad format");
    return { id, revokePreview() {} };
  }, () => true);
  assert.equal(peak, 1);
  assert.deepEqual(seen, [1, 2, 3]);
  assert.deepEqual(result?.images.map(item => item.id), [1, 3]);
  assert.ok(result?.rejected);
});

test("leaving during compression releases all completed previews and stops the batch", async () => {
  let current = true;
  const released: number[] = [];
  assert.equal(await prepareBatch([1, 2, 3], 3, async id => {
    if (id === 2) current = false;
    return { revokePreview: () => released.push(id) };
  }, () => current), undefined);
  assert.deepEqual(released, [1, 2]);
});

test("mixed inbox never loses the DM half on pause, chat refresh or transient feature failure", () => {
  for (const status of [undefined, 503]) {
    const enabled = retainedDmFlag(true, undefined, true, status);
    const rows = mergeMixedInboxRows([chat], enabled ? [dm] : [], {}, undefined);
    assert.deepEqual(rows.map(item => item.kind), ["chat", "dm"]);
  }
  assert.equal(retainedDmFlag(true, undefined, false), undefined);
  assert.equal(retainedDmFlag(true, false, true), false);
  for (const status of [401, 403]) assert.equal(retainedDmFlag(true, undefined, true, status), false);
});

test("offline recovery isolates account, thread and channel and fences recall, deletion and access loss", async () => {
  const storage = memory();
  let error: unknown;
  const source = { async getChat() {
    if (error) throw error;
    return { chat, items: [row("a", "hello"), { ...row("b", "forgotten"), status: "RECALLED" }] };
  } } as unknown as ChatClient;
  const local = () => withLocalMessages(source, "u", storage);
  const first = local();
  await first.getChat("c");
  assert.equal(await first.directChatId("p"), "c");
  assert.ok(!JSON.stringify([...storage.data.values()]).includes("forgotten"));
  const cold = local();
  error = new TypeError("offline");
  await assert.rejects(cold.getChat("c"));
  assert.equal((await cold.restoreChat("c"))?.items.find(m => m.id === "a")?.body, "hello");
  assert.equal(await cold.restoreChat("other"), undefined);
  assert.equal(await withLocalMessages(source, "x", storage).restoreChat("c"), undefined);
  assert.equal(await withLocalDms({} as DmClient, "u", storage).restoreDm("c"), undefined);
  await cold.deleteLocalMessages("c", ["a"]);
  assert.equal((await local().restoreChat("c"))?.items.length, 1);
  error = { status: 403 };
  await assert.rejects(cold.getChat("c"));
  assert.equal(await local().restoreChat("c"), undefined);
});

test("offline DM preserves sent text without granting send rights and sign-out clears cached history", async () => {
  const storage = memory();
  const controller = new AbortController();
  const client = { send: async () => ({ conversation: dm, message: row("1", "ok") }) } as unknown as DmClient;
  const local = withLocalDms(client, "u", storage, controller.signal);
  await local.send("c", { body: "ok" }, "key");
  assert.equal((await local.restoreDm("c"))?.conversation.canSend, false);
  assert.equal((await withLocalDms(client, "u", storage).restoreDm("c"))?.items[0].body, "ok");
  controller.abort();
  assert.equal(await local.restoreDm("c"), undefined);
  assert.equal(storage.data.size, 0);
});

const source = [{ speaker: "乙", message: row("2", "第二条") },
  { speaker: "甲", message: row("1", encodeChatReply("第一条", { messageId: "old", speaker: "丙", excerpt: "未选中" })!) }];

test("forward in selection order, omit unselected quotes and decode one merged card", () => {
  const ids = ["1", "2"];
  assert.deepEqual(forwardPayloads(source, ids, "each", 1000), [{ body: "第一条" }, { body: "第二条" }]);
  const [merged] = forwardPayloads(source, ids, "merged", 1000);
  assert.deepEqual(decodeRecord(merged.body)?.lines, [["甲", "第一条"], ["乙", "第二条"]]);
  assert.equal(displayChatContent(merged.body).text, "甲 与 乙的聊天记录");
  assert.ok(!merged.body.includes("未选中"));
  assert.equal(excerptText(row("r", merged.body)), "聊天记录 · 2 条");
  assert.throws(() => forwardPayloads(source, ids, "merged", 5));
  assert.throws(() => forwardPayloads(source, ["missing"], "each", 1000));
  assert.throws(() => forwardPayloads(source, ["1", "1"], "each", 1000));
  assert.equal(decodeRecord(RECORD_PREFIX + '[["甲",null]]'), undefined);
  assert.equal(decodeRecord(RECORD_PREFIX + '[]'), undefined);
});

test("retry starts at the unconfirmed item with its original key and stops on permission changes", async () => {
  const items = forwardPayloads(source, ["2", "1"], "each", 1000);
  const attempt = { keys: ["first", "second"], next: 0 };
  const calls: string[] = [];
  const send = async (_: unknown, key: string) => {
    calls.push(key);
    if (calls.length === 2) throw Error("timeout");
  };
  await assert.rejects(sendInOrder(items, attempt, send, () => true));
  assert.equal(attempt.next, 1);
  await assert.rejects(sendInOrder(items, attempt, send, () => false));
  await sendInOrder(items, attempt, send, () => true);
  assert.deepEqual(calls, ["first", "second", "second"]);
});

test("a stale refresh cannot resurrect recalled content or remove adjacent offline messages", async () => {
  const storage = memory();
  const recalled = { ...row("a", "secret"), status: "RECALLED", body: null };
  const page = { chat, items: [row("a", "secret"), row("b", "keep")] };
  let release!: () => void;
  let pause = false;
  const client = { async getChat() {
    if (pause) await new Promise<void>(resolve => { release = resolve; });
    return page;
  }, recallMessage: async () => ({ message: recalled }) } as unknown as ChatClient;
  const local = withLocalMessages(client, "u", storage);
  await local.getChat("c");
  pause = true;
  const stale = local.getChat("c");
  await local.recallMessage!("c", "a");
  release();
  await assert.rejects(stale);
  const cold = await withLocalMessages(client, "u", storage).restoreChat("c");
  assert.equal(cold?.items.find(item => item.id === "a")?.body, null);
  assert.equal(cold?.items.find(item => item.id === "b")?.body, "keep");
  assert.ok(!JSON.stringify([...storage.data]).includes("secret"));
});

test("forwarding rejects unsupported media, revoked messages and empty records before dispatch", () => {
  for (const message of [{ ...row("x", "voice"), audio: { durationMs: 100 } },
    { ...row("x", "gone"), status: "RECALLED" as const }, row("x", "")]) {
    assert.throws(() => forwardPayloads([{ speaker: "甲", message }], ["x"], "each", 2000));
  }
});

test("long message previews count code points and natural lines without changing content", () => {
  assert.equal(longMessageLength("🌊".repeat(350)), undefined);
  assert.equal(longMessageLength("🌊".repeat(351)), 351);
  assert.equal(longMessageLength("行\r\n".repeat(9) + "末"), undefined);
  assert.equal(longMessageLength("行\n".repeat(10) + "末"), 21);
  const text = "长信\n".repeat(400);
  const message = row("m", encodeChatReply(text, { messageId: "old", speaker: "甲", excerpt: "引用" })!);
  assert.deepEqual(readableMessage(message), { text: text.trim(), length: text.trim().length });
  assert.equal(readableMessage({ ...message, status: "RECALLED" }), undefined);
  assert.equal(readableMessage({ ...message, status: "BLOCKED" }), undefined);
  assert.equal(readableMessage(undefined), undefined);
  assert.equal(excerptText(message), text.trim());
});

test("a full 2000-character chat message forwards intact, with distinct DM and merged limit feedback", () => {
  const body = "🌊".repeat(2000);
  const entries = [{ speaker: "甲", message: row("a", body) }];
  assert.deepEqual(forwardPayloads(entries, ["a"], "each", 2000), [{ body }]);
  assert.throws(() => forwardPayloads(entries, ["a"], "each", 1000), /单条.*1000.*分段/);
  assert.throws(() => forwardPayloads(entries, ["a"], "merged", 2000), /合并.*逐条/);
  assert.equal(readableMessage(row("historic", "甲".repeat(6000)))?.length, 6000);
});

test("oversized screenshots split between messages, then within a long body without losing text", () => {
  const range = { from: 0, to: 3 };
  assert.deepEqual(splitCapturePage(range, ""), [{ from: 0, to: 1 }, { from: 1, to: 3 }]);
  for (const unit of ["信\r\n", "👩🏽‍💻", "🇨🇳", "e\u0301", "🌊", "甲乙\n"]) {
    const body = unit.repeat(501);
    const parts = splitCapturePage({ from: 0, to: 1 }, body)!;
    const more = splitCapturePage(parts[1], body)!;
    const text = [parts[0], ...more].map(p => body.slice(p.start, p.end));
    assert.equal(text.join(""), body);
    for (const piece of text) assert.ok(piece.length > 0 && piece.endsWith(unit));
  }
  assert.equal(splitCapturePage({ from: 0, to: 1 }, "🌊"), undefined);
});

test("long offline histories retain complete recent rows in other conversations after restart", async () => {
  const storage = memory();
  const key = offlineKey("owner", "chat");
  const open = () => offlinePages(storage, key, chatSnapshot);
  const snapshots = open();
  const body = "🌊".repeat(2000);
  const items = Array.from({ length: 40 }, (_, i) => ({ ...row(String(i), body), sentAt: new Date(60000 - i * 1000).toISOString() }));
  for (const id of ["a", "b", "c"]) await snapshots.put(id, { chat: { ...chat, id }, items, nextCursor: null });
  assert.ok(storage.data.get(key)!.length <= 320_000);
  const cold = open();
  for (const id of ["a", "b", "c"]) {
    const page = await cold.read(id);
    assert.equal(page?.items[0].id, "0");
    assert.ok(page?.items.every(item => item.body === body));
  }
});
