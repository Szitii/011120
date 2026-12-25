import assert from "node:assert/strict";
import { test } from "node:test";
import { addBackHandler, hasBackHandler, isBackSwipe, onBackHandlersChanged, runBack } from "../src/state/back-handlers.ts";

test("Back asks the page opened last, and the one below it when that has nothing to do", () => {
  const asked: string[] = [];
  let menu = true, seen = 0;
  const stop = onBackHandlersChanged(() => { seen++; });
  assert.equal(hasBackHandler(), false);
  assert.equal(runBack(), false);
  const page = addBackHandler(() => { asked.push("page"); return true; });
  const top = addBackHandler(() => { asked.push("menu"); const had = menu; menu = false; return had; });
  assert.equal(hasBackHandler(), true);
  assert.equal(runBack(), true);
  assert.equal(runBack(), true);
  assert.deepEqual(asked, ["menu", "menu", "page"]);
  top.remove();
  top.remove();
  assert.equal(hasBackHandler(), true);
  page.remove();
  assert.equal(hasBackHandler(), false);
  assert.equal(seen, 4);
  stop();
});

test("the same handler added twice is taken off once at a time", () => {
  const handler = () => true;
  const first = addBackHandler(handler), second = addBackHandler(handler);
  first.remove();
  first.remove();
  assert.equal(runBack(), true);
  second.remove();
  assert.equal(runBack(), false);
});

test("only a long swipe to the right goes back", () => {
  assert.equal(isBackSwipe(80, 0), true);
  assert.equal(isBackSwipe(200, -100), true);
  assert.equal(isBackSwipe(60, 0), false);
  assert.equal(isBackSwipe(-200, 0), false);
  assert.equal(isBackSwipe(90, 80), false);
});
