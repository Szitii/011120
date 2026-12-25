import type { ChatMessage } from "../../../contracts/chat";

export const MAX_ROOM_SPEECH_CHARS = 30;

/** `items` are newest first, as the server and the phone keep them. They are drawn with the newest at the bottom. */
export function sliceImmersiveMessages(items: readonly ChatMessage[], expanded: boolean): ChatMessage[] {
  const visible = items.filter(item => !!item.body?.trim() || !!item.images?.length || !!item.share);
  return visible.slice(0, expanded ? 20 : 4).reverse();
}

/** A reply that did not come has no words, so its line would be missing: say it instead. */
export function immersiveReplyProblem(items: readonly ChatMessage[]): string | undefined {
  const latest = items[0];
  if (latest?.companionId == null) return undefined;
  return latest.status === "FAILED" ? "这条没回成，去完整聊天页看看原因。"
    : latest.status === "BLOCKED" ? "这条回复没有通过安全检查。" : undefined;
}

export function formatRoomSpeechBubble(text: string | null | undefined, maxChars = MAX_ROOM_SPEECH_CHARS): string | null {
  const normalized = text?.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  const chars = Array.from(normalized);
  if (chars.length <= maxChars) return normalized;
  return chars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd() + "…";
}
