import type { Chat, ChatMessage } from "../../../contracts/chat.ts";
import { highlightHistory, historyKeyword, historyMatches, historySummary } from "../chat/history-search.ts";
import { mergeChatMessages } from "../chat/chat-recall.ts";
import { compareChatMessages } from "../chat/unread.ts";

export function searchConversations(
  chats: readonly Chat[],
  history: ReadonlyMap<string, readonly ChatMessage[]>,
  query: string,
  isRecalled?: (messageId: string) => boolean,
  hiddenShare?: (messageId: string) => boolean,
) {
  const keyword = historyKeyword(query);
  const conversations: { chat: Chat; title: string; matchedMember?: string }[] = [];
  const records: { chat: Chat; message: ChatMessage; summary: string }[] = [];
  if (!keyword) return { keyword, conversations, records };
  // Ordinary Latin and Chinese labels need no per-character highlight offsets.
  const matches = (value: string) => /^[\x00-\x7f\u3400-\u9fff]*$/.test(value)
    ? value.toLowerCase().includes(keyword)
    : highlightHistory(value, keyword).some(part => part.matched);
  for (const chat of chats) {
    const title = chat.title || chat.members.map(member => member.displayName).join("、") || "会话";
    if (matches(title)) conversations.push({ chat, title });
    else {
      const matchedMember = chat.members.find(member => matches(member.displayName))?.displayName;
      if (matchedMember) conversations.push({ chat, title, matchedMember });
    }

    const candidates = mergeChatMessages(history.get(chat.id) ?? [], chat.lastMessage ? [chat.lastMessage] : [],
      isRecalled, hiddenShare);
    for (const message of candidates) {
      if (historyMatches(message, keyword, { type: "all" })) records.push({ chat, message, summary: historySummary(message) });
    }
  }
  records.sort((a, b) => compareChatMessages(a.message, b.message));
  return { keyword, conversations, records };
}

export function searchSnippet(text: string, keyword: string) {
  const parts = highlightHistory(text, keyword);
  const firstMatch = parts.findIndex(part => part.matched);
  const before = parts.slice(0, firstMatch).map(part => part.text).join("");
  const leadingContext = 20;
  if (firstMatch < 0 || before.length <= leadingContext) return parts;
  return [{ text: `…${Array.from(before).slice(-leadingContext).join("")}`, matched: false }, ...parts.slice(firstMatch)];
}
