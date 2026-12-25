import assert from "node:assert/strict";
import { test } from "node:test";
import { computeCurlAngleDeg, dragAxis, isBackSwipe, turnsOver, uMaxForAngle } from "../src/diary/page-turn.ts";

test("一次拖动是翻页、滚动正文还是离开日记本", () => {
  const phone = (dx: number, dy: number, startX = 200) => dragAxis(dx, dy, startX, false, false);
  assert.equal(phone(5, 3), "none");
  assert.equal(phone(3, 9), "vertical");
  assert.equal(phone(-20, 4), "horizontal");
  assert.equal(phone(20, 4), "horizontal");
  // Slanting: not decided yet.
  assert.equal(phone(10, 9), "none");
  // From near the left edge, to the right: out of the book. To the left it still turns.
  assert.equal(phone(20, 4, 60), "back");
  assert.equal(phone(-20, 4, 60), "horizontal");
  // The web leaves the book in its own way: that drag is not taken from it.
  assert.equal(dragAxis(20, 4, 60, true, true), "none");
  assert.equal(dragAxis(20, 4, 60, true, false), "horizontal");
  assert.equal(dragAxis(-20, 4, 60, true, true), "horizontal");
});

test("松手时翻过去还是落回来：过半、过一小段又没往回甩，或甩得够快", () => {
  for (const [direction, on] of [["next", -1], ["prev", 1]] as const) {
    assert.equal(turnsOver(direction, 0.5, 0), true);
    assert.equal(turnsOver(direction, 0.2, 0), true);
    assert.equal(turnsOver(direction, 0.2, on * -0.4), false);
    assert.equal(turnsOver(direction, 0.05, 0), false);
    assert.equal(turnsOver(direction, 0.05, on * 0.2), true);
    assert.equal(turnsOver(direction, 0.05, on * -0.2), false);
  }
});

test("返回书架要拖得够远、够平", () => {
  assert.equal(isBackSwipe(60, 10), true);
  assert.equal(isBackSwipe(60, -10), true);
  assert.equal(isBackSwipe(40, 0), false);
  assert.equal(isBackSwipe(60, 50), false);
  assert.equal(isBackSwipe(-60, 0), false);
});

test("卷页的角度：中间是平的，越靠边越斜，往回翻时方向相反，不超过上限", () => {
  assert.equal(computeCurlAngleDeg("next", 250, 500, 0), 0);
  const low = computeCurlAngleDeg("next", 500, 500, 0);
  assert.ok(low > 0);
  assert.equal(computeCurlAngleDeg("next", 0, 500, 0), -low);
  assert.equal(computeCurlAngleDeg("prev", 500, 500, 0), -low);
  assert.equal(computeCurlAngleDeg("next", 500, 500, -5_000), 28);
  // Flat, half the width is what it has to go; aslant, more.
  assert.equal(uMaxForAngle(300, 500, 0), 150);
  assert.ok(uMaxForAngle(300, 500, 20) > 150);
});
