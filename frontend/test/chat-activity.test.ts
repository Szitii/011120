import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatActivity, ChatActivityKind } from "../../contracts/chat.ts";
import { chatActivityFeedback, stripActivityDecoration } from "../src/chat/chat-activity.ts";
import { EMOJI_GROUPS, readRecentEmoji } from "../src/chat/emoji.ts";

const log = (kind: ChatActivityKind, label: string): ChatActivity => ({ kind, label, summary: "摘要" });

test("internal activities and misplaced legacy tool labels stay hidden", () => {
  assert.equal(chatActivityFeedback([
    log("PICTURE", "看了看照片"),
    log("PICTURE", "查看了 12 张照片的内容"),
    log("SKILL", "调用了工具"),
    log("SEARCH", "搜索了网页"),
    log("KNOWLEDGE", "读取了世界书"),
    log("COMMUNITY", "查看了动态"),
    log("MEMORY", "检索了记忆"),
    log("MEMORY", "看了看照片并记下了两件事"),
    log("MEMORY", "AI 正在思考"),
  ]), undefined);
  assert.equal(chatActivityFeedback([{ ...log("MEMORY", "记下了一件事"), kind: "constructor" as ChatActivityKind }]), undefined);
  assert.equal(chatActivityFeedback(), undefined);
});

test("a confirmed memory write becomes one muted user-facing line", () => {
  assert.equal(chatActivityFeedback([
    log("MEMORY", "\u2728 已记住你的偏好"),
    log("MEMORY", "\u2726 记下了一件事"),
  ]), "记下了一件事");
});

test("four-point decoration disappears from status text and the emoji picker and recents", () => {
  assert.equal(stripActivityDecoration(" \u2726\uFE0F 已记下 \u2728 这件事 \u2727 "), "已记下 这件事");
  assert.equal(stripActivityDecoration("星标 ⭐，已完成。"), "星标 ⭐，已完成。");
  assert.equal(EMOJI_GROUPS.some(group => (group.items as readonly string[]).includes("\u2728")), false);
  assert.deepEqual(readRecentEmoji(JSON.stringify(["\u2728", "❤️"])), ["❤️"]);
});
