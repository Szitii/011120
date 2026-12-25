import type { Chat, ChatMessage, ChatRecallResult } from "../../../contracts/chat.ts";
import { decodeChatContent, displayChatContent, encodeChatReply, isFavoriteSticker, unavailableShareReply, type ChatReply } from "./chat-content.ts";
import { compareChatMessages } from "./unread.ts";

const RECALL_WINDOW_MS = 24 * 60 * 60 * 1000;
const RECALLED_QUOTE = "原消息已撤回";
type IsRecalled = (id: string) => boolean;
const unknownRecall: IsRecalled = () => false;

export function canRecallMessage(message: ChatMessage, now: number): boolean {
  // A phone whose clock is behind the server's sees a message from the future. The server decides in the end.
  return message.status === "SENT" && message.companionId === null && !message.action
    && now - Date.parse(message.sentAt) < RECALL_WINDOW_MS;
}

export function recallEditingText(message: ChatMessage): string | undefined {
  if (message.status !== "SENT" || message.companionId !== null || message.audio || message.images?.length
    || message.share || message.action || isFavoriteSticker(message)) return;
  const { text, forwarded } = displayChatContent(message.body);
  if (!forwarded && text.trim()) return text;
}

export function recalledReply(reply: ChatReply | undefined, isRecalled: IsRecalled): ChatReply | undefined {
  return reply?.messageId && isRecalled(reply.messageId)
    ? { ...reply, speaker: "", excerpt: RECALLED_QUOTE }
    : reply;
}

export function projectChatMessage(message: ChatMessage, isRecalled: IsRecalled, isShareUnavailable = unknownRecall): ChatMessage {
  if (message.status === "RECALLED" || isRecalled(message.id)) {
    return {
      ...message, status: "RECALLED", body: null, audio: null, images: [], share: null,
      mentions: [], action: null, reminder: null, toolRequest: null, activities: [], reach: null,
      failure: null, connectionFailure: null, retryable: false,
    };
  }
  if (message.share && (message.share.available === false || isShareUnavailable(message.id))) {
    return { ...message, body: null, share: { ...message.share, available: false, author: null, excerpt: null, firstImage: null } };
  }
  if (!message.body?.includes("\n")) return message;
  const { text, reply } = decodeChatContent(message.body);
  const safeReply = recalledReply(unavailableShareReply(reply, isShareUnavailable), isRecalled);
  if (safeReply && safeReply !== reply) {
    return { ...message, body: encodeChatReply(text, safeReply) ?? text };
  }
  return message;
}

export function mergeChatMessages(
  existing: readonly ChatMessage[], incoming: readonly ChatMessage[], known: IsRecalled = unknownRecall,
  hiddenShare: IsRecalled = unknownRecall,
): ChatMessage[] {
  const delta = new Map<string, ChatMessage>();
  const recalled = new Set<string>();
  const privateShares = new Set<string>();
  const stable: ChatMessage[] = [];
  const positions = new Map<string, number>();
  let ordered = true;
  for (const item of incoming) delta.set(item.id, item);
  for (const batch of [existing, incoming]) {
    for (const item of batch) {
      if (item.status === "RECALLED") recalled.add(item.id);
      if (item.share?.available === false) privateShares.add(item.id);
    }
  }
  for (const item of existing) {
    if (delta.has(item.id)) continue;
    const index = positions.get(item.id);
    if (index !== undefined) {
      stable[index] = item;
      ordered = false;
      continue;
    }
    positions.set(item.id, stable.length);
    if (stable.length && compareChatMessages(stable[stable.length - 1], item) > 0) ordered = false;
    stable.push(item);
  }
  if (!ordered) stable.sort(compareChatMessages);
  const changed = [...delta.values()].sort(compareChatMessages);
  const isRecalled = (id: string) => recalled.has(id) || known(id);
  const isHidden = (id: string) => privateShares.has(id) || hiddenShare(id);
  const result: ChatMessage[] = [];
  let i = 0;
  let j = 0;
  while (i < stable.length || j < changed.length) {
    const next = j === changed.length || (i < stable.length && compareChatMessages(stable[i], changed[j]) <= 0)
      ? stable[i++] : changed[j++];
    result.push(projectChatMessage(next, isRecalled, isHidden));
  }
  return result;
}

// A row that still says the same stays the same object, after recall and privacy projection, so that an answer of the
// server draws only the rows it changed. Older pages share references anyway: thousands of loaded rows compare quickly.
export function retainUnchangedTimeline(previous: ChatMessage[], next: ChatMessage[]): ChatMessage[] {
  const known = new Map(previous.map(row => [row.id, row]));
  const rows = next.map(row => {
    const prior = known.get(row.id);
    return prior && (prior === row || JSON.stringify(prior) === JSON.stringify(row)) ? prior : row;
  });
  return rows.length === previous.length && rows.every((row, index) => row === previous[index]) ? previous : rows;
}

export function projectChatHead(chat: Chat, isRecalled: IsRecalled): Chat {
  if (!chat.lastMessage) return chat;
  const head = projectChatMessage(chat.lastMessage, isRecalled);
  return head === chat.lastMessage ? chat : { ...chat, lastMessage: head };
}

export function applyChatRecall(chat: Chat, { message, typing, replying }: ChatRecallResult): Chat {
  return {
    ...projectChatHead(chat, id => id === message.id),
    typing, replying,
    recording: chat.recording?.filter(id => typing.includes(id)),
    activities: replying ? chat.activities : [],
  };
}

export function recallErrorMessage(status?: number, code?: string): string {
  if (status === 409 && code === "NOT_RECALLABLE") return "这条消息已超过撤回时限，或当前无法撤回。";
  if (status === 404) return "找不到这条可撤回的消息。";
  if (status === 401 || status === 403) return "当前没有撤回权限，请检查登录状态。";
  return "暂时无法撤回，请稍后重试。";
}
