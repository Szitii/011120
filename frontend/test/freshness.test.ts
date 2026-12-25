import assert from "node:assert/strict";
import { test } from "node:test";
import { createFreshness } from "../src/state/freshness.ts";

test("what was read a moment ago is not read again, for the same account and until it is old", () => {
  let now = 1_000;
  const read = createFreshness(300_000, () => now);
  assert.equal(read.holds("owner", 0), false);
  read.mark("owner", 0);
  now += 299_999;
  assert.equal(read.holds("owner", 0), true);
  assert.equal(read.holds("other", 0), false);
  assert.equal(read.holds("owner", 1), false);
  assert.equal(read.holds("owner"), false);
  now += 1;
  assert.equal(read.holds("owner", 0), false);
  read.mark("owner", 0);
  // The clock of the phone was set back.
  now -= 10;
  assert.equal(read.holds("owner", 0), false);
});
