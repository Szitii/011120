import assert from "node:assert/strict";
import test from "node:test";
import type { Chat, ChatMessage } from "../../contracts/chat.ts";
import { highlightHistory } from "../src/chat/history-search.ts";
import { favoriteDeliveryIndicator } from "../src/chat/favorite-delivery.ts";
import { searchConversations, searchSnippet } from "../src/messages/global-search.ts";
import { groupNotices, noticeSummary, relativeMessageTime } from "../src/messages/message-refinements.ts";

const message = (id: string, body: string, sentAt: string): ChatMessage => ({
  id, body, sentAt, companionId: null, mentions: [], status: "SENT", failure: null, retryable: false,
});
const chat = (id: string, title: string, displayName: string, lastMessage: ChatMessage | null): Chat => ({
  id, title, direct: false, members: [{ companionId: id, displayName }], lastMessage,
  typing: [], replying: false, activeAt: "2026-12-11T06:00:00Z",
});

test("global search finds conversation titles, members, latest messages and cached history", () => {
  const latest = message("latest", "收到：ＭＡＵＶＥ", "2026-12-11T05:00:00Z");
  const old = message("old", "先聊聊 Mauve 再出门", "2026-12-10T11:00:00Z");
  const result = searchConversations([
    chat("by-title", "Mauve 小组", "阿来", null),
    chat("by-member", "周末计划", "Ｍａｕｖｅ猫", null),
    chat("by-last", "花园", "阿宁", latest),
    chat("by-history", "远山", "阿白", null),
  ], new Map([
    ["by-last", [latest]],
    ["by-history", [old, { ...old, id: "blocked", status: "BLOCKED" }]],
    ["removed", [old]],
  ]), "  mauve ");
  assert.deepEqual(result.conversations.map(hit => hit.chat.id), ["by-title", "by-member"]);
  assert.equal(result.conversations[1].matchedMember, "Ｍａｕｖｅ猫");
  assert.deepEqual(result.records.map(hit => hit.message.id), ["latest", "old"]);
  assert.deepEqual(result.records.map(hit => searchSnippet(hit.summary, result.keyword).filter(part => part.matched).map(part => part.text)), [
    ["ＭＡＵＶＥ"], ["Mauve"],
  ]);
  assert.deepEqual(highlightHistory(result.conversations[0].title, result.keyword), [
    { text: "Mauve", matched: true }, { text: " 小组", matched: false },
  ]);
  assert.equal(highlightHistory(result.conversations[1].matchedMember!, result.keyword)[0].text, "Ｍａｕｖｅ");
});

test("search snippets keep late and repeated matches visible and blank searches are empty", () => {
  const text = `${"之前的聊天".repeat(10)}今天 今天`;
  const parts = searchSnippet(text, "今天");
  assert.ok(parts[0].text.startsWith("…"));
  assert.deepEqual(parts.filter(part => part.matched).map(part => part.text), ["今天", "今天"]);
  assert.deepEqual(searchConversations([chat("a", "其他", "阿宁", null)], new Map(), " "), {
    keyword: "", conversations: [], records: [],
  });
});

test("review notifications group only contiguous unread rows from the same sender", () => {
  const rows = [
    { id: "a1", reviewSender: "a" }, { id: "a2", reviewSender: "a" },
    { id: "b1", reviewSender: "b" }, { id: "b2", reviewSender: "b" },
    { id: "a3", reviewSender: "a", readAt: "2026-12-11" }, { id: "a4", reviewSender: "a" },
    { id: "other" }, { id: "a5", reviewSender: "a" }, { id: "a6", reviewSender: "a" },
  ];
  assert.deepEqual(groupNotices(rows).map(group => group.map(row => row.id)), [
    ["a1", "a2"], ["b1", "b2"], ["a3"], ["a4"], ["other"], ["a5", "a6"],
  ]);
  assert.deepEqual(groupNotices([]), []);
  assert.equal(noticeSummary({ summary: " 第一行\n第二行 " }), "第一行 第二行");
  assert.equal(noticeSummary({ summary: " ", body: "正文" }), "正文");
  assert.equal(noticeSummary({ title: "审核草稿" }), undefined);
});

test("all likes of a post are one row at its latest like, read or not, and part nothing else", () => {
  const rows = [
    { id: "p1", likedPost: "p" }, { id: "a1", reviewSender: "a" }, { id: "p2", likedPost: "p", readAt: "2026-12-11" },
    { id: "a2", reviewSender: "a" }, { id: "q1", likedPost: "q" }, { id: "comment" }, { id: "p3", likedPost: "p" },
  ];
  assert.deepEqual(groupNotices(rows).map(group => group.map(row => row.id)), [["p1", "p2", "p3"], ["a1", "a2"], ["q1"], ["comment"]]);
});

test("relative time uses local calendar boundaries and drops seconds", () => {
  const now = new Date(2026, 0, 1, 0, 10);
  assert.equal(relativeMessageTime(new Date(2026, 0, 1, 0, 9, 59).toISOString(), now), "今天 00:09");
  assert.equal(relativeMessageTime(new Date(2025, 11, 31, 23, 55).toISOString(), now), "昨天 23:55");
  assert.equal(relativeMessageTime(new Date(2025, 11, 30, 2, 5).toISOString(), now), "2025年12月30日 02:05");
  assert.equal(relativeMessageTime(new Date(2026, 5, 10, 12, 11).toISOString(), new Date(2026, 5, 12)), "6月10日 12:11");
  assert.equal(relativeMessageTime("invalid", now), "");
});

test("favorite delivery maps sending, failed, retrying and confirmed to mutually exclusive controls", () => {
  assert.deepEqual(favoriteDeliveryIndicator("sending"), { loader: true, fadedImage: true, retry: false });
  assert.deepEqual(favoriteDeliveryIndicator("failed"), { loader: false, fadedImage: false, retry: true });
  assert.deepEqual(favoriteDeliveryIndicator("sent"), { loader: true, fadedImage: false, retry: false });
  assert.deepEqual(favoriteDeliveryIndicator(), { loader: false, fadedImage: false, retry: false });
});

test("notification previews hide tool data and role markers", () => {
  assert.equal(noticeSummary({ body: "【用户】(语音) 你好＜│DSML│calls＞内部参数＜/│DSML│calls＞" }), "你好");
  assert.equal(noticeSummary({ summary: "<tool_calls>内部参数</tool_calls>" }), "外部 Agent 输出了异常格式，请检查连接器设置");
});

test("会话名称快速匹配与高亮在中文、英文、全角和组合字符下保持一致", () => {
  for (const [title, query] of [["小家ABC", "abc"], ["ＭＡＵＶＥ", "mauve"], ["Cafe\u0301", "é"], ["日记", "相册"]]) {
    const result = searchConversations([chat("id", title, "无", null)], new Map(), query);
    assert.equal(!!result.conversations.length, highlightHistory(title, result.keyword).some(part => part.matched));
  }
});
