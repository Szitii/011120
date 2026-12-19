import type { ChatMessage } from "../../../contracts/chat";

export const MAX_ROOM_SPEECH_CHARS = 30;

export function sliceImmersiveMessages(items: readonly ChatMessage[], expanded: boolean): ChatMessage[] {
  const visible = items.filter(item => !!item.body?.trim() || !!item.images?.length || !!item.share);
  return expanded ? visible.slice(-20) : visible.slice(-4);
}

export function formatRoomSpeechBubble(text: string | null | undefined, maxChars = MAX_ROOM_SPEECH_CHARS): string | null {
  const normalized = text?.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  const chars = Array.from(normalized);
  if (chars.length <= maxChars) return normalized;
  return chars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd() + "…";
}
