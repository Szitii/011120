import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage, ChatSettings } from "../../contracts/chat.ts";
import { encodeCommunityShare } from "../src/community/share-message.ts";
import { highlightHistory, historyKeyword, historyMatches, historySummary } from "../src/chat/history-search.ts";
import { preferredTitle, settingsPatchConfirmed, settingsPayload } from "../src/chat/chat-settings-update.ts";
import { initialNavigationState, openHistoryResult, popRoute, pushRoute, selectTab, type Route } from "../src/state/navigation.ts";

const base: ChatMessage = {
  id: "first", body: "咖啡 ＣＡＦÉ", companionId: null, sentAt: "2026-12-08T08:00:00Z",
  mentions: [], status: "SENT", failure: null, retryable: false,
};

test("history matches normalized keywords together with inclusive start and exclusive end dates", () => {
  const start = Date.parse(base.sentAt);
  const filter = { type: "date", start, end: start + 86_400_000 } as const;
  const keyword = historyKeyword(" CAFÉ ");
  assert.equal(historyMatches(base, keyword, filter), true);
  assert.equal(historyMatches({ ...base, sentAt: new Date(filter.end).toISOString() }, keyword, filter), false);
  assert.equal(historyMatches({ ...base, status: "FAILED" }, keyword, filter), false);
  assert.equal(historyMatches({ ...base, action: "WAVE" }, keyword, filter), false);
  assert.equal(historyMatches(base, "无匹配", filter), false);
});

test("history isolates images and authentic forwards and searches readable content only", () => {
  const share = encodeCommunityShare({ kind: "comment", commentId: "note", postId: "post-123",
    author: "阿南", excerpt: "下雨了" }, "出门带伞");
  const forwarded = { ...base, body: share };
  const picture = { ...base, body: "[图片]", images: [{ path: "chat/photo.jpg", width: 64, height: 64, seen: null }] } satisfies ChatMessage;
  assert.equal(historyMatches(forwarded, "带伞", { type: "forwarded" }), true);
  assert.equal(historyMatches(forwarded, "post-123", { type: "forwarded" }), false);
  assert.equal(historyMatches({ ...forwarded, body: share + "篡改" }, "", { type: "forwarded" }), false);
  assert.equal(historyMatches(forwarded, "", { type: "media" }), false);
  assert.equal(historyMatches(picture, "图片", { type: "media" }), true);
  assert.equal(historySummary(picture), "图片");
});

test("highlighting retains original wide characters, decomposed accents, emoji, and short text", () => {
  const text = "☕ Ｃafe\u0301 和 CAFÉ";
  const parts = highlightHistory(text, historyKeyword("café"));
  assert.equal(parts.map(part => part.text).join(""), text);
  assert.deepEqual(parts.filter(part => part.matched).map(part => part.text), ["Ｃafe\u0301", "CAFÉ"]);
  assert.deepEqual(highlightHistory("早安", "晚安"), [{ text: "早安", matched: false }]);
});

test("selecting a search result returns directly to the same chat and keeps the originating tab", () => {
  const search = { type: "chat-history", chatId: "chat-a", companionId: "companion" } satisfies Route;
  let state = selectTab(initialNavigationState(), "home");
  state = pushRoute(state, { type: "chat", companionId: "companion", fromTab: "home", autoFocus: true });
  state = pushRoute(state, { type: "chat-settings", chatId: "chat-a" });
  state = pushRoute(state, search);
  const selection = { id: base.id, items: [base], nextCursor: "page-2" };
  const result = openHistoryResult(state, search, selection);
  assert.equal(result.rootTab, "home");
  // Its route stays the same but for the message to show: the page is kept, with the pictures chosen in it.
  assert.deepEqual(result.stack.at(-1), { type: "chat", companionId: "companion", fromTab: "home", autoFocus: false, historySelection: selection });
  assert.deepEqual(popRoute(result).stack, [{ type: "root", tab: "home" }]);
  assert.equal(openHistoryResult(popRoute(state), search, selection).stack.at(-1)?.type, "chat-settings");
});

test("an immediate setting carries the current revision without re-sending unrelated optional fields", () => {
  const current: ChatSettings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 7,
    voice: "saved-voice", preferredUserTitle: "旧昵称", autoMemory: "OFTEN" };
  assert.deepEqual(settingsPayload(current, { voice: null }), {
    groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 7, voice: null,
  });
  assert.equal(settingsPatchConfirmed({ voice: null }, current), false);
  assert.equal(settingsPatchConfirmed({ voice: null }, { ...current, voice: null, revision: 8 }), true);
  assert.equal(settingsPatchConfirmed({ replyRules: [{ pattern: "猫" }] },
    { ...current, replyRules: [{ pattern: "猫", flags: "g", replacement: "", enabled: true }] }), true);
  assert.equal(preferredTitle("  小\n南  "), "小南");
  assert.equal(preferredTitle("   "), null);
});
