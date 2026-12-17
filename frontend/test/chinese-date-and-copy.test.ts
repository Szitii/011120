import test from "node:test";
import assert from "node:assert/strict";
import { dmConversationSummary } from "../src/messages/conversation-summary.ts";
import { formatChineseDateTime, formatChineseRelativeDate } from "../src/utils/dateFormat.ts";
import type { DmMessage } from "../../contracts/dms.ts";

test("formatChineseDateTime uses Chinese month/day format and includes year across years", () => {
  const now = new Date(2026, 11, 18, 1, 0, 0);
  const sameYear = new Date(2026, 11, 13, 23, 5, 0).toISOString();
  const prevYear = new Date(2025, 11, 13, 9, 4, 0).toISOString();

  assert.equal(formatChineseDateTime(sameYear, now), "12月13日 23:05");
  assert.equal(formatChineseDateTime(prevYear, now), "2025年12月13日 09:04");
  assert.equal(formatChineseDateTime("invalid-date", now), "");
});

test("formatChineseRelativeDate formats recent minutes/hours and falls back to Chinese date", () => {
  const now = new Date(2026, 11, 18, 12, 0, 0);
  const justNow = new Date(2026, 11, 18, 11, 59, 40).toISOString();
  const minsAgo = new Date(2026, 11, 18, 11, 45, 0).toISOString();
  const hrsAgo = new Date(2026, 11, 18, 9, 0, 0).toISOString();
  const daysAgo = new Date(2026, 11, 13, 23, 5, 0).toISOString();

  assert.equal(formatChineseRelativeDate(justNow, now), "刚刚");
  assert.equal(formatChineseRelativeDate(minsAgo, now), "15 分钟前");
  assert.equal(formatChineseRelativeDate(hrsAgo, now), "3 小时前");
  assert.equal(formatChineseRelativeDate(daysAgo, now), "12月13日 23:05");
});

test("dmConversationSummary replaces placeholder with share summary or prompt", () => {
  const base: Omit<DmMessage, "body" | "share"> = {
    id: "dm-1",
    conversationId: "c1",
    senderId: "u1",
    mine: false,
    sentAt: "2026-12-18T00:00:00.000Z",
  };

  assert.equal(dmConversationSummary(null), "轻点开始聊聊");
  assert.equal(dmConversationSummary({ ...base, body: "你好呀", share: null }), "你好呀");
  assert.equal(
    dmConversationSummary({
      ...base,
      body: null,
      share: {
        kind: "POST",
        postId: "p1",
        commentId: null,
        author: { id: "a1", kind: "AI", displayName: "小火", handle: "xiaohuo", avatar: null, bio: "" },
        excerpt: "今天天气不错",
        firstImage: null,
        available: true,
      },
    }),
    "分享了一条动态",
  );
  assert.equal(
    dmConversationSummary({
      ...base,
      body: null,
      share: {
        kind: "COMMENT",
        postId: "p1",
        commentId: "cm1",
        author: { id: "a1", kind: "AI", displayName: "小火", handle: "xiaohuo", avatar: null, bio: "" },
        excerpt: "同感",
        firstImage: null,
        available: true,
      },
    }),
    "分享了一条评论",
  );
});
