import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeChatContent, encodeChatReply, FAVORITE_STICKER_BODY, isFavoriteSticker, MAX_CHAT_BODY } from "../src/chat/chat-content.ts";
import { DATE_LINGER_MS, floatingDateDuringScroll, keyboardOverlap, shouldAnchorAfterKeyboard } from "../src/chat/chat-viewport.ts";

const reply = { messageId: "message_123", speaker: "小南", excerpt: "你好 👋" };
test("reply metadata round-trips while the draft body remains clean", () => {
  const encoded = encodeChatReply("这就是回复\n第二行", reply);
  assert.ok(encoded);
  assert.deepEqual(decodeChatContent(encoded), { text: "这就是回复\n第二行", reply });
  const pictureReply = encodeChatReply("", reply);
  assert.deepEqual(decodeChatContent(pictureReply), { text: "", reply });
  assert.equal(encodeChatReply("你好", { ...reply, messageId: "" }), undefined);
});

test("reply encoding preserves full reply text and never exceeds the API character limit", () => {
  const text = "好".repeat(1900);
  const encoded = encodeChatReply(text, { ...reply, excerpt: '😺"\\'.repeat(160) });
  assert.ok(encoded);
  assert.ok(Array.from(encoded).length <= MAX_CHAT_BODY);
  assert.equal(decodeChatContent(encoded).text, text);
  assert.equal(encodeChatReply("好".repeat(MAX_CHAT_BODY), reply), undefined);
});

test("historical quote prefixes display as an excerpt and malformed metadata stays text", () => {
  assert.deepEqual(decodeChatContent("> 旧消息\n> 第二行\n我懂了"), {
    text: "我懂了", reply: { speaker: "", excerpt: "旧消息 第二行" },
  });
  const malformed = "等等\n\n[011120 引用 v1] [wrong]";
  assert.deepEqual(decodeChatContent(malformed), { text: malformed });
  assert.deepEqual(decodeChatContent("1 > 0"), { text: "1 > 0" });
  const image = { path: "chat/example.png", width: null, height: null, seen: null };
  assert.equal(isFavoriteSticker({ body: FAVORITE_STICKER_BODY, images: [image] }), true);
  assert.equal(isFavoriteSticker({ body: "[图片]", images: [image] }), false);
  assert.equal(isFavoriteSticker({ body: FAVORITE_STICKER_BODY, images: [] }), false);
});

test("floating date only follows actual offset changes in older history and expires after 1.2 seconds", () => {
  const date = new Date(2026, 11, 10, 13, 0).toISOString();
  assert.deepEqual(floatingDateDuringScroll(64, 70, date, 500), { label: "2026年12月10日", expiresAt: 500 + DATE_LINGER_MS });
  assert.equal(floatingDateDuringScroll(70, 70, date, 500), undefined);
  assert.equal(floatingDateDuringScroll(40, 45, date, 500), undefined);
  assert.equal(floatingDateDuringScroll(NaN, 60, date, 500), undefined);
  assert.equal(floatingDateDuringScroll(60, 70, "bad timestamp", 500), undefined);
});

test("keyboard calibration uses absolute screen geometry and leaves deep-reading or jump positions alone", () => {
  assert.equal(keyboardOverlap(820, 520), 300);
  assert.equal(keyboardOverlap(820, 820), 0);
  assert.equal(keyboardOverlap(820, undefined), 0);
  assert.equal(keyboardOverlap(820, 520), 300);
  assert.equal(shouldAnchorAfterKeyboard(-120, false), true);
  assert.equal(shouldAnchorAfterKeyboard(121, false), false);
  assert.equal(shouldAnchorAfterKeyboard(25, true), false);
  assert.equal(shouldAnchorAfterKeyboard(NaN, false), false);
});
