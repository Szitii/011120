import type { ChatMessage } from "../../../contracts/chat.ts";
import { compareChatMessages } from "./unread.ts";

// Local deliveries participate in the timeline but never in server history.
// Unknown legacy timestamps are left blank rather than being fabricated.
export function pendingTimelineMessage(id: string, createdAt?: string): ChatMessage {
  return {
    id, companionId: null, sentAt: createdAt ?? "", body: null,
    mentions: [], status: "SENT", failure: null, retryable: false,
  };
}

export function mergePendingTimeline(
  confirmed: readonly ChatMessage[],
  pending: readonly ChatMessage[],
): ChatMessage[] {
  const seen = new Set(confirmed.map(item => item.id));
  const rows = [...confirmed];
  for (const item of pending) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    rows.push(item);
  }
  return rows.sort((a, b) => {
    const validA = Number.isFinite(Date.parse(a.sentAt));
    const validB = Number.isFinite(Date.parse(b.sentAt));
    if (validA !== validB) return validA ? -1 : 1;
    if (!validA) return 0;
    return compareChatMessages(a, b);
  });
}
