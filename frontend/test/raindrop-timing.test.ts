import test from "node:test";
import assert from "node:assert/strict";
import { RAINDROP_TIMING, raindropGreeting, raindropRevealDelay } from "../src/components/raindrop-timing.ts";

test("fast startup still shows the rain window for its minimum presentation time", () => {
  assert.equal(raindropRevealDelay(10900, 10000), 200);
  assert.equal(raindropRevealDelay(11400, 10000), 0);
});

test("a late drop restarts the reveal wait and each ripple can finish before reveal", () => {
  assert.equal(raindropRevealDelay(11000, 10000, 11000), 650);
  assert.equal(raindropRevealDelay(11400, 10000, 11300), 550);
  assert.equal(raindropRevealDelay(10900, 10000, 10100), 200);
  assert.ok(RAINDROP_TIMING.ripple < RAINDROP_TIMING.interactionHold);
});

test("greetings use the local hour boundaries across midnight", () => {
  assert.deepEqual([4, 5, 11, 17, 22, 0].map(raindropGreeting), [
    "夜深了", "早安", "午后好", "晚上好", "夜深了", "夜深了",
  ]);
});
