import { test } from "node:test";
import assert from "node:assert/strict";
import { shellHeader } from "../src/state/navigation.ts";
import { poll } from "../src/state/polling.ts";

test("页面标题和全局标题互斥", () => {
  assert.equal(shellHeader({ type: "chat" }, false, false), false);
  assert.equal(shellHeader({ type: "settings" }, false, false), true);
  assert.equal(shellHeader({ type: "root", tab: "home" }, false, true), false);
  assert.equal(shellHeader({ type: "community-target", target: { type: "blocks" } }, false, false), true);
});

test("共享轮询不重入，取消后迟到的完成事件不会重启", async () => {
  let calls = 0;
  let finish!: () => void;
  const run = () => new Promise<void>(resolve => { calls++; finish = resolve; });
  const stop = poll(run, 1);
  const other = poll(run, 1);
  await new Promise(resolve => setTimeout(resolve, 15));
  stop();
  other();
  assert.equal(calls, 1);
  finish();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls, 1);
});

import { noticeTime, resistedDrag, stateAttributes, touchInset } from "../src/theme/interaction.ts";

test("触控补偿达到 44pt，拖拽过界连续、单调且有上限", () => {
  for (let i = 0; i < 2000; i++) {
    const size = i / 10;
    assert.equal(size + 2 * touchInset(size), Math.max(44, size));
    const current = resistedDrag(i);
    assert.ok(current >= resistedDrag(i - 1) && current <= i && current < 192);
    if (i <= 96) assert.equal(current, i);
  }
});

test("a control's state reaches a web page as attributes, a pressed button and a selected tab each in their own word", () => {
  assert.deepEqual(stateAttributes({ checked: false, busy: true }, "checkbox"), { "aria-checked": false, "aria-expanded": undefined, "aria-busy": true, "aria-selected": undefined });
  assert.equal(stateAttributes({ selected: true }, "button")["aria-pressed"], true);
  assert.equal(stateAttributes({ selected: true }, "tab")["aria-selected"], true);
  assert.equal(stateAttributes(undefined)["aria-checked"], undefined);
});

test("a notice stays as long as it takes to read", () => {
  assert.equal(noticeTime("已保存"), 1800);
  assert.ok(noticeTime("这段内容违反内容规则（例如涉及未成年人的性内容、违法内容），没有提交。请修改后再试。") > 4_000);
});
