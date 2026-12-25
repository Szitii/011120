import assert from "node:assert/strict";
import { test } from "node:test";
import { markConversationRead, type UnreadConversation } from "../src/messages/mark-read.ts";

/** What happened, in order. */
async function marked(conversation: Partial<UnreadConversation>, reminder = true) {
  const steps: string[] = [];
  const step = (name: string) => async () => { steps.push(name); };
  await markConversationRead({ told: () => steps.push("told"), failed: "没成", ...conversation },
    { reminder, forgetReminder: step("forget"), onRead: () => steps.push("onRead"), say: message => steps.push(message) });
  return steps;
}
const refuse = (failure: unknown) => async () => { throw failure; };

test("标为已读：服务器收下了，再去掉自己标的未读", async () => {
  assert.deepEqual(await marked({ tell: async () => undefined }), ["told", "forget"]);
  assert.deepEqual(await marked({ tell: async () => undefined }, false), ["told"]);
});

test("标为已读时没有网络：先记在这台手机上，也算读过；官方对话记不了，说没成", async () => {
  const steps: string[] = [];
  const keep = async () => { steps.push("keep"); };
  assert.deepEqual(await marked({ tell: refuse(new TypeError("network")), keep }), ["forget", "onRead"]);
  assert.deepEqual(steps, ["keep"]);
  assert.deepEqual(await marked({ tell: refuse(new TypeError("network")) }), ["没成"]);
});

test("服务器回绝了就是没成，不记着以后再报；没有可报的也说一声", async () => {
  const keep = async () => assert.fail("kept");
  assert.deepEqual(await marked({ tell: refuse({ status: 500 }), keep }), ["没成"]);
  assert.deepEqual(await marked({ keep }), ["暂时无法标为已读，请打开会话查看。"]);
});
