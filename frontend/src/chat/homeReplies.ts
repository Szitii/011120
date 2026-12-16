import type { ChatMessage } from "../../../contracts/chat.ts";
import { displayChatContent, FAVORITE_STICKER_BODY } from "./chat-content.ts";
import { compareChatMessages } from "./unread.ts";

export function roomReplies(items: readonly ChatMessage[], companionId: string, since: ChatMessage, seen: ReadonlySet<string>) {
  if (!Number.isFinite(Date.parse(since.sentAt))) return [];
  const unique = new Map<string, ChatMessage>();
  for (const item of items) {
    if (item.companionId !== companionId || seen.has(item.id) || !Number.isFinite(Date.parse(item.sentAt))
      || compareChatMessages(item, since) >= 0) continue;
    if (unique.get(item.id)?.status !== "RECALLED") unique.set(item.id, item);
  }
  return [...unique.values()].filter(item => item.status === "SENT").sort(compareChatMessages).reverse()
    .map(item => {
      const content = displayChatContent(item.body, item.share);
      const text = content.forwarded || content.record || item.body === FAVORITE_STICKER_BODY
        ? "" : content.text.trim();
      return { id: item.id, action: item.action, text };
    });
}

// Start immediately. A burst must not replace a bubble before it can be read.
// Chat remains the complete history. Keep only a short preview queue in the room.
export function roomSpeech(show: (text: string | null) => void) {
  const pending: { id: string; text: string }[] = [];
  let current: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function next() {
    const entry = pending.shift();
    current = entry?.id;
    const text = entry?.text;
    show(text ?? null);
    timer = text ? setTimeout(next, Math.min(6500, 1800 + Array.from(text).length * 140)) : undefined;
  }
  return {
    push(id: string, text: string) {
      if (!text) return;
      if (pending.length === 3) pending.shift();
      pending.push({ id, text });
      if (timer === undefined) next();
    },
    remove(id: string) {
      const index = pending.findIndex(entry => entry.id === id);
      if (index >= 0) pending.splice(index, 1);
      if (current === id) {
        clearTimeout(timer);
        next();
      }
    },
    stop() {
      current = undefined;
      clearTimeout(timer);
      timer = undefined;
      pending.length = 0;
      show(null);
    },
  };
}
