import type { ChatMessage } from "../../../contracts/chat.ts";
import { displayChatContent, FAVORITE_STICKER_BODY } from "./chat-content.ts";

export function excerptText(message: ChatMessage) {
  if (message.status !== "SENT" || message.action || message.audio || message.images?.length ||
    message.share || !message.body || message.body === FAVORITE_STICKER_BODY) return;
  const content = displayChatContent(message.body);
  if (content.record) return `聊天记录 · ${content.record.lines.length} 条`;
  if (content.forwarded || content.toolOnly || content.text.includes("[011120")) return;
  return content.text.trim() || undefined;
}

// Only server rows may be selected. Preserve timeline order independent of tap order.
export function selectedMessages(messages: ChatMessage[], ids: string[]) {
  const selected = new Set(ids);
  return messages.filter(m => m.status === "SENT" && selected.has(m.id)).reverse();
}

export function screenshotContent(message: ChatMessage) {
  if (message.status !== "SENT" || message.action || message.share) return;
  if (message.audio) return { text: "" };
  if (message.images?.length) {
    const content = displayChatContent(message.body);
    if (content.forwarded || content.toolOnly) return;
    const text = content.text === FAVORITE_STICKER_BODY || content.text === "[图片]" ? "" : content.text;
    if (!text.includes("[011120")) return { text };
    return;
  }
  const text = excerptText(message);
  return text ? { text } : undefined;
}

export function screenshotAlbum(ownerId: string, direct: boolean, memberId?: string, ownedId?: string) {
  return ownerId && direct && memberId && ownedId === memberId ? { ownerId, companionId: memberId } : undefined;
}

export function excerptLines(messages: ChatMessage[], ids: string[], unavailable: (id: string) => boolean) {
  const byId = new Map(messages.map(m => [m.id, m]));
  return ids.flatMap(id => {
    const message = byId.get(id);
    if (!message || unavailable(id)) return [];
    const content = screenshotContent(message);
    if (!content) return [];
    const { text } = content;
    return [{ id, text }];
  });
}

// Only retain indices into the live, revalidated selection. Never snapshot recalled text.
export type CapturePage = { from: number; to: number; start?: number; end?: number };

export function splitCapturePage(page: CapturePage, body: string): CapturePage[] | undefined {
  const { from, to, start = 0, end = body.length } = page;
  if (to - from > 1) {
    const middle = Math.floor((from + to) / 2);
    return [{ from, to: middle }, { from: middle, to }];
  }
  const part = body.slice(start, end);
  const middle = Math.floor(part.length / 2);
  if (!middle) return;
  // Prefer a paragraph break; never divide a surrogate pair or a joined emoji.
  let cut = 0;
  let offset = 0;
  let previous = "";
  let regionalCount = 0;
  for (const point of part) {
    const regional = /\p{Regional_Indicator}/u.test(point);
    if (offset && !/[\u200d\r]/u.test(previous) && !/[\u200d\p{M}\p{Emoji_Modifier}]/u.test(point)
      && !(regional && regionalCount % 2)) {
      if (!cut || Math.abs(offset - middle) < Math.abs(cut - middle)) cut = offset;
      if (previous === "\n" && Math.abs(offset - middle) < middle / 3) { cut = offset; break; }
    }
    regionalCount = regional ? regionalCount + 1 : 0;
    previous = point;
    offset += point.length;
  }
  if (!cut) return;
  return [{ from, to, start, end: start + cut }, { from, to, start: start + cut, end }];
}
