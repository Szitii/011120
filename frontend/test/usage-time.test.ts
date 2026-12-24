import assert from "node:assert/strict";
import test from "node:test";
import { canInterrupt, holdInterruptions, noteComposer, takeTurn } from "../src/state/interruption.ts";
import { answerReminder, BREAK_MS, countUsage, readStretch, REMIND_EVERY_MS, reminderDue, usageText, type UsageStretch } from "../src/state/usage-time.ts";

const MINUTE = 60_000;
const start = Date.parse("2026-12-23T20:00:00+08:00");

/** Counts every 20 seconds, as the app does. */
function use(stretch: UsageStretch | undefined, minutes: number, from = stretch?.seenAt ?? start) {
  let next = countUsage(stretch, from, false);
  for (let at = from + 20_000; at <= from + minutes * MINUTE; at += 20_000) next = countUsage(next, at, true);
  return next;
}

test("连续用满两小时提醒一次，回答后到四小时才有下一次", () => {
  let stretch = use(undefined, 119);
  assert.equal(reminderDue(stretch), false);
  stretch = use(stretch, 1);
  assert.equal(stretch.usedMs, REMIND_EVERY_MS);
  assert.equal(reminderDue(stretch), true);
  stretch = use(stretch, 15);
  assert.equal(reminderDue(stretch), true, "没回答就一直等着");
  stretch = answerReminder(stretch);
  assert.equal(reminderDue(stretch), false);
  stretch = use(stretch, 104);
  assert.equal(reminderDue(stretch), false);
  assert.equal(reminderDue(use(stretch, 1)), true);
});

test("短暂离开不算休息也不算使用，离开够久重新计时", () => {
  const before = use(undefined, 100);
  const back = countUsage(before, before.seenAt + BREAK_MS - 1, false);
  assert.equal(back.usedMs, before.usedMs);
  assert.equal(reminderDue(use(back, 20)), true);
  const rested = countUsage(before, before.seenAt + BREAK_MS, false);
  assert.deepEqual(rested, { usedMs: 0, answered: 0, seenAt: before.seenAt + BREAK_MS });
  assert.equal(countUsage(before, before.seenAt + 8 * 60 * MINUTE, true).usedMs, 0, "电脑合上盖子的几小时不算使用");
});

test("App 被关掉再打开接着算，读不出来就重新算，时钟往回拨不清零", () => {
  const before = use(undefined, 90);
  assert.deepEqual(readStretch(JSON.stringify(before)), before);
  for (const broken of [null, "", "{", "null", "[]", '{"usedMs":"1","answered":0,"seenAt":1}', '{"usedMs":-1,"answered":0,"seenAt":1}']) {
    assert.equal(readStretch(broken), undefined);
  }
  assert.equal(countUsage(before, before.seenAt - 60 * MINUTE, true).usedMs, before.usedMs);
});

test("时长说人话", () => {
  assert.equal(usageText(REMIND_EVERY_MS), "2 小时");
  assert.equal(usageText(REMIND_EVERY_MS + 5.5 * MINUTE), "2 小时 5 分钟");
});

test("录音、弹窗和正在打字时不打扰", () => {
  assert.equal(canInterrupt(false, start), true);
  const release = holdInterruptions();
  const second = holdInterruptions();
  release();
  release();
  assert.equal(canInterrupt(false, start), false);
  second();
  assert.equal(canInterrupt(false, start), true);

  assert.equal(canInterrupt(true, start), false, "别的输入框里有光标就等");
  noteComposer("写到一半", true, start);
  assert.equal(canInterrupt(true, start + 30_000), false);
  assert.equal(canInterrupt(true, start + 60_000), true, "停笔一分钟算空闲，否则键盘一直开着就永远等不到");
  noteComposer("写到一半", false, start + 20_000);
  assert.equal(canInterrupt(false, start + 30_000), false, "收起键盘去挑表情，还在写");
  assert.equal(canInterrupt(false, start + 60_000), true, "收起键盘不算又写了一笔");
  assert.equal(canInterrupt(true, start + 60_000), false, "光标在同一页的别的输入框里");
  noteComposer("", true, start);
  assert.equal(canInterrupt(true, start + 5_000), false, "刚发出去，可能接着写下一句");
  assert.equal(canInterrupt(true, start + 10_000), true, "发完没再写");
  noteComposer();
  assert.equal(canInterrupt(true, start + 10_000), false);
  assert.equal(canInterrupt(false, start), true);
});

test("自己弹出来的提醒一次只有一个，有人在忙就等", () => {
  const menu = holdInterruptions();
  assert.equal(takeTurn(false, start), undefined, "长按菜单开着");
  menu();
  noteComposer("帮我记着明天早上", true, start);
  assert.equal(takeTurn(true, start + 2_000), undefined, "正在打字");
  noteComposer("", true, start + 3_000);
  const first = takeTurn(true, start + 13_000);
  assert.ok(first);
  assert.equal(takeTurn(true, start + 13_000), undefined, "同一刻轮到的第二个要等第一个关掉");
  first();
  const second = takeTurn(true, start + 13_000);
  assert.ok(second);
  second();
  noteComposer();
});
