import assert from "node:assert/strict";
import test from "node:test";
import {
  SEED_TOPICS,
  activeTopicQuery,
  extractTopics,
  insertTopic,
  mergeTopicCandidates,
  splitBodySegments,
  splitTopicSegments,
  typedTopicOffset,
} from "../src/community/topic-text.ts";

test("topics: parses inline #topics with Chinese and ASCII and preserves plain text", () => {
  const segments = splitTopicSegments("今天 #今日碎片 很开心，#Deep_Talk\n#小家布置");
  assert.deepEqual(segments, [
    { kind: "text", value: "今天 " },
    { kind: "topic", value: "今日碎片", raw: "#今日碎片" },
    { kind: "text", value: " 很开心，" },
    { kind: "topic", value: "Deep_Talk", raw: "#Deep_Talk" },
    { kind: "text", value: "\n" },
    { kind: "topic", value: "小家布置", raw: "#小家布置" },
  ]);
  assert.deepEqual(extractTopics("今天 #今日碎片 很开心 #今日碎片 #深夜对话"), ["今日碎片", "深夜对话"]);
});

test("topics: detects # trigger and inserts topic cleanly", () => {
  assert.equal(typedTopicOffset("hello ", "hello #"), 6);
  assert.equal(typedTopicOffset("", "#"), 0);
  assert.equal(typedTopicOffset("foo", "foo#"), undefined);
  assert.equal(activeTopicQuery("hello #今日", 6), "今日");
  assert.equal(insertTopic("hello #今", "今日碎片", 6), "hello #今日碎片 ");
  assert.equal(insertTopic("hello", "深夜对话"), "hello #深夜对话 ");
});

test("topics: merges recent, feed, and seed topics with case-insensitive deduplication", () => {
  const merged = mergeTopicCandidates({
    recent: ["今日碎片", "CustomTag"],
    feedTopics: ["customtag", "小家布置", "新话题"],
    seeds: SEED_TOPICS,
  });
  assert.equal(merged[0], "今日碎片");
  assert.equal(merged[1], "CustomTag");
  assert.ok(merged.includes("新话题"));
  assert.equal(merged.filter(t => t.toLowerCase() === "customtag").length, 1);
  assert.deepEqual(
    mergeTopicCandidates({ recent: ["深夜对话"], feedTopics: [], query: "深夜" }),
    ["深夜对话"],
  );
});

test("topics: splitBodySegments parses both #topics and @mentions with actorId resolution", () => {
  const segments = splitBodySegments("和 @林屿 同学 #今日碎片 一起聊 @unknown", [
    { id: "c-1", displayName: "林屿", handle: "linyu" },
  ]);
  assert.deepEqual(segments, [
    { kind: "text", value: "和 " },
    { kind: "mention", value: "林屿", raw: "@林屿", actorId: "c-1" },
    { kind: "text", value: " 同学 " },
    { kind: "topic", value: "今日碎片", raw: "#今日碎片" },
    { kind: "text", value: " 一起聊 " },
    { kind: "mention", value: "unknown", raw: "@unknown" },
  ]);
});
