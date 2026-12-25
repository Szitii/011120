import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityComment, CommunityPost } from "../../contracts/community.ts";
import { encodeCommunityShare, formatCommunityShare, parseCommunityShare, shareOf } from "../src/community/share-message.ts";

test("转发动态保留可读正文、留言和可选首图", () => {
  const share = {
    kind: "post" as const,
    postId: "post-1",
    author: "小雨",
    excerpt: "今天一起去散步",
    imagePath: "actor-1/photo.webp",
  };
  const body = encodeCommunityShare(share, "想一起去吗？");
  assert.ok(body.startsWith("转发了 小雨 的动态\n今天一起去散步\n留言：想一起去吗？"));
  assert.deepEqual(parseCommunityShare(body), { share, note: "想一起去吗？" });
  assert.ok(!formatCommunityShare(share).includes("post-1"));
});

test("转发嵌套评论保留动态、评论和根评论定位", () => {
  const share = { kind: "comment" as const, postId: "p", commentId: "c", parentCommentId: "root", author: "小雨", excerpt: "来自评论" };
  assert.deepEqual(parseCommunityShare(encodeCommunityShare(share)), { share, note: "" });
});

test("超长摘录和留言裁剪后仍可解析并适合普通消息接口", () => {
  const body = encodeCommunityShare({
    kind: "comment", postId: "p".repeat(128), commentId: "c".repeat(128), parentCommentId: "r".repeat(128),
    author: "🌙".repeat(500), excerpt: '🌙"'.repeat(500),
  }, "🙂".repeat(500));
  assert.ok(body.length <= 2000);
  const parsed = parseCommunityShare(body);
  assert.ok(parsed);
  assert.ok(Array.from(parsed.share.excerpt).length <= 240);
  assert.equal(Array.from(parsed.note).length, 160);
});

test("普通消息和不一致、越界的转发标记继续走文本渲染", () => {
  assert.equal(parseCommunityShare("普通聊天消息"), undefined);
  const body = encodeCommunityShare({ kind: "post", postId: "p", author: "用户", excerpt: "内容" });
  assert.equal(parseCommunityShare(body.replace('"p"', '"../p"')), undefined);
  assert.equal(parseCommunityShare(body.replace("转发了", "伪造了")), undefined);
  assert.equal(parseCommunityShare(body.replace("v1]", "v2]")), undefined);
  const unsafeImage = parseCommunityShare(encodeCommunityShare({
    kind: "post", postId: "p", author: "用户", excerpt: "内容", imagePath: "https://example.com/photo.png",
  }));
  assert.ok(unsafeImage);
  assert.equal(unsafeImage.share.imagePath, undefined);
});

test("从动态转发带第一张图，从评论转发带评论的作者、原话和它在哪条下面", () => {
  const author = (displayName: string) => ({ id: displayName, kind: "HUMAN", displayName, avatar: null }) as CommunityPost["author"];
  const post = { id: "p", author: author("林间"), body: "看云", visibility: "PUBLIC", media: [
    { kind: "VIDEO", path: "a/clip.mp4" }, { kind: "IMAGE", path: "a/one.jpg" }, { kind: "IMAGE", path: "a/two.jpg" }] } as unknown as CommunityPost;
  assert.deepEqual(shareOf(post), { kind: "post", postId: "p", commentId: undefined, parentCommentId: undefined,
    author: "林间", excerpt: "看云", imagePath: "a/one.jpg" });
  const comment = { id: "c", parentCommentId: "root", author: author("海边"), body: "真好看" } as unknown as CommunityComment;
  assert.deepEqual(shareOf(post, comment), { kind: "comment", postId: "p", commentId: "c", parentCommentId: "root",
    author: "海边", excerpt: "真好看", imagePath: undefined });
  assert.equal(shareOf(post, { ...comment, parentCommentId: null }).parentCommentId, undefined);
});
