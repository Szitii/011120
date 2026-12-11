import assert from "node:assert/strict";
import test from "node:test";
import type { Chat, ChatMessage, ChatPage, ChatShare } from "../../contracts/chat.ts";
import type { CommunityComment } from "../../contracts/community.ts";
import { displayChatContent, encodeChatReply } from "../src/chat/chat-content.ts";
import { mergeChatMessages } from "../src/chat/chat-recall.ts";
import { createChatClient } from "../src/chat/client.ts";
import { historyMatches } from "../src/chat/history-search.ts";
import { createCommunityClient } from "../src/community/client.ts";
import { findSharedCommentRoot } from "../src/community/shared-comment.ts";
import { decodeStructuredShare, encodeCommunityShare, structuredShareInput } from "../src/community/share-message.ts";
import { topicQuery } from "../src/community/topic-text.ts";
import { conversationSummary } from "../src/messages/conversation-summary.ts";

const target = { kind: "comment", postId: "post-1", commentId: "comment-1", parentCommentId: "root-1" } as const;
const staleCard: ChatShare = {
  kind: "COMMENT", postId: target.postId, commentId: target.commentId, available: true,
  author: null, excerpt: "旧社区摘要", firstImage: "actor/fixture.jpg",
};
const hiddenCard = { ...staleCard, available: false };
const legacy = encodeCommunityShare({ ...target, author: "历史昵称", excerpt: "旧社区摘要", imagePath: "actor/fixture.jpg" }, "旧留言");
const shared: ChatMessage = {
  id: "message-1", companionId: null, body: legacy, share: staleCard, sentAt: "2026-12-11T00:00:00Z",
  mentions: [], status: "SENT", failure: null, retryable: false,
};
const chat: Chat = { id: "chat", title: null, direct: true, members: [], lastMessage: shared,
  typing: [], replying: false, activeAt: shared.sentAt };

test("topic parameters keep one exact token and preserve the feed cursor", async () => {
  assert.equal(topicQuery("  # 绍兴  "), "绍兴");
  assert.equal(topicQuery("#绍兴,旅行"), undefined);
  assert.equal(topicQuery("绍 兴"), undefined);
  assert.equal(topicQuery("🌙".repeat(33)), undefined);
  const calls: string[] = [];
  const community = createCommunityClient(async <T>(_method: string, path: string) => {
    calls.push(path);
    return { items: [], nextCursor: null } as T;
  });
  const viewer = { kind: "OWNER", id: "viewer" } as const;
  await community.feed(viewer, { topic: "#绍兴", cursor: "cursor|id", mode: "LATEST" });
  await community.topics!(viewer, { q: "#绍", limit: 8 });
  await community.topics!(viewer);
  await assert.rejects(community.feed(viewer, { topic: "绍 兴" }));
  assert.deepEqual(calls.map(path => {
    const parsed = new URL(path, "https://fixture.invalid");
    return [parsed.pathname, Object.fromEntries(parsed.searchParams)];
  }), [
    ["/v0/community/feed", { actorKind: "OWNER", actorId: "viewer", topic: "绍兴", cursor: "cursor|id", mode: "LATEST" }],
    ["/v0/community/topics", { actorKind: "OWNER", actorId: "viewer", q: "绍", limit: "8" }],
    ["/v0/community/topics", { actorKind: "OWNER", actorId: "viewer" }],
  ]);
});

test("structured sharing encodes only contract fields and omits an empty note", async () => {
  const post = structuredShareInput({ ...target, kind: "post" }, "  ");
  const comment = structuredShareInput(target, " 一起看看 ");
  assert.deepEqual(post, { share: { kind: "POST", postId: "post-1" } });
  assert.deepEqual(comment, { body: "一起看看", share: { kind: "COMMENT", postId: "post-1", commentId: "comment-1" } });
  const client = createChatClient(async <T>(...request: unknown[]) => {
    assert.deepEqual(request, ["POST", "/v0/chats/chat/messages", post, "share-key"]);
    return { message: shared, typing: [], replying: false } as T;
  });
  await client.sendMessage("chat", "", undefined, "share-key", undefined, post.share);
  const decoded = decodeStructuredShare(staleCard, "[分享]");
  assert.ok(decoded.available);
  assert.equal(decoded.note, "");
  assert.equal(decoded.share.commentId, target.commentId);
});

test("a hidden structured card outranks stale text, images and quote snapshots", () => {
  const hidden = { ...shared, share: hiddenCard };
  const reply = { ...shared, id: "reply", share: null, body: encodeChatReply("留下这句", {
    messageId: shared.id, speaker: "历史昵称", excerpt: "旧社区摘要",
  })! };
  assert.deepEqual(displayChatContent(legacy, hiddenCard).forwarded, { available: false });
  assert.equal(displayChatContent(legacy).forwarded?.available, true);
  assert.equal(conversationSummary(hidden), "内容已不可见");
  assert.equal(historyMatches(hidden, "旧社区摘要", { type: "forwarded" }), false);
  assert.equal(historyMatches(hidden, "", { type: "forwarded" }), true);
  const projected = mergeChatMessages([shared, reply], [hidden]);
  assert.equal(projected.find(item => item.id === shared.id)?.share?.firstImage, null);
  assert.equal(projected.find(item => item.id === shared.id)?.body, null);
  assert.equal(displayChatContent(projected.find(item => item.id === reply.id)?.body).reply?.excerpt, "内容已不可见");
});

test("a late history response cannot restore a card after the inbox reports it hidden", async () => {
  let resolvePage!: (page: ChatPage) => void;
  const client = createChatClient(async <T>(_method: string, path: string) => {
    if (path === "/v0/chats") return { items: [{ ...chat, lastMessage: { ...shared, share: hiddenCard } }] } as T;
    return new Promise<ChatPage>(resolve => { resolvePage = resolve; }) as Promise<T>;
  });
  const older = client.getChat(chat.id, "older");
  await client.listChats();
  resolvePage({ chat, items: [shared], nextCursor: null });
  const page = await older;
  assert.equal(page.items[0].share?.available, false);
  assert.equal(client.localHistory?.().get(chat.id)?.[0].share?.firstImage, null);
});

test("a structured comment link finds a nested reply without a parent ID", async () => {
  const base = { id: "root", replyCount: 2 } as CommunityComment;
  const requested: (string | undefined)[] = [];
  const found = await findSharedCommentRoot([base], "target", async (_root, cursor) => {
    requested.push(cursor);
    return cursor ? { items: [{ id: "target" } as CommunityComment], nextCursor: null }
      : { items: [], nextCursor: "next" };
  }, () => true);
  assert.equal(found, "root");
  assert.deepEqual(requested, [undefined, "next"]);
});
