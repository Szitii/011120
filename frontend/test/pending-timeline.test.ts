import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "../../contracts/chat.ts";
import { mergePendingTimeline, pendingTimelineMessage } from "../src/chat/pending-timeline.ts";

const at = (second: number) => new Date(Date.UTC(2026, 11, 16, 10, 0, second)).toISOString();
const message = (id: string, second: number): ChatMessage => ({
  ...pendingTimelineMessage(id, at(second)), companionId: "companion", body: id,
});
const ids = (rows: readonly ChatMessage[]) => rows.map(row => row.id);

test("failed local message retains its original chronological place as new replies arrive", () => {
  const failed = pendingTimelineMessage("failed", at(2));
  const first = message("first", 1);
  const reply = message("reply", 3);
  assert.deepEqual(ids(mergePendingTimeline([first], [failed])), ["failed", "first"]);
  assert.deepEqual(ids(mergePendingTimeline([reply, first], [failed])), ["reply", "failed", "first"]);
  assert.deepEqual(ids(mergePendingTimeline([reply, first], [pendingTimelineMessage("new", at(4)), failed])),
    ["new", "reply", "failed", "first"]);
});

test("confirmed receipts win; local text, media and favorites share one timeline", () => {
  const receipt = message("text", 4);
  const old = message("first", 1);
  const actual = [receipt, old];
  const rows = mergePendingTimeline(actual, [
    pendingTimelineMessage("media", at(2)),
    pendingTimelineMessage("text", at(3)),
    pendingTimelineMessage("favorite", at(5)),
  ]);
  assert.deepEqual(ids(rows), ["favorite", "text", "media", "first"]);
  assert.equal(rows[1], receipt);
  assert.deepEqual(ids(actual), ["text", "first"]);
});

test("legacy local entries without timestamps do not jump ahead or gain an invented time", () => {
  const legacy = pendingTimelineMessage("legacy");
  assert.equal(legacy.sentAt, "");
  assert.deepEqual(ids(mergePendingTimeline([message("reply", 3)], [legacy])), ["reply", "legacy"]);
});

test("ties use the same server ordering, including sub-millisecond time", () => {
  const a = pendingTimelineMessage("a", "2026-12-16T10:00:00.123001Z");
  const b = { ...message("b", 0), sentAt: "2026-12-16T10:00:00.123002Z" };
  assert.deepEqual(ids(mergePendingTimeline([b], [a])), ["b", "a"]);
});
