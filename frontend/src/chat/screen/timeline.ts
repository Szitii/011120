import type { ChatMessage, ChatPage } from "../../../../contracts/chat.ts";
import { FAVORITE_STICKER_BODY, isFavoriteSticker } from "../chat-content.ts";
import type { ChatImageDraft } from "../chat-images.ts";
import { mergeChatMessages } from "../chat-recall.ts";
import type { FavoriteDeliveryStatus } from "../favorite-delivery.ts";
import type { HistorySelection } from "../history-search.ts";
import type { MediaRow } from "../mediaOutbox.ts";
import { mergePendingTimeline, pendingTimelineMessage } from "../pending-timeline.ts";
import type { TextOutboxRow } from "../textOutbox.ts";
import { compareChatMessages, firstUnreadMessageId } from "../unread.ts";

/** Something written on this phone that the server has not confirmed. */
export type LocalDelivery = { kind: "text"; row: TextOutboxRow } | { kind: "media"; row: MediaRow };
/** A favorite sticker under way. It looks like a sent message from the start and keeps its place when it is one. */
export type FavoriteDelivery = { image: ChatImageDraft; key: string; sentAt: string; status: FavoriteDeliveryStatus };

export const favoritePath = (message: ChatMessage) => isFavoriteSticker(message) ? message.images?.[0]?.path : undefined;
export const timelineKey = (message: ChatMessage) => favoritePath(message) ?? message.id;
/** On the web, the element a message is found by. */
export const messageAnchorId = (id: string) => `chat-message-anchor-${id}`;

export function favoriteDeliveries(mediaRows: readonly MediaRow[]): FavoriteDelivery[] {
  return mediaRows.flatMap<FavoriteDelivery>(row => {
    if (row.request.kind !== "favorite") return [];
    const { images, key, sentAt } = row.request;
    return [{ image: images[0], key, sentAt, status: row.state }];
  });
}

/** What waits here, by its key, without what the server's messages show already. */
export function localDeliveries(messages: readonly ChatMessage[], textRows: readonly TextOutboxRow[], mediaRows: readonly MediaRow[],
  arrived: (row: TextOutboxRow, messages: readonly ChatMessage[]) => unknown): Map<string, LocalDelivery> {
  const rows = new Map<string, LocalDelivery>();
  const confirmed = new Set(messages.map(item => item.id));
  for (const row of textRows) {
    if (!confirmed.has(row.key) && !arrived(row, messages)) rows.set(row.key, { kind: "text", row });
  }
  for (const row of mediaRows) {
    if (row.request.kind !== "favorite" && !confirmed.has(row.request.key)) {
      rows.set(row.request.key, { kind: "media", row });
    }
  }
  return rows;
}

/** The rows of the page, newest first: the server's messages and what waits here. Of several actions of the user in a row, the last. */
export function timelineRows(messages: readonly ChatMessage[], favorites: readonly FavoriteDelivery[], local: ReadonlyMap<string, LocalDelivery>): ChatMessage[] {
  const visible = messages.filter((item, index) => {
    if (!item.action || item.companionId !== null) return true;
    const newer = messages[index - 1];
    return !(newer?.action && newer.companionId === null);
  });
  const pending = favorites.flatMap<ChatMessage>(({ image, key, sentAt }) => {
    const { path, width, height } = image.input;
    if (messages.some(message => favoritePath(message) === path)) return [];
    return [{ id: key, companionId: null, sentAt, body: FAVORITE_STICKER_BODY,
      mentions: [], status: "SENT", failure: null, retryable: false,
      images: [{ path, width: width ?? null, height: height ?? null, seen: null }] }];
  });
  for (const [key, entry] of local) {
    const createdAt = entry.kind === "text" ? entry.row.createdAt :
      entry.row.createdAt ?? (entry.row.request.kind === "voice" ? undefined : entry.row.request.sentAt);
    pending.push(pendingTimelineMessage(key, createdAt));
  }
  return mergePendingTimeline(visible, pending);
}

/**
 * Older pages behind the newest one, as many as it takes. On opening: until the first unread message is there, or the
 * message a search found, whose own rows come in between. On a repeated read (`since`: the newest message the page has):
 * until the two meet, however long the pause was. Undefined as soon as nobody waits for the answer any more.
 */
export async function readBack(page: ChatPage, older: (cursor: string) => Promise<ChatPage>, { repeated, since, selection, wanted, isRecalled, isShareUnavailable }: {
  repeated: boolean;
  since?: ChatMessage;
  selection?: HistorySelection;
  wanted: () => boolean;
  isRecalled?: (id: string) => boolean;
  isShareUnavailable?: (id: string) => boolean;
}): Promise<{ items: ChatMessage[]; cursor: string | null; firstUnread?: string } | undefined> {
  let items = page.items;
  let cursor = page.nextCursor;
  let firstUnread = repeated ? undefined : firstUnreadMessageId(items, page.chat);
  const cursors = new Set<string>();
  const found = selection?.target ?? selection?.items[0];
  while (cursor && !cursors.has(cursor) && (repeated
    ? since && items.length > 0 && compareChatMessages(items[items.length - 1], since) < 0
    : found ? items.length > 0 && compareChatMessages(items[items.length - 1], found) < 0
      && (!selection?.target || !items.some(item => item.id === selection.id))
      : page.chat.unreadCount && !firstUnread)) {
    cursors.add(cursor);
    const next = await older(cursor);
    if (!wanted()) return;
    items = mergeChatMessages(items, next.items);
    cursor = next.nextCursor;
    if (!repeated) firstUnread = firstUnreadMessageId(items, page.chat);
  }
  if (cursor && cursors.has(cursor)) cursor = null;
  if (selection && !repeated) {
    const selectedTail = selection.items.at(-1);
    const fetchedTail = items.at(-1);
    if (selectedTail && (!fetchedTail || compareChatMessages(selectedTail, fetchedTail) >= 0)) cursor = selection.nextCursor;
    items = mergeChatMessages(selection.items, items, isRecalled, isShareUnavailable);
    firstUnread = firstUnreadMessageId(items, page.chat);
  }
  return { items, cursor, firstUnread };
}
