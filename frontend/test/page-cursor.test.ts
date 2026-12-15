import assert from "node:assert/strict";
import test from "node:test";
import { advanceCursor } from "../src/state/page-cursor.ts";

test("技能和日记成功翻页后拦截原地重复和跨页循环", () => {
  const seen = new Set<string>();
  assert.equal(advanceCursor(seen, undefined, "a"), "a");
  assert.equal(advanceCursor(seen, "a", "b"), "b");
  assert.equal(advanceCursor(seen, "b", "a"), null);
  assert.equal(advanceCursor(seen, "b", "b"), null);
});

test("刷新重新开始，后续游标在成功读取前不占用查找次数", () => {
  const seen = new Set(["older", "oldest"]);
  assert.equal(advanceCursor(seen, undefined, "older"), "older");
  assert.equal(seen.size, 0);
  assert.equal(advanceCursor(seen, "older", null), null);
  assert.deepEqual([...seen], ["older"]);
});
