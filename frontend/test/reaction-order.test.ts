import { test } from "node:test";
import assert from "node:assert/strict";
import type { CommunityPost } from "../../contracts/community.ts";
import { createPostStore } from "../src/community/postReactionStore.ts";

const post = (id: string) => ({ id, likeCount: 5, likedByMe: false, bookmarkedByMe: false } as CommunityPost);
const open = (generation: number, limit = 200) => createPostStore("owner:" + generation, "OWNER:test", limit);

test("固定种子 1500 组赞藏乱序、失败回滚、迟到响应与账号切换", () => {
  let seed = 0x412ee;
  for (let i = 0; i < 1500; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const store = open(i);
    const first = { ...post("id"), likedByMe: !!(seed & 32), bookmarkedByMe: !!(seed & 64) };
    const start = store.version();
    const like = store.begin(first, "pendingLike")!;
    const bookmark = store.begin(first, "pendingBookmark")!;
    const liked = { liked: like.value, likeCount: first.likeCount + (like.value ? 1 : -1) };
    const likedOk = !!(seed & 1);
    const bookmarkOk = !!(seed & 2);
    const settleLike = () => like.settle(likedOk ? liked : undefined);
    const settleBookmark = () => bookmark.settle(bookmarkOk ? { bookmarked: bookmark.value } : undefined);
    const actions = seed & 4 ? [settleLike, settleBookmark] : [settleBookmark, settleLike];
    actions[0]();
    store.remember([first], start);
    actions[1]();
    const expected = { ...first, likedByMe: likedOk ? liked.liked : first.likedByMe,
      likeCount: likedOk ? liked.likeCount : first.likeCount,
      bookmarkedByMe: bookmarkOk ? bookmark.value : first.bookmarkedByMe };
    assert.deepEqual(store.snapshot(first.id), expected);
    const late = store.begin(first, "pendingLike")!;
    assert.equal(like.settle(liked), false);
    store.reset();
    const next = createPostStore("next:" + i, "OWNER:other");
    next.remember([first]);
    assert.equal(late.settle(liked), false);
    assert.deepEqual(next.snapshot(first.id), first);
    assert.equal(store.snapshot(first.id), undefined);
  }
});

test("LRU 保留进行中事务，删除使旧回包失效，刷新接受服务端计数", () => {
  const store = open(1, 2);
  const tx = store.begin(post("p"), "pendingLike")!;
  store.remember([post("a"), post("b")]);
  assert.equal(store.snapshot("a"), undefined);
  assert.equal(store.snapshot("p")?.likedByMe, true);
  tx.settle({ liked: true, likeCount: 6 });
  store.remember([{ ...post("p"), likeCount: 42 }]);
  assert.equal(store.snapshot("p")?.likeCount, 42);
  const late = store.begin(post("p"), "pendingBookmark")!;
  const start = store.version();
  store.forget("p");
  assert.equal(late.settle({ bookmarked: true }), false);
  assert.equal(store.validRead(start), false);
  assert.equal(store.snapshot("p"), undefined);
});

test("发布防双击，切换身份后旧发布不回填、不提示", async () => {
  const store = open(1, 1);
  let calls = 0;
  const send = async () => { calls++; return post("real"); };
  const unexpected = () => assert.fail("过期事务回调");
  const run = () => store.publish(post("temp"), send, unexpected, unexpected);
  const tasks = [run(), run()];
  store.remember([post("another")]);
  assert.equal(store.isOptimisticPostPending("temp"), true);
  store.reset();
  await Promise.all(tasks);
  assert.equal(calls, 1);
  assert.deepEqual(store.cached(), []);
});

test("迟到快照不能覆盖较新刷新或在撤权后复活动态", () => {
  const store = open(1);
  const older = store.version();
  const newer = store.version();
  const row = { ...post("1"), author: { id: "author" } } as CommunityPost;
  store.remember([{ ...row, likeCount: 9 }], newer);
  store.remember([row], older);
  assert.equal(store.snapshot("1")?.likeCount, 9);
  store.revokeAuthor("author");
  assert.deepEqual(store.remember([row], newer), []);
  assert.equal(store.snapshot("1"), undefined);
});

test("发布失败仅移除临时项，成功保持渲染键，LRU 读取提升最近项", async () => {
  const store = open(1, 3);
  const unexpected = () => assert.fail("错误回调");
  let failures = 0;
  await store.publish(post("old"), async () => { throw new Error("offline"); }, unexpected, () => failures++);
  assert.equal(failures, 1);
  assert.deepEqual(store.prepended(), []);
  await store.publish(post("temp"), async () => post("real"), () => {}, unexpected);
  assert.equal(store.getStablePostRenderKey("real"), "temp");
  store.remember([post("a"), post("b")]);
  store.snapshot("real");
  store.remember([post("c")]);
  assert.equal(store.snapshot("a"), undefined);
  assert.equal(store.snapshot("real")?.id, "real");
});

test("点赞、收藏、评论数各说各的变化，评论数不被更早的回包盖掉", () => {
  const store = open(1);
  const heard: object[] = [];
  store.subscribePostReactions((_viewer, id, changes) => heard.push({ id, ...changes }));
  store.setCommentsCount("p", 3);
  assert.deepEqual(heard, [], "没有读过的动态没有人在看");
  const late = store.version();
  store.remember([{ ...post("p"), commentsCount: 1 }]);
  store.begin(store.snapshot("p")!, "pendingLike")!.settle({ liked: true, likeCount: 6 });
  store.begin(store.snapshot("p")!, "pendingBookmark");
  store.setCommentsCount("p", 2);
  assert.deepEqual(heard, [{ id: "p", likedByMe: true, likeCount: 6 }, { id: "p", likedByMe: true, likeCount: 6 },
    { id: "p", bookmarkedByMe: true }, { id: "p", commentsCount: 2 }]);
  store.remember([{ ...post("p"), commentsCount: 1 }], late);
  assert.equal(store.snapshot("p")?.commentsCount, 2);
});

test("没发出的评论按动态留着，发出就删，读失败不清，最多二十条", () => {
  const store = open(1);
  const draft = (text: string) => ({ text, mentions: [], key: "key-" + text });
  store.keepCommentDraft("p", draft("写到一半"));
  store.reset();
  assert.deepEqual(store.commentDraft("p"), draft("写到一半"));
  store.keepCommentDraft("p");
  assert.equal(store.commentDraft("p"), undefined);
  for (let i = 0; i <= 20; i++) store.keepCommentDraft(String(i), draft(String(i)));
  assert.equal(store.commentDraft("0"), undefined);
  assert.equal(store.commentDraft("1")?.text, "1");
  assert.equal(open(2).commentDraft("1"), undefined, "另一个账号或身份看不到");
});
