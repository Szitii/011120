import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { holdToTalk, type HoldActions } from "../src/chat/hold-to-talk.ts";

const { PanResponder, finger } = createRequire(import.meta.url)("./native-touch.cjs");

/** The button, with the finger on the words inside it. Whoever wraps the button would like to scroll. */
function press(blocked = false) {
  const log: string[] = [];
  const actions: HoldActions = {
    blocked,
    begin: () => log.push("begin"),
    finish: discard => log.push(discard ? "discard" : "send"),
    cancelling: next => log.push(next ? "let go to cancel" : "let go to send"),
  };
  const button = PanResponder.create(holdToTalk(() => actions)).panHandlers;
  const page = PanResponder.create({ onMoveShouldSetPanResponder: () => true,
    onPanResponderMove: () => log.push("the page has the finger") }).panHandlers;
  return { log, ...finger([() => page, () => button, () => ({})]) };
}

test("按住时手指抖动不截断录音，松手才发出，只发一次", () => {
  const { log, down, move, up } = press();
  down();
  for (const dy of [1, -3, -10, 2, -41]) move(dy);
  assert.deepEqual(log, ["begin"]);
  up();
  assert.deepEqual(log, ["begin", "send"]);
});

test("上滑到取消再松手，这段录音丢掉；滑回来就照常发出", () => {
  const cancelled = press();
  cancelled.down();
  for (const dy of [-10, -40, -80]) cancelled.move(dy);
  cancelled.up();
  assert.deepEqual(cancelled.log, ["begin", "let go to cancel", "discard", "let go to send"]);

  const back = press();
  back.down();
  for (const dy of [-80, -20]) back.move(dy);
  back.up();
  assert.deepEqual(back.log, ["begin", "let go to cancel", "let go to send", "send"]);
});

test("系统拿走触摸时丢掉录音；正在发送时按不动", () => {
  const lost = press();
  lost.down();
  lost.lose();
  assert.deepEqual(lost.log, ["begin", "discard"]);

  const sending = press(true);
  sending.down();
  sending.up();
  assert.deepEqual(sending.log, []);
});
