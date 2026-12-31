import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityPost } from "../../contracts/community.ts";
import { createFeedBucketStore, updateFeedBucket } from "../src/community/feed-scroll.ts";
import { feedAfterChanges, feedAfterEvent, withChanges, withoutRow, type PostFeed, type PostRows } from "../src/community/post-rows.ts";

const post = (id: string, more: Partial<CommunityPost> = {}) => ({ id, body: id, likeCount: 0, ...more }) as CommunityPost;
const rows = (...ids: string[]): PostRows => ({ items: ids.map(id => post(id)), nextCursor: "next" });
const feed = (recommended?: PostRows, following?: PostRows): PostFeed => {
  const empty: PostFeed = createFeedBucketStore("OWNER:me");
  const filled = updateFeedBucket(empty, "RECOMMENDED", bucket => ({ ...bucket, data: recommended }));
  return updateFeedBucket(filled, "FOLLOWING", bucket => ({ ...bucket, data: following }));
};
const ids = (state: PostFeed, tab: keyof PostFeed["buckets"]) => state.buckets[tab].data?.items.map(item => item.id);

test("列表里没有这条动态：还是原来那一份，不重画", () => {
  const list = rows("a", "b");
  assert.equal(withoutRow(list, "c"), list);
  assert.equal(withChanges(list, "c", { likeCount: 9 }), list);
  const state = feed(list, rows("a"));
  assert.equal(feedAfterChanges(state, "c", { likeCount: 9 }), state);
  assert.equal(feedAfterEvent(state, { type: "remove", tempId: "c" }), state);
});

test("赞了一条：两个标签里的都跟着变，别的几条不动，翻到第几页也不动", () => {
  const before = feed(rows("a", "b"), rows("b"));
  const after = feedAfterChanges(before, "b", { likedByMe: true, likeCount: 1 });
  assert.deepEqual(after.buckets.RECOMMENDED.data?.items.map(item => item.likeCount), [0, 1]);
  assert.deepEqual(after.buckets.FOLLOWING.data?.items.map(item => item.likeCount), [1]);
  assert.equal(after.buckets.RECOMMENDED.data?.items[0], before.buckets.RECOMMENDED.data?.items[0]);
  assert.equal(after.buckets.RECOMMENDED.data?.nextCursor, "next");
});

test("刚发的动态：先放在推荐最上面，发出去后在原地换成正式的一条；关注里没有自己的", () => {
  const sending = feedAfterEvent(feed(rows("a", "b"), rows("b")), { type: "prepend", post: post("temp") });
  assert.deepEqual(ids(sending, "RECOMMENDED"), ["temp", "a", "b"]);
  assert.deepEqual(ids(sending, "FOLLOWING"), ["b"]);
  const newer = feedAfterEvent(sending, { type: "prepend", post: post("later") });
  assert.deepEqual(ids(feedAfterEvent(newer, { type: "replace", tempId: "temp", post: post("sent") }), "RECOMMENDED"), ["later", "sent", "a", "b"]);
});

test("发出去之前信息流已经重读到它：只留一条；占位的那条不在了就放回最上面", () => {
  const event = { type: "replace", tempId: "temp", post: post("sent", { body: "正式" }) } as const;
  assert.deepEqual(ids(feedAfterEvent(feed(rows("temp", "sent", "a")), event), "RECOMMENDED"), ["sent", "a"]);
  const reread = feedAfterEvent(feed(rows("a", "sent")), event);
  assert.deepEqual(ids(reread, "RECOMMENDED"), ["sent", "a"]);
  assert.equal(reread.buckets.RECOMMENDED.data?.items[0]?.body, "正式");
});

test("没发出去或被删掉：两个标签里都拿走；还没读过的标签照样是没读过", () => {
  const gone = feedAfterEvent(feed(rows("temp", "a"), rows("a", "temp")), { type: "remove", tempId: "temp" });
  assert.deepEqual([ids(gone, "RECOMMENDED"), ids(gone, "FOLLOWING")], [["a"], ["a"]]);
  const unread = feed();
  assert.equal(feedAfterEvent(unread, { type: "prepend", post: post("temp") }), unread);
});
