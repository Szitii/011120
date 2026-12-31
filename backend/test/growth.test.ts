import assert from "node:assert/strict";
import { it } from "node:test";
import { growth, worked } from "./growth.ts";

/** Works for so many milliseconds, whatever the machine. */
const work = (ms: number) => {
  const began = process.threadCpuUsage();
  for (;;) {
    const { user, system } = process.threadCpuUsage(began);
    if (user + system >= ms * 1000) return;
  }
};

it("tells reading once from reading again and again, also when the first rounds were spoilt", () => {
  assert.ok(worked(() => work(20)) >= 20);
  const once = growth(size => work(size), 15);
  assert.ok(once > 1.5 && once < 2.5, `read once: ${once}`);
  const again = growth(size => work(size * size / 15), 15);
  assert.ok(again > 3.5, `read again and again: ${again}`);
  let rounds = 0;
  const spoilt = growth(size => { if (size === 30) rounds += 1; work(size === 30 && rounds <= 3 ? 50 : size); }, 15);
  assert.ok(spoilt < 2.5 && rounds > 3, `three spoilt rounds: ${spoilt} after ${rounds}`);
  assert.equal(growth(() => work(1), 15), 0, "too short to tell");
});
