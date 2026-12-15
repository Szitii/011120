import type { ChatMessage } from "../../../contracts/chat.ts";
import { displayChatContent } from "./chat-content.ts";

export const PREVIEW_LINES = 10;
const PREVIEW_CHARACTERS = 350;

// Count code points just like the send limit. Never cut the stored message.
export function longMessageLength(text: string): number | undefined {
  if (text.length <= PREVIEW_CHARACTERS && !/[\r\n]/.test(text)) return;
  const length = Array.from(text).length;
  if (length > PREVIEW_CHARACTERS || text.split(/\r\n?|\n/, PREVIEW_LINES + 1).length > PREVIEW_LINES) return length;
}

// Resolve again on every message update so a recall also closes an open reader.
export function readableMessage(message: ChatMessage | undefined) {
  if (!message || message.status !== "SENT" || message.action || message.audio || message.share) return;
  const content = displayChatContent(message.body);
  if (content.record || content.forwarded || content.toolOnly) return;
  const length = longMessageLength(content.text);
  if (length) return { text: content.text, length };
}
