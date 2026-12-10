import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "../../contracts/chat.ts";
import { displayChatContent, encodeChatReply, FAVORITE_STICKER_BODY, HIDDEN_CHAT_TOOL_CONTENT, isFavoriteSticker, stripChatToolMarkup } from "../src/chat/chat-content.ts";
import { historyMatches } from "../src/chat/history-search.ts";
import { conversationSummary } from "../src/messages/conversation-summary.ts";
import { encodeCommunityShare } from "../src/community/share-message.ts";

const payload = '<|｜DSML｜|calls><｜DSML｜invoke name="fixture>a"><|DSML|parameter name="input">隐藏参数</|DSML|parameter></｜DSML｜invoke></|｜DSML｜|calls>';

test("DSML cleanup hides nested tool payloads while preserving normal text around blocks", () => {
  assert.equal(stripChatToolMarkup(`第一行${payload}\n第二行 <b>普通标签</b> 😺`), "第一行\n第二行 <b>普通标签</b> 😺");
  assert.equal(stripChatToolMarkup('1 > 0\n<invoke>普通文本</invoke>'), '1 > 0\n<invoke>普通文本</invoke>');
  assert.equal(stripChatToolMarkup(`在${payload}${payload}这里`), "在这里");
  assert.equal(stripChatToolMarkup('前面<|DSML|invoke name="fixture" />后面'), "前面后面");
  assert.equal(stripChatToolMarkup('前面</｜dsml｜parameter>后面'), "前面后面");
});

test("truncated DSML hides unfinished payload and renders one generic placeholder", () => {
  assert.equal(stripChatToolMarkup('正文<｜DSML｜invoke name="未结束'), "正文");
  assert.equal(displayChatContent(payload).toolOnly, true);
  const message: ChatMessage = {
    id: "synthetic-message", body: payload, status: "SENT", companionId: "synthetic-companion",
    sentAt: "2026-12-11T00:00:00Z", mentions: [], failure: null, retryable: false,
  };
  assert.equal(conversationSummary(message), HIDDEN_CHAT_TOOL_CONTENT);
  assert.equal(historyMatches(message, "隐藏参数", { type: "all" }), false);
  assert.equal(historyMatches({ ...message, body: `早餐${payload}` }, "早餐", { type: "all" }), true);
});

test("reply envelopes validate first and keep the quote target while hiding tool content", () => {
  const encoded = encodeChatReply(`回复${payload}`, { messageId: "synthetic_01", speaker: "小雨", excerpt: `引用${payload}` });
  assert.ok(encoded);
  const content = displayChatContent(encoded);
  assert.equal(content.text, "回复");
  assert.deepEqual(content.reply, { messageId: "synthetic_01", speaker: "小雨", excerpt: "引用" });
  const hiddenQuote = encodeChatReply("回复", { messageId: "synthetic_01", speaker: "小雨", excerpt: "<|DSML|parameter>隐藏参数" });
  assert.equal(displayChatContent(hiddenQuote).reply?.messageId, "synthetic_01");
  assert.equal(displayChatContent(hiddenQuote).reply?.excerpt, "消息");
  assert.deepEqual(displayChatContent(`> 引用${payload}\n回复`).reply, { speaker: "", excerpt: "引用" });
});

test("forwards retain their target and sticker markers retain their original rendering", () => {
  const shareBody = encodeCommunityShare({
    kind: "comment", postId: "synthetic-post", commentId: "synthetic-comment", author: "小雨", excerpt: `正文${payload}`,
  }, `留言${payload}`);
  const forward = displayChatContent(shareBody);
  assert.equal(forward.forwarded?.share.commentId, "synthetic-comment");
  assert.equal(forward.forwarded?.share.excerpt, "正文");
  assert.equal(forward.forwarded?.note, "留言");
  assert.doesNotMatch(forward.text, /DSML|隐藏参数/);
  const sticker = { body: FAVORITE_STICKER_BODY, images: [{ path: "chat/sticker.png", width: null, height: null, seen: null }] };
  assert.equal(displayChatContent(sticker.body).text, FAVORITE_STICKER_BODY);
  assert.equal(isFavoriteSticker(sticker), true);
});
