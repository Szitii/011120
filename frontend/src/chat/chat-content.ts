import type { ChatMessage } from "../../../contracts/chat.ts";
import { formatCommunityShare, parseCommunityShare } from "../community/share-message.ts";

export const MAX_CHAT_BODY = 2000;
export const HIDDEN_CHAT_TOOL_CONTENT = "工具调用内容已隐藏";
export const FAVORITE_STICKER_BODY = "[011120 收藏表情 v1]";
const REPLY_MARKER = "\n\n[011120 引用 v1] ";
const MESSAGE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export interface ChatReply {
  messageId?: string;
  speaker: string;
  excerpt: string;
}

export interface ChatContent {
  text: string;
  reply?: ChatReply;
}

const compact = (value: string) => value.replace(/\s+/g, " ").trim();

export function encodeChatReply(text: string, reply: ChatReply): string | undefined {
  const body = text.trim();
  if (!reply.messageId || !MESSAGE_ID.test(reply.messageId)) return;
  const speaker = Array.from(compact(reply.speaker) || "用户").slice(0, 40).join("");
  const excerpt = Array.from(compact(reply.excerpt) || "消息").slice(0, 160);
  const prefix = body + REPLY_MARKER;
  let low = 1;
  let high = excerpt.length;
  let result: string | undefined;
  while (low <= high) {
    const length = Math.floor((low + high) / 2);
    const encoded = prefix + JSON.stringify([reply.messageId, speaker, excerpt.slice(0, length).join("").trimEnd()]);
    if (Array.from(encoded).length <= MAX_CHAT_BODY) {
      result = encoded;
      low = length + 1;
    } else high = length - 1;
  }
  return result;
}

export function decodeChatContent(body?: string | null): ChatContent {
  const original = body ?? "";
  const marker = original.lastIndexOf(REPLY_MARKER);
  if (marker >= 0) {
    try {
      const text = original.slice(0, marker);
      const metadata: unknown = JSON.parse(original.slice(marker + REPLY_MARKER.length));
      if (Array.isArray(metadata) && metadata.length === 3 && metadata.every(value => typeof value === "string")) {
        const [messageId, speaker, excerpt] = metadata as [string, string, string];
        const reply = { messageId, speaker, excerpt };
        if (encodeChatReply(text, reply) === original) return { text, reply };
      }
    } catch { /* Preserve ordinary text if it happens to contain the marker. */ }
  }
  const lines = original.split(/\r?\n/);
  const firstBody = lines.findIndex(line => !line.startsWith("> "));
  if (lines[0]?.startsWith("> ")) {
    const quoted = firstBody < 0 ? lines : lines.slice(0, firstBody);
    const excerpt = compact(quoted.map(line => line.slice(2)).join(" "));
    if (excerpt) return { text: firstBody < 0 ? "" : lines.slice(firstBody).join("\n"), reply: { speaker: "", excerpt } };
  }
  return { text: original };
}

// Require separators around DSML. Model output can interleave spaces and substitute 耳 for a bar.
// Quoted attribute values can contain > without ending the tag.
export function stripChatToolMarkup(text: string): string {
  const tags = /<\s*([/／]?)\s*[|｜耳][|｜耳\s]*DSML\s*[|｜耳][|｜耳\s]*([\w:-]*)(?:(?:"[^"]*"|'[^']*'|[^<>"'])*>)?/gi;
  const open: string[] = [];
  let offset = 0;
  let cleaned = "";
  for (const match of text.matchAll(tags)) {
    const [tag, closing, name] = match;
    if (open.length === 0) cleaned += text.slice(offset, match.index);
    offset = match.index + tag.length;
    const kind = name.toLowerCase();
    if (closing) {
      const parent = open.lastIndexOf(kind);
      if (parent >= 0) open.length = parent;
    } else if (!/[\/／]\s*>$/.test(tag)) {
      open.push(kind);
    }
  }
  if (offset === 0) return text;
  // If a call is truncated, its unfinished payload stays hidden.
  return (cleaned + (open.length ? "" : text.slice(offset))).trim();
}

export function displayChatContent(body?: string | null) {
  const { text: raw, reply } = decodeChatContent(body);
  const encoded = parseCommunityShare(raw);
  // Validate the original envelope before cleaning its display fields.
  const forwarded = encoded ? {
    share: { ...encoded.share, author: stripChatToolMarkup(encoded.share.author) || "用户", excerpt: stripChatToolMarkup(encoded.share.excerpt) },
    note: stripChatToolMarkup(encoded.note),
  } : undefined;
  const text = forwarded ? formatCommunityShare(forwarded.share, forwarded.note) : stripChatToolMarkup(raw);
  const excerpt = reply && stripChatToolMarkup(reply.excerpt);
  return {
    text, forwarded, toolOnly: !text && raw !== text,
    reply: reply && (excerpt || reply.messageId) ? {
      ...reply, speaker: stripChatToolMarkup(reply.speaker), excerpt: excerpt || "消息",
    } : undefined,
  };
}

export function isFavoriteSticker(message: Pick<ChatMessage, "body" | "images">) {
  return message.body === FAVORITE_STICKER_BODY && message.images?.length === 1;
}
