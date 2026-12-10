import type { ChatMessage } from "../../../contracts/chat.ts";
import { decodeChatContent, isFavoriteSticker } from "./chat-content.ts";
import { formatCommunityShare, parseCommunityShare } from "../community/share-message.ts";

export type HistoryFilter =
  | { type: "all" }
  | { type: "date"; start: number; end: number }
  | { type: "media" }
  | { type: "forwarded" };

export interface HistorySelection {
  id: string;
  target?: ChatMessage;
  items: ChatMessage[];
  nextCursor: string | null;
}

const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
export const historyKeyword = (value: string) => normalize(value.trim());

export function historySummary(message: ChatMessage): string {
  if (isFavoriteSticker(message)) return "收藏表情";
  const { text } = decodeChatContent(message.body);
  const forwarded = parseCommunityShare(text);
  if (forwarded) return formatCommunityShare(forwarded.share, forwarded.note).replace(/\s+/g, " ");
  if (text && !(message.images?.length && text === "[图片]")) return text.replace(/\s+/g, " ");
  if (message.images?.length) return "图片";
  if (message.audio) return "语音消息";
  return "消息";
}

export function historyMatches(message: ChatMessage, keyword: string, filter: HistoryFilter): boolean {
  if (message.status !== "SENT" || message.action) return false;
  if (filter.type === "date") {
    const time = Date.parse(message.sentAt);
    if (!(time >= filter.start && time < filter.end)) return false;
  }
  if (filter.type === "media" && !message.images?.length) return false;
  if (filter.type === "forwarded" && !parseCommunityShare(message.body)) return false;
  return !keyword || normalize(historySummary(message)).includes(keyword);
}

type HighlightPart = { text: string; matched: boolean };

export function highlightHistory(text: string, keyword: string): HighlightPart[] {
  if (!keyword) return [{ text, matched: false }];
  const spans: { start: number; end: number }[] = [];
  let searchable = "";
  // Preserve original text offsets for decomposed accents, wide characters and ligatures.
  for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const piece = normalize(match[0]);
    const span = { start: match.index, end: match.index + match[0].length };
    searchable += piece;
    for (let offset = 0; offset < piece.length; offset++) spans.push(span);
  }
  const ranges: { start: number; end: number }[] = [];
  for (let index = searchable.indexOf(keyword); index >= 0; index = searchable.indexOf(keyword, index + keyword.length)) {
    const range = { start: spans[index].start, end: spans[index + keyword.length - 1].end };
    const previous = ranges.at(-1);
    if (previous && previous.end >= range.start) previous.end = Math.max(previous.end, range.end);
    else ranges.push(range);
  }
  const result: HighlightPart[] = [];
  let offset = 0;
  for (const { start, end } of ranges) {
    if (offset < start) result.push({ text: text.slice(offset, start), matched: false });
    result.push({ text: text.slice(start, end), matched: true });
    offset = end;
  }
  if (offset < text.length) result.push({ text: text.slice(offset), matched: false });
  return result;
}
