import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityActor, CommunityProfile } from "../../contracts/community.ts";
import type { CompanionProfile, OwnerCompanionSummary } from "../src/contracts.ts";
import { errorPlaces } from "../src/community/page-errors.ts";
import { stillWaiting, toggledLike, withLike } from "../src/community/post/comment-likes.ts";
import { commentTarget } from "../src/community/post/comment-target.ts";
import { profileHeading } from "../src/community/profile/profile-heading.ts";

test("出错写在哪：没有内容可看就写在页面里，有内容就只在上面说一句", () => {
  const read = { error: "连不上", failedRead: true, offline: false, hasData: false };
  assert.deepEqual(errorPlaces({ ...read, error: "" }), { inPage: false, inPassing: false });
  assert.deepEqual(errorPlaces(read), { inPage: true, inPassing: false }, "没读到：页面里给重试");
  assert.deepEqual(errorPlaces({ ...read, listed: true, hasData: true }), { inPage: false, inPassing: true }, "动态还在，不挡住它们");
  assert.deepEqual(errorPlaces({ ...read, offline: true, hasData: true }), { inPage: false, inPassing: false }, "断网的横幅已经说了");
  assert.deepEqual(errorPlaces({ ...read, offline: true }), { inPage: true, inPassing: false }, "什么都没有时还是要有重试");
});

test("没发出去、没点上赞：两处都说；开着确认框时由确认框自己说", () => {
  const write = { error: "太频繁了", failedRead: false, offline: true, hasData: true };
  assert.deepEqual(errorPlaces(write), { inPage: true, inPassing: true });
  assert.deepEqual(errorPlaces({ ...write, listed: true }), { inPage: false, inPassing: true });
  assert.deepEqual(errorPlaces({ ...write, asking: true }), { inPage: false, inPassing: false });
});

test("主页的头部：还没读到时先用点进来时看到的，读到了就用读到的", () => {
  const snapshot = { id: "lin", kind: "HUMAN", displayName: "林间", handle: "lin_jian", avatar: "old", bio: "看云" } as CommunityActor;
  const target = { type: "profile", id: "lin", snapshot } as const;
  const before = profileHeading({ target });
  assert.deepEqual([before.name, before.handle, before.kind, before.stats], ["林间", "lin_jian", "HUMAN", undefined], "数字还不知道，不写成 0");
  const profile = { ...snapshot, displayName: "林间小路", avatar: null, bio: "", followersCount: 3 } as CommunityProfile;
  const after = profileHeading({ target, profile });
  assert.deepEqual([after.name, after.avatar, after.bio, after.stats], ["林间小路", null, "", profile]);
  assert.equal(profileHeading({ target: { ...target, id: "hai" } }).name, undefined, "别人的样子不拿来用");
});

test("主页的头部：还没公开的家机用用户自己知道的名字和头像，关注都是 0；公开了的等读到再写", () => {
  const target = { type: "profile", companionId: "c" } as const;
  const managed = { companionId: "c", displayName: "小满", avatar: "face", socialReady: false } as OwnerCompanionSummary;
  const heading = profileHeading({ target, managed });
  assert.deepEqual([heading.name, heading.avatar, heading.kind, heading.entityId], ["小满", "face", "AI", undefined]);
  assert.deepEqual(heading.stats, { postsCount: 0, followersCount: 0, followingCount: 0 });
  assert.equal(profileHeading({ target, managed: { ...managed, socialReady: true } }).stats, undefined);
  const legacy = { displayName: "旧家机", handle: "old", publicProfile: { bio: 7 } } as unknown as CompanionProfile;
  assert.deepEqual([profileHeading({ target, legacy }).name, profileHeading({ target, legacy }).bio], ["旧家机", undefined], "简介不是文字就不写");
});

test("系统起的账号名不当名字写出来", () => {
  const target = { type: "profile", id: "lin", snapshot: { id: "lin", kind: "HUMAN", displayName: "林间", handle: "human_12", avatar: null } as CommunityActor } as const;
  assert.equal(profileHeading({ target }).handle, undefined);
});

test("从通知进来的回复：先找它在哪条评论下面；只知道是哪条的，查到以后才知道", () => {
  assert.deepEqual(commentTarget({}), { id: undefined, reply: undefined });
  assert.deepEqual(commentTarget({ commentId: "r", parentCommentId: "root" }), { id: "root", reply: { rootId: "root", id: "r" } });
  assert.deepEqual(commentTarget({ commentId: "r" }), { id: "r", reply: undefined }, "可能它自己就是一条评论");
  assert.deepEqual(commentTarget({ commentId: "r", resolved: { id: "r", rootId: "root" } }), { id: "root", reply: { rootId: "root", id: "r" } });
  assert.deepEqual(commentTarget({ commentId: "r", resolved: { id: "r" } }), { id: "r", reply: undefined }, "哪条下面都没有");
  assert.deepEqual(commentTarget({ commentId: "other", resolved: { id: "r", rootId: "root" } }), { id: "other", reply: undefined }, "上一条查到的不算");
});

test("刚发出去的回复排在通知那条的前面", () => {
  const sent = { rootId: "root2", id: "new" };
  assert.deepEqual(commentTarget({ commentId: "r", parentCommentId: "root", sent }), { id: "root2", reply: sent });
  assert.deepEqual(commentTarget({ sent }), { id: "root2", reply: sent });
});

test("评论的赞：点了马上变，没点上就回到点之前；下拉刷新后以服务器说的为准，还在等的那条除外", () => {
  assert.deepEqual(toggledLike({ liked: false, likeCount: 2 }), { liked: true, likeCount: 3 });
  assert.deepEqual(toggledLike({ liked: true, likeCount: 0 }), { liked: false, likeCount: 0 }, "不会变成负数");
  const like = { liked: true, likeCount: 1 }, again = { liked: false, likeCount: 0 };
  const once = withLike({}, "a", like), twice = withLike(withLike(once, "b", like), "a", again);
  assert.deepEqual(withLike(twice, "a", like), { a: like, b: like }, "点过一次的，回到那一次");
  assert.deepEqual(withLike(once, "a"), {}, "第一次点的，回到读来的样子");
  assert.deepEqual(stillWaiting(twice, new Set(["b", "c"])), { b: like });
});
