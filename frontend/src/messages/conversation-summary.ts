import type { Chat, ChatMessage } from "../../../contracts/chat.ts";
import type { DmMessage } from "../../../contracts/dms.ts";
import { decodeRecord, displayChatContent, HIDDEN_CHAT_TOOL_CONTENT, isFavoriteSticker, stripChatToolMarkup } from "../chat/chat-content.ts";
import { formatChatAction } from "../chat/actions.ts";
import { compareChatMessages } from "../chat/unread.ts";

export function conversationSummary(message: ChatMessage | null): string {
  if (!message) return "轻点开始聊聊";
  if (message.status === "RECALLED") return "撤回了一条消息";
  if (message.action) return formatChatAction(message.action, message.companionId);
  if (message.status !== "SENT") return message.companionId ? "对方暂时未能回复" : "消息未送达";
  if (isFavoriteSticker(message)) return "收藏表情";
  const { text, toolOnly, forwarded: shared } = displayChatContent(message.body, message.share);
  if (shared?.available === false) return text;
  if (shared) {
    const { share, note } = shared;
    const label = share.kind === "comment" ? "评论" : "动态";
    const detail = note || share.excerpt;
    return `转发了 ${share.author} 的${label}${detail ? ` · ${detail}` : ""}`;
  }
  if (message.audio) return "语音消息";
  if (message.images?.length && (!text || text === "[图片]")) return "图片";
  if (toolOnly) return HIDDEN_CHAT_TOOL_CONTENT;
  return text.replace(/\s+/g, " ").trim() || "轻点开始聊聊";
}

export function dmConversationSummary(message: DmMessage | null | undefined): string {
  if (!message) return "轻点开始聊聊";
  if (message.body) {
    const preview = decodeRecord(message.body)?.title ?? stripChatToolMarkup(message.body).replace(/\s+/g, " ").trim();
    if (preview) return preview;
  }
  if (message.share) {
    return message.share.kind === "COMMENT" ? "分享了一条评论" : "分享了一条动态";
  }
  return "轻点开始聊聊";
}

export function unreadLabel(label: string, count: number) {
  return count > 0 ? `${label}，${count} 条未读` : label;
}

/** A muted chat asks for nothing: only its own row says that something is unread. */
export function chatUnreadTotal(chats: readonly Chat[], isMuted: (id: string) => boolean = () => false): number | undefined {
  if (chats.some(chat => chat.unreadCount === undefined)) return undefined;
  return chats.reduce((total, chat) => total + (isMuted(chat.id) ? 0 : chat.unreadCount ?? 0), 0);
}

type OpenConversation = { chatId?: string; companionId?: string };

export function isCurrentConversation(chat: Chat, current: OpenConversation | undefined): boolean {
  if (current?.chatId) return current.chatId === chat.id;
  return Boolean(current?.companionId && chat.direct
    && chat.members.some(member => member.companionId === current.companionId));
}

export function incomingConversation(
  previous: readonly Chat[],
  next: readonly Chat[],
  current: OpenConversation | undefined,
  isMuted: (id: string) => boolean,
): Chat | undefined {
  const previousHeads = new Map(previous.map(chat => [chat.id, chat.lastMessage]));
  let latest: { chat: Chat; message: ChatMessage } | undefined;
  for (const chat of next) {
    const message = chat.lastMessage;
    if (!message?.companionId || message.status !== "SENT" || (chat.unreadCount ?? 0) <= 0 || isMuted(chat.id)) continue;
    if (isCurrentConversation(chat, current)) continue;
    const previousHead = previousHeads.get(chat.id);
    if (previousHead && (previousHead.id === message.id || compareChatMessages(message, previousHead) >= 0)) continue;
    if (!latest || compareChatMessages(message, latest.message) < 0) latest = { chat, message };
  }
  return latest?.chat;
}

/** Somebody has written and been read, and nothing is being waited for: what notifications are good for is plain by now. */
export function hasReadReply(chats: readonly Chat[] | undefined): boolean {
  return chats?.some(({ lastMessage, unreadCount }) => !!lastMessage?.companionId && lastMessage.status === "SENT" && unreadCount === 0) === true;
}
