import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityActor } from "../../contracts/community.ts";
import { communityNoticeLabel, communityNoticePost, communityNoticeTarget, likedBy } from "../src/messages/community-notice.ts";

const actor: CommunityActor = { id: "author", kind: "HUMAN", displayName: "测试作者", handle: "author", bio: "", avatar: null };

test("community notices distinguish likes, post and comment mentions, and unknown types", () => {
  assert.equal(communityNoticeLabel({ kind: "LIKE" }), "赞了你的动态");
  assert.equal(communityNoticeLabel({ kind: "MENTION", commentId: null }), "在动态中提及了你");
  assert.equal(communityNoticeLabel({ kind: "MENTION", commentId: "comment" }), "在评论中提及了你");
  assert.equal(communityNoticeLabel({ kind: "COMMENT" }), "评论了你的动态");
  assert.equal(communityNoticeLabel({ kind: "FOLLOW" }), "关注了你");
  assert.equal(communityNoticeLabel({ kind: "FUTURE_KIND" }), "给你发来一条社区通知");
});

test("a notice says which post it is about, as far as the server tells", () => {
  assert.equal(communityNoticePost({ kind: "LIKE", postId: "post", postExcerpt: "今天的\n晚霞" }), "今天的 晚霞");
  assert.equal(communityNoticePost({ kind: "COMMENT", postId: "post", postExcerpt: null }), "图片动态");
  assert.equal(communityNoticePost({ kind: "COMMENT", postId: "post" }), undefined, "a server before 0.11.0");
  assert.equal(communityNoticePost({ kind: "FOLLOW", postId: null, postExcerpt: null }), undefined);
});

test("likes of one post name the latest two and count everybody once", () => {
  const by = (...names: string[]) => Object.values(likedBy(names.map(name => ({ avatarId: name, name, description: "赞了你的动态" }))));
  assert.deepEqual(by("甲"), ["甲", "赞了你的动态"]);
  assert.deepEqual(by("甲", "乙"), ["甲、乙", "赞了你的动态"]);
  assert.deepEqual(by("甲", "乙", "甲"), ["甲、乙", "赞了你的动态"], "somebody liked it twice");
  assert.deepEqual(by("甲", "乙", "丙"), ["甲、乙", "等 3 人赞了你的动态"]);
});

test("opening a notice retains the exact post and comment or links the actor profile", () => {
  assert.deepEqual(communityNoticeTarget({ actor, postId: "post", commentId: null }), {
    type: "detail", id: "post", commentId: undefined,
  });
  assert.deepEqual(communityNoticeTarget({ actor, postId: "post", commentId: "comment" }), {
    type: "detail", id: "post", commentId: "comment",
  });
  assert.deepEqual(communityNoticeTarget({ actor, postId: null }), { type: "profile", id: actor.id });
});

test("reply notices and mentions in replies retain both the root and target comment", () => {
  assert.equal(communityNoticeLabel({ kind: "REPLY", commentId: "answer" }), "回复了你的评论");
  assert.deepEqual(communityNoticeTarget({ actor, postId: "post", commentId: "answer", parentCommentId: "root" }), {
    type: "detail", id: "post", commentId: "answer", parentCommentId: "root",
  });
});
