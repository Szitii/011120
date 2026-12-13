import assert from "node:assert/strict";
import test from "node:test";
import type { ChatSendResult } from "../../contracts/chat.ts";
import type { DmConversation } from "../../contracts/dms.ts";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import { decodeChatContent, encodeChatReply } from "../src/chat/chat-content.ts";
import { createDmClient, findConversation } from "../src/dms/client.ts";
import { preferenceKey, decodePreferences } from "../src/push/preferences.ts";
import { deriveDynamicSkin, themePalette } from "../src/theme/skinTokens.ts";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const envelope = (key: string) => ({ key, body: key, text: key, mentions: ["m"] });
const receipt = { message: { id: "sent" }, replying: true, typing: [] } as unknown as ChatSendResult;
const describe = () => "请重试";

test("文字发送 A 失败，B 确认，输入中的 C 和引用、重试键分别保留", async () => {
  const store = createChatDraftStore();
  const box = store.outbox;
  const keys: string[] = [];
  const send = async ({ key }: { key: string }) => {
    keys.push(key);
    if (keys.length === 1) throw new Error();
    return receipt;
  };
  box.enqueue("room", { ...envelope("A"), replyId: "quoted" }, send, describe);
  box.enqueue("room", envelope("A"), send, describe);
  box.enqueue("room", envelope("B"), send, describe);
  store.write("room", { text: "C", mentions: [] });
  assert.deepEqual(box.read("room").map(row => row.state), ["sending", "queued"]);
  await flush();
  assert.equal(box.read("room").length, 1);
  const failed = box.removeFailed("room", "A")!;
  assert.equal(failed.text, "A");
  assert.equal(failed.replyId, "quoted");
  assert.deepEqual(failed.mentions, ["m"]);
  box.enqueue("room", failed, send, describe);
  await flush();
  assert.deepEqual(keys, ["A", "B", "A"]);
  assert.equal(store.read("room").text, "C");
  assert.equal(box.read("room").length, 0);
});

test("固定种子 1000 次发送故障与清理，账号隔离，清理后迟到回执无效", async () => {
  let seed = 20261213;
  for (let i = 0; i < 1000; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const clear = !!(seed & 256);
    const fail = !!(seed & 1024);
    const box = createChatDraftStore().outbox;
    const other = createChatDraftStore().outbox;
    let delivered = 0;
    box.onSent(() => delivered++);
    const send = async () => {
      if (fail) throw new Error();
      return receipt;
    };
    box.enqueue("same-id", envelope("A"), send, describe);
    if (clear) box.clear("same-id");
    await flush();
    assert.equal(box.read("same-id").length, !clear && fail ? 1 : 0);
    assert.equal(other.read("same-id").length, 0);
    assert.equal(delivered, !clear && !fail ? 1 : 0);
  }
});

test("服务端 trim 后引用纯图仍能解析，异常标记仍是原文", () => {
  const reply = { messageId: "a", speaker: "小然", excerpt: "明天见" };
  const raw = encodeChatReply("", reply)!.trim();
  assert.deepEqual(decodeChatContent(raw), { text: "", reply });
  assert.deepEqual(decodeChatContent(raw + "x"), { text: raw + "x" });
});

test("按人查私信优先查请求，翻页命中后停止", async () => {
  const calls: string[] = [];
  const result = await findConversation({ list: async (box, cursor) => {
    calls.push(box);
    return cursor ? { items: [{ id: "thread", other: { id: "person" } } as DmConversation], next: null }
      : { items: [], next: { at: "1", id: "next" } };
  } }, "person", () => true);
  assert.deepEqual(calls, ["requests", "requests"]);
  assert.equal(result?.id, "thread");
});

test("私信读取失败或游标循环均不降级为新会话", async () => {
  await assert.rejects(findConversation({ list: async () => { throw new Error(); } }, "p", () => true));
  await assert.rejects(findConversation({ list: async () => ({ items: [], next: { at: "1", id: "2" } }) }, "p", () => true));
});

test("举报只提交指定私信和原因", async () => {
  const client = createDmClient(async <T>(method: string, path: string, body?: unknown) => {
    assert.equal(method, "POST");
    assert.equal(path, "/v0/dms/messages/a%2Fb/report");
    assert.deepEqual(body, { reason: "PRIVACY" });
    return { id: "report" } as T;
  });
  assert.equal((await client.report!("a/b", { reason: "PRIVACY" })).id, "report");
});

test("通知偏好按账号隔离，保留旧关闭状态，损坏不默认开启", () => {
  assert.notEqual(preferenceKey("a"), preferenceKey("b"));
  assert.deepEqual(decodePreferences('{"messages":false,"companionActivity":false}'),
    { messages: false, communityInteractions: true, companionActivity: false });
  assert.throws(() => decodePreferences('{"messages":1}'));
  assert.throws(() => decodePreferences("bad"));
});

test("动态皮肤话题、危险与提醒文字对三个背景色阶均达 4.5", () => {
  function light(color: string) {
    return color.slice(1).match(/../g)!.reduce((total, byte, i) => {
      const n = parseInt(byte, 16) / 255;
      return total + [0.2126, 0.7152, 0.0722][i] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
    }, 0.05);
  }
  for (let h = 0; h < 360; h += 5) for (const t of [0, 0.14, 0.24, 0.48, 0.499, 0.5, 0.62, 0.92, 1]) {
    const ui = themePalette(deriveDynamicSkin(h, t));
    for (const bg of ui.background) for (const fg of [ui.topicInk, ui.danger, ui.warning]) {
      const ratio = light(fg) / light(bg);
      assert.ok(Math.max(ratio, 1 / ratio) >= 4.5, [h, t, fg, bg].join(","));
    }
  }
});

test("退出账号时取消各会话排队的发送，迟到成功不通知新会话", async () => {
  const box = createChatDraftStore().outbox;
  const sent: string[] = [];
  const received: string[] = [];
  box.onSent(id => received.push(id));
  const send = async ({ key }: { key: string }) => {
    sent.push(key);
    await Promise.resolve();
    return receipt;
  };
  for (const id of ["a", "b"]) {
    box.enqueue(id, envelope(id), send, describe);
    box.enqueue(id, envelope(id + "-waiting"), send, describe);
  }
  box.clearAll();
  await flush();
  assert.deepEqual(sent, ["a", "b"]);
  assert.deepEqual(received, []);
  assert.deepEqual(box.read("a"), []);
  assert.deepEqual(box.read("b"), []);
});

import { creationOutline, untouchedOutline } from "../src/community/creation.ts";

test("提纲和空话题不能单独发布，用户补充内容或普通帖子可发", () => {
  for (const topic of ["晒小家", "外观分享", "小家教程", "小家求助"]) {
    const outline = creationOutline(topic)!;
    assert.ok(untouchedOutline("#" + topic));
    assert.ok(untouchedOutline(outline));
    assert.ok(!untouchedOutline(outline + " 示例"));
  }
  assert.equal(creationOutline("普通"), undefined);
  assert.ok(!untouchedOutline("#普通"));
});

test("会话未投递提示按聊天隔离，清空后解除退出警告", async () => {
  const box = createChatDraftStore().outbox;
  box.enqueue("one", envelope("a"), async () => { throw new Error(); }, describe);
  assert.equal(box.status("one"), "发送中");
  assert.equal(box.status("two"), undefined);
  await flush();
  assert.equal(box.status("one"), "发送失败");
  assert.ok(box.hasUnsent());
  box.removeFailed("one", "a");
  assert.equal(box.hasUnsent(), false);
});

import { needsFeedPreview, splitBodySegments, unlinkedMentions } from "../src/community/topic-text.ts";

test("长文和多段落进入摘要，保留尚未在正文链接的成员", () => {
  assert.ok(needsFeedPreview("读".repeat(221)));
  assert.ok(needsFeedPreview("行\n".repeat(8) + "尾"));
  assert.equal(needsFeedPreview("普通动态"), false);
  const members = [{ id: "a", displayName: "小林" }, { id: "b", displayName: "小程" }];
  assert.deepEqual(unlinkedMentions(members, splitBodySegments("@小林 你好", members)), [members[1]]);
});
