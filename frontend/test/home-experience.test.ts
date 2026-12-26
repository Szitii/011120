import test from "node:test";
import assert from "node:assert/strict";
import type { ChatMessage, CompanionDays, HomeWeek } from "../../contracts/chat.ts";
import { roomSpeech, roomReplies, sendRetried } from "../src/chat/homeReplies.ts";
import { encodeChatReply, FAVORITE_STICKER_BODY } from "../src/chat/chat-content.ts";
import { nextOccasion } from "../src/home/home-countdown.ts";
import { homeChangeLabel, weekSummary } from "../src/home/recap.ts";

function item(id: string, body: string, tick: number, companionId: string | null = "a") {
  return { id, body, companionId, sentAt: "2026-12-01T12:00:00.00000" + tick + "Z", status: "SENT" } as ChatMessage;
}
const since = item("sent", "", 2, null);

test("小家只显示本次互动后同一家机的新回复，按微秒排序且撤回优先", () => {
  const later = item("last", "带伞", 7);
  const recalled = item("old", "撤回", 5);
  const replies = roomReplies([later, item("prev", "之前", 1), item("other", "别的家机", 6, "b"),
    { ...recalled, status: "RECALLED" }, recalled, later, item("mine", "自己", 5, null),
    item("read", "读过", 4), item("first", "下雨了", 3)], "a", since, new Set(["read"]));
  assert.deepEqual(replies.map(entry => entry.text), ["下雨了", "带伞"]);
});

test("小家气泡清除工具输出、引用原文和收藏表情标记", () => {
  const reply = encodeChatReply("我也去", { messageId: "abc", speaker: "a", excerpt: "不在气泡里复述" })!;
  const replies = roomReplies([item("1", reply, 3), item("2", "<tool_call>hidden</tool_call>好", 4),
    item("3", FAVORITE_STICKER_BODY, 5)], "a", since, new Set());
  assert.deepEqual(replies.map(entry => entry.text), ["我也去", "好", ""]);
});

test("同批回复第一句立即展示，后续依次出现，撤回和退出会清除等待内容", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: (string | null)[] = [];
  const queue = roomSpeech(text => shown.push(text));
  queue.push("a", "先说");
  queue.push("b", "撤回");
  queue.push("c", "后说");
  queue.remove("b");
  assert.deepEqual(shown, ["先说"]);
  t.mock.timers.tick(2400);
  assert.deepEqual(shown, ["先说", "后说"]);
  queue.remove("c");
  assert.equal(shown.at(-1), null);
  queue.push("d", "在吗");
  queue.push("e", "不再出现");
  queue.stop();
  t.mock.timers.tick(30000);
  assert.deepEqual(shown, ["先说", "后说", null, "在吗", null]);
});

test("最近的纪念日展示真实名称，与详情开放范围一致", () => {
  const days: CompanionDays = { today: "2026-12-31", together: "2024-01-01", firsts: [], items: [
    { id: "x", kind: "MARRIED", title: null, date: "2020-12-31", endedOn: null, createdAt: "" },
    { id: "y", kind: "CUSTOM", title: "旅行", date: "2020-12-31", endedOn: null, createdAt: "" },
  ] };
  assert.deepEqual(nextOccasion(days), { name: "旅行", countdown: "就在今天" });
  assert.deepEqual(nextOccasion({ ...days, items: days.items.slice(0, 1) }), { name: "相伴纪念日", countdown: "就在明天" });
});

test("近况和周小结只基于已有事实，不把社区数据写成私聊", () => {
  assert.equal(homeChangeLabel({ kind: "MESSAGES", chatId: "c", count: 1 }, "小白"), "小白给你发了消息");
  assert.equal(homeChangeLabel({ kind: "MESSAGES", chatId: "c", count: 3 }, "小白"), "小白给你发了 3 条消息");
  assert.equal(homeChangeLabel({ kind: "DIARY", entryId: "e", count: 1 }, "小白"), "小白写了 1 篇日记");
  const week = { chatDays: 0, ownerMessages: 0, memoriesAdded: 0, diaryEntries: 0, posts: 7 } as HomeWeek;
  assert.equal(weekSummary(week), "");
  assert.equal(weekSummary({ ...week, chatDays: 2, ownerMessages: 5 }), "这周你们聊了 2 天，你发了 5 条消息。");
});

test("小家里的互动断网时试三次，被拒绝只试一次，都没送到才报失败；离开后不再试", async () => {
  const waits: number[] = [];
  const wait = async (ms: number) => { waits.push(ms); };
  const attempts = async (answers: (Error | string)[], stopped = () => false) => {
    let sent = 0;
    const result = await sendRetried(async () => {
      const answer = answers[sent++];
      if (answer instanceof Error) throw answer;
      return answer;
    }, stopped, wait);
    return [result, sent];
  };
  const offline = new TypeError("offline"), refused = Object.assign(new Error("INVALID_STATE"), { status: 409 }), down = Object.assign(new Error(), { status: 503 });
  assert.deepEqual(await attempts([offline, down, "ok"]), ["ok", 3]);
  assert.deepEqual(waits, [500, 1000]);
  assert.deepEqual(await attempts([offline, offline, offline, "late"]), [undefined, 3]);
  assert.deepEqual(await attempts([refused, "late"]), [undefined, 1]);
  assert.deepEqual(await attempts(["ok"], () => true), [undefined, 0]);
});
