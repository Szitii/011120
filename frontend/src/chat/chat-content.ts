import type { ChatMessage, ChatShare } from "../../../contracts/chat.ts";
import { decodeStructuredShare, formatCommunityShare, parseCommunityShare, SHARE_UNAVAILABLE, type ShareDisplay } from "../community/share-message.ts";

export const MAX_CHAT_BODY = 2000;
export const HIDDEN_CHAT_TOOL_CONTENT = "外部 Agent 输出了异常格式，请检查连接器设置";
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
  // The server trims the two leading newlines of a photo-only reply.
  const candidate = original.startsWith(REPLY_MARKER.trimStart()) ? "\n\n" + original : original;
  const marker = candidate.lastIndexOf(REPLY_MARKER);
  if (marker >= 0) {
    try {
      const text = candidate.slice(0, marker);
      const metadata: unknown = JSON.parse(candidate.slice(marker + REPLY_MARKER.length));
      if (Array.isArray(metadata) && metadata.length === 3 && metadata.every(value => typeof value === "string")) {
        const [messageId, speaker, excerpt] = metadata as [string, string, string];
        const reply = { messageId, speaker, excerpt };
        if (encodeChatReply(text, reply) === candidate) return { text, reply };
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

// Bare tags use explicit tool envelopes so ordinary prose like <parameter> survives.
const TOOL_TAG = /[<＜]\s*([/／]?)\s*(?:[|｜耳│┃¦∣][|｜耳│┃¦∣\s]*DSML\s*[|｜耳│┃¦∣][|｜耳│┃¦∣\s]*([\w:-]*)|(tool_calls?|function_calls?|tool_(?:use|response|result)|function_result|antml:function_calls|minimax:tool_call)(?![\w:-]))(?:(?:"[^"]*"|'[^']*'|[^<＜>＞"'])*[>＞])?/gi;
const VOICE_ROLE_PREFIX = /^[^\S\r\n]*【\s*(?:主人|用户)\s*】[^\S\r\n]*[（(]\s*语音\s*[）)][^\S\r\n]*[:：]?[^\S\r\n]*/gm;

export function stripChatToolMarkup(text: string): string {
  const open: string[] = [];
  let offset = 0;
  let cleaned = "";
  for (const match of text.matchAll(TOOL_TAG)) {
    const [tag, closing, dsmlName, bareName] = match;
    if (open.length === 0) cleaned += text.slice(offset, match.index);
    offset = match.index + tag.length;
    const kind = (dsmlName ?? bareName).toLowerCase();
    if (closing) {
      const parent = open.lastIndexOf(kind);
      if (parent >= 0) open.length = parent;
    } else if (!/[\/／]\s*[>＞]$/.test(tag)) {
      open.push(kind);
    }
  }
  if (offset === 0) {
    const visible = text.replace(VOICE_ROLE_PREFIX, "");
    return visible === text ? text : visible.trim();
  }
  // If a call is truncated, its unfinished payload stays hidden.
  return (cleaned + (open.length ? "" : text.slice(offset))).replace(VOICE_ROLE_PREFIX, "").trim();
}

export function unavailableShareReply(reply: ChatReply | undefined, isUnavailable: (id: string) => boolean): ChatReply | undefined {
  return reply?.messageId && isUnavailable(reply.messageId)
    ? { ...reply, speaker: "", excerpt: SHARE_UNAVAILABLE } : reply;
}

export const RECORD_PREFIX = "[011120 聊天记录 v1] ";
export type RecordLine = [speaker: string, text: string];

export function decodeRecord(body?: string | null) {
  if (!body?.startsWith(RECORD_PREFIX) || Array.from(body).length > MAX_CHAT_BODY) return;
  try {
    const rows: unknown = JSON.parse(body.slice(RECORD_PREFIX.length));
    if (!Array.isArray(rows) || !rows.length) return;
    const lines: RecordLine[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" || typeof row[1] !== "string"
        || !row[0].trim() || Array.from(row[0]).length > 40 || /[\r\n]/.test(row[0])
        || !row[1].trim() || row[1].includes("[011120") || row.some(value => stripChatToolMarkup(value) !== value)) return;
      lines.push([row[0], row[1]]);
    }
    const names = [...new Set(lines.map(([speaker]) => speaker))];
    const title = names.slice(0, 2).join(" 与 ") + (names.length > 2 ? "等" : "") + "的聊天记录";
    return { title, lines };
  } catch { return; }
}

export function displayChatContent(body?: string | null, card?: ChatShare | null) {
  const { text: raw, reply } = decodeChatContent(body);
  const legacy = parseCommunityShare(raw);
  // Structured visibility takes precedence over any stale text envelope.
  const decoded: ShareDisplay | undefined = card ? decodeStructuredShare(card, legacy?.note ?? raw)
    : legacy && { available: true, ...legacy };
  const forwarded: ShareDisplay | undefined = decoded?.available ? {
    available: true,
    share: { ...decoded.share, author: stripChatToolMarkup(decoded.share.author) || "用户", excerpt: stripChatToolMarkup(decoded.share.excerpt) },
    note: stripChatToolMarkup(decoded.note),
  } : decoded;
  const record = !forwarded ? decodeRecord(raw) : undefined;
  const text = record ? record.title : !forwarded ? stripChatToolMarkup(raw) : forwarded.available
    ? formatCommunityShare(forwarded.share, forwarded.note) : SHARE_UNAVAILABLE;
  const excerpt = reply && stripChatToolMarkup(reply.excerpt);
  return {
    text, forwarded, ...(record ? { record } : {}), toolOnly: !text && raw !== text,
    reply: reply && (excerpt || reply.messageId) ? {
      ...reply, speaker: stripChatToolMarkup(reply.speaker), excerpt: excerpt || "消息",
    } : undefined,
  };
}

export function isFavoriteSticker(message: Pick<ChatMessage, "body" | "images">) {
  return message.body === FAVORITE_STICKER_BODY && message.images?.length === 1;
}
