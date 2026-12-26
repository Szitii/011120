import assert from "node:assert/strict";
import test from "node:test";
import type { Chat, ChatMessage, ChatPage } from "../../contracts/chat.ts";
import { displayChatContent, encodeChatReply } from "../src/chat/chat-content.ts";
import { applyChatRecall, canRecallMessage, mergeChatMessages, recallEditingText, recalledReply, recallErrorMessage } from "../src/chat/chat-recall.ts";
import { createChatClient } from "../src/chat/client.ts";
import { historyMatches } from "../src/chat/history-search.ts";
import { conversationSummary } from "../src/messages/conversation-summary.ts";
import { searchConversations } from "../src/messages/global-search.ts";

const sentAt = "2026-12-11T00:00:00Z";
const original: ChatMessage = {
  id: "first", sentAt, companionId: null, body: "要撤回的合成样例", mentions: ["companion"],
  status: "SENT", failure: null, retryable: false,
};
const tombstone: ChatMessage = { ...original, status: "RECALLED" };
const quote = { messageId: original.id, speaker: "用户", excerpt: original.body! };
const response: ChatMessage = {
  ...original, id: "second", sentAt: "2026-12-11T00:01:00Z", companionId: "companion",
  body: encodeChatReply("保留这条回复", quote)!,
};
const chat: Chat = { id: "chat", title: "测试会话", direct: true, members: [], lastMessage: original,
  typing: ["companion"], recording: ["companion"], replying: true, activeAt: sentAt };

test("recall eligibility covers only own sent messages in the 24-hour window", () => {
  const sent = Date.parse(sentAt);
  assert.equal(canRecallMessage(original, sent + 60_000), true);
  assert.equal(canRecallMessage(original, sent + 24 * 60 * 60 * 1000), false);
  // The phone's clock is two minutes behind the server's.
  assert.equal(canRecallMessage(original, sent - 120_000), true);
  assert.equal(canRecallMessage(response, sent + 60_000), false);
  assert.equal(canRecallMessage(tombstone, sent + 60_000), false);
  assert.equal(canRecallMessage({ ...original, sentAt: "invalid" }, sent), false);
  assert.equal(recallErrorMessage(409, "NOT_RECALLABLE"), "这条消息已超过撤回时限，或当前无法撤回。");
});

test("recall wins in both merge orders and discards message and quote payloads", () => {
  const stale = { ...original, audio: { durationMs: 500 }, images: [{ path: "fixture", width: 1, height: 1, seen: null }] };
  for (const [cached, incoming] of [[[tombstone], [stale]], [[stale], [tombstone]]]) {
    const [reply, recalled] = mergeChatMessages([...cached, response], incoming);
    assert.equal(recalled.status, "RECALLED");
    assert.equal(recalled.body, null);
    assert.equal(recalled.audio, null);
    assert.equal(recalled.share, null);
    assert.deepEqual(recalled.images, []);
    assert.deepEqual(recalled.mentions, []);
    assert.equal(recalled.sentAt, sentAt);
    assert.equal(displayChatContent(reply.body).text, "保留这条回复");
    assert.ok(!reply.body?.includes(quote.excerpt));
    assert.deepEqual(recalledReply(displayChatContent(reply.body).reply, id => id === original.id),
      { messageId: original.id, speaker: "", excerpt: "原消息已撤回" });
  }
});

test("conversation summary and both search surfaces ignore tombstoned bodies", () => {
  const updated = applyChatRecall(chat, { message: tombstone, typing: [], replying: false });
  assert.equal(conversationSummary(updated.lastMessage), "撤回了一条消息");
  assert.deepEqual(updated.typing, []);
  assert.deepEqual(updated.recording, []);
  assert.equal(updated.replying, false);
  assert.equal(historyMatches(tombstone, "合成样例", { type: "all" }), false);
  const cachedRecall = new Map([[chat.id, [tombstone, response]]]);
  assert.equal(searchConversations([chat], cachedRecall, "合成样例").records.length, 0);
  assert.equal(searchConversations([chat], cachedRecall, "保留").records[0].message.id, response.id);
  assert.equal(searchConversations([updated], new Map([[chat.id, [original]]]), "合成样例").records.length, 0);
  assert.equal(searchConversations([chat], new Map(), "合成样例", id => id === original.id).records.length, 0);
  const [quotedWithoutOriginal] = mergeChatMessages([], [response], id => id === original.id);
  assert.ok(!quotedWithoutOriginal.body?.includes(quote.excerpt));
});

test("re-edit uses only locally retained plain text from own text messages", () => {
  assert.equal(recallEditingText(original), original.body);
  assert.equal(recallEditingText({ ...original, body: encodeChatReply("只恢复正文", quote)! }), "只恢复正文");
  assert.equal(recallEditingText({ ...original, audio: { durationMs: 1000 } }), undefined);
  assert.equal(recallEditingText(tombstone), undefined);
});

test("the recall endpoint sends no body or key and late pages cannot revive the cache or inbox", async () => {
  const page: ChatPage = { chat, items: [response, original], nextCursor: null };
  let completeOlder!: (value: ChatPage) => void;
  const client = createChatClient(async <T>(...args: unknown[]) => {
    const [method, path] = args;
    if (method === "POST") {
      assert.deepEqual(args, ["POST", "/v0/chats/chat/messages/first/recall"]);
      return { message: tombstone, typing: [], replying: false } as T;
    }
    if (path === "/v0/chats") return { items: [chat] } as T;
    if (path === "/v0/chats/chat?cursor=older") {
      return new Promise<ChatPage>(resolve => { completeOlder = resolve; }) as Promise<T>;
    }
    return page as T;
  });
  await client.getChat(chat.id);
  const late = client.getChat(chat.id, "older");
  await client.recallMessage!(chat.id, original.id);
  completeOlder(page);
  const result = await late;
  assert.equal(result.items.find(item => item.id === original.id)?.status, "RECALLED");
  assert.equal(result.chat.lastMessage?.body, null);
  assert.equal(client.localHistory?.().get(chat.id)?.find(item => item.id === original.id)?.body, null);
  assert.equal((await client.listChats()).items[0].lastMessage?.status, "RECALLED");
});

test("增量合并在重复、乱序和撤回交叠时仍保持稳定顺序", () => {
  let seed = 41;
  const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  let rows: ChatMessage[] = [];
  const known = new Set<string>();
  const removed = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const updates = Array.from({ length: 5 }, () => {
      const id = String(next() % 80).padStart(2, "0");
      known.add(id);
      if (next() % 53 === 0) {
        removed.add(id);
        return { ...tombstone, id };
      }
      return { ...original, id };
    });
    rows = mergeChatMessages(rows, updates);
    assert.deepEqual(rows.map(row => row.id), [...known].sort().reverse());
    for (const row of rows) assert.equal(row.body === null, removed.has(row.id));
  }
});

test("撤权或删除后旧页无法重新填入聊天快照", async () => {
  for (const status of [401, 403, 404, 0]) {
    let resolve!: (page: ChatPage) => void;
    let revoked = false;
    const page: ChatPage = { chat, items: [original], nextCursor: null };
    const client = createChatClient(async <T>(method: string, path: string) => {
      if (method === "DELETE") return { deleted: true } as T;
      if (path.includes("cursor")) return new Promise<ChatPage>(done => { resolve = done; }) as Promise<T>;
      if (revoked) throw { status };
      return page as T;
    });
    await client.getChat(chat.id);
    const late = client.getChat(chat.id, "older");
    revoked = true;
    if (status) await assert.rejects(client.getChat(chat.id));
    else await client.deleteChat(chat.id);
    resolve(page);
    await assert.rejects(late);
    assert.equal(client.localHistory?.().has(chat.id), false);
  }
});

test("同会话并发收件箱刷新合并，下一轮重新获取", async () => {
  let calls = 0;
  const client = createChatClient(async <T>() => {
    calls++;
    return { items: [chat] } as T;
  });
  await Promise.all(Array.from({ length: 100 }, () => client.listChats()));
  assert.equal(calls, 1);
  await client.listChats();
  assert.equal(calls, 2);
});

test("回复重试失败保留原气泡，确认后清缓存且迟到页不能复活旧错误", async () => {
  const failed: ChatMessage = { ...response, status: "FAILED", failure: "ERROR", retryable: true };
  const page: ChatPage = { chat: { ...chat, lastMessage: failed }, items: [failed, original], nextCursor: null };
  let finish!: (data: ChatPage) => void;
  let reject = true;
  const client = createChatClient(async <T>(method: string, url: string) => {
    if (method === "POST") {
      if (reject) throw new Error("offline");
      return { typing: [], replying: true } as T;
    }
    if (url.includes("cursor")) return new Promise<ChatPage>(resolve => { finish = resolve; }) as Promise<T>;
    return page as T;
  });
  await client.getChat(chat.id);
  await assert.rejects(client.retryMessage(chat.id, failed.id));
  assert.ok(client.localHistory!().get(chat.id)?.some(row => row.id === failed.id));
  const late = client.getChat(chat.id, "old");
  reject = false;
  await client.retryMessage(chat.id, failed.id);
  finish(page);
  assert.deepEqual((await late).items, [original]);
  assert.deepEqual(client.localHistory!().get(chat.id), [original]);
  assert.equal((await client.getChat(chat.id)).items[0].status, "FAILED");
});

test("列表权限撤销后旧会话请求不得重新填充搜索历史", async () => {
  const page: ChatPage = { chat, items: [original], nextCursor: null };
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const client = createChatClient(async <T>(_method: string, path: string) => {
    if (path === "/v0/chats") throw { status: 403 };
    if (path.includes("?cursor=")) await wait;
    return page as T;
  });
  await client.getChat(chat.id);
  const late = client.getChat(chat.id, "older");
  await assert.rejects(client.listChats());
  release();
  await assert.rejects(late);
  assert.equal(client.localHistory!().size, 0);
  await client.getChat(chat.id);
  assert.equal(client.localHistory!().size, 1);
});
