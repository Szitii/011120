import type { Chat } from "../../../contracts/chat.ts";
import type { DmConversation } from "../../../contracts/dms.ts";
import type { ChatClient } from "./client.ts";
import type { DmClient } from "../dms/client.ts";

export type ReadReceiptKind = "chat" | "dm" | "support";

export type PendingReadReceipt = {
  kind: ReadReceiptKind;
  conversationId: string;
  messageId?: string;
  sentAt?: string;
  updatedAt: string;
};

export type ReadReceiptStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem?(key: string): Promise<unknown>;
};

const MAX_PENDING_RECEIPTS = 100;

export function readReceiptStorageKey(ownerId: string): string {
  return `companion:read-receipts:v1:${encodeURIComponent(ownerId)}`;
}

function isValidReceipt(value: unknown): value is PendingReadReceipt {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  if (row.kind !== "chat" && row.kind !== "dm" && row.kind !== "support") return false;
  if (typeof row.conversationId !== "string" || !row.conversationId) return false;
  if (typeof row.updatedAt !== "string" || !row.updatedAt) return false;
  if (row.kind !== "support" && (typeof row.messageId !== "string" || !row.messageId)) return false;
  if (row.sentAt !== undefined && typeof row.sentAt !== "string") return false;
  return true;
}

function isNewerIso(candidate?: string, current?: string): boolean {
  if (!candidate) return false;
  if (!current) return true;
  const candMs = Date.parse(candidate);
  const currMs = Date.parse(current);
  if (!Number.isFinite(candMs)) return false;
  if (!Number.isFinite(currMs)) return true;
  return candMs > currMs;
}

export function isMessageCoveredByPendingRead(
  message: { id: string; sentAt: string } | null | undefined,
  pending: PendingReadReceipt | undefined,
): boolean {
  if (!pending) return false;
  if (!message) return true;
  if (pending.messageId && message.id === pending.messageId) return true;
  if (pending.sentAt) {
    const msgMs = Date.parse(message.sentAt);
    const pendMs = Date.parse(pending.sentAt);
    if (Number.isFinite(msgMs) && Number.isFinite(pendMs)) {
      return msgMs <= pendMs;
    }
  }
  return false;
}

export function applyPendingReadToChats(
  chats: readonly Chat[],
  pendingChatReads: ReadonlyMap<string, PendingReadReceipt>,
): Chat[] {
  if (!pendingChatReads.size) return [...chats];
  let changed = false;
  const next = chats.map(chat => {
    if (!chat.unreadCount) return chat;
    const pending = pendingChatReads.get(chat.id);
    if (!isMessageCoveredByPendingRead(chat.lastMessage, pending)) return chat;
    changed = true;
    return { ...chat, unreadCount: 0 };
  });
  return changed ? next : [...chats];
}

export function applyPendingReadToDms(
  dms: readonly DmConversation[],
  pendingDmReads: ReadonlyMap<string, PendingReadReceipt>,
): DmConversation[] {
  if (!pendingDmReads.size) return [...dms];
  let changed = false;
  const next = dms.map(dm => {
    if (!dm.unread) return dm;
    const pending = pendingDmReads.get(dm.id);
    if (!isMessageCoveredByPendingRead(dm.lastMessage, pending)) return dm;
    changed = true;
    return { ...dm, unread: 0 };
  });
  return changed ? next : [...dms];
}

export function applyPendingReadToSupportUnread(unread: number, hasPendingSupport: boolean): number {
  return hasPendingSupport ? 0 : unread;
}

function isFatalReadError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403 || status === 404;
}

const queues = new Map<string, Promise<unknown>>();
function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(work, work);
  queues.set(key, next);
  const cleanup = () => { if (queues.get(key) === next) queues.delete(key); };
  void next.then(cleanup, cleanup);
  return next;
}

export function createReadReceiptStore(storage: ReadReceiptStorage, ownerId: string) {
  const storageKey = readReceiptStorageKey(ownerId);
  const listeners = new Set<(items: readonly PendingReadReceipt[]) => void>();
  let cached: PendingReadReceipt[] | undefined;

  async function readRaw(): Promise<PendingReadReceipt[]> {
    const raw = await storage.getItem(storageKey).catch(() => null);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isValidReceipt);
    } catch {
      return [];
    }
  }

  async function writeRaw(items: PendingReadReceipt[]): Promise<PendingReadReceipt[]> {
    const trimmed = items.slice(-MAX_PENDING_RECEIPTS);
    cached = trimmed;
    if (trimmed.length === 0 && storage.removeItem) {
      await storage.removeItem(storageKey).catch(() => undefined);
    } else if (trimmed.length === 0) {
      await storage.setItem(storageKey, "[]").catch(() => undefined);
    } else {
      await storage.setItem(storageKey, JSON.stringify(trimmed)).catch(() => undefined);
    }
    for (const listener of listeners) listener(trimmed);
    return trimmed;
  }

  async function list(): Promise<PendingReadReceipt[]> {
    return serialized(storageKey, async () => {
      const items = await readRaw();
      cached = items;
      return items;
    });
  }

  async function record(
    entry: Omit<PendingReadReceipt, "updatedAt">,
  ): Promise<PendingReadReceipt[]> {
    return serialized(storageKey, async () => {
      const items = await readRaw();
      const idx = items.findIndex(
        row => row.kind === entry.kind && row.conversationId === entry.conversationId,
      );
      if (idx >= 0) {
        const existing = items[idx]!;
        // Never downgrade a newer read position to an older message.
        if (existing.sentAt && entry.sentAt && isNewerIso(existing.sentAt, entry.sentAt)) {
          cached = items;
          return items;
        }
      }
      const nextItem: PendingReadReceipt = { ...entry, updatedAt: new Date().toISOString() };
      const next = items.filter(
        row => !(row.kind === entry.kind && row.conversationId === entry.conversationId),
      );
      next.push(nextItem);
      return writeRaw(next);
    });
  }

  async function clearIfCovered(
    kind: ReadReceiptKind,
    conversationId: string,
    confirmedSentAt?: string,
    confirmedMessageId?: string,
  ): Promise<PendingReadReceipt[]> {
    return serialized(storageKey, async () => {
      const items = await readRaw();
      const existing = items.find(
        row => row.kind === kind && row.conversationId === conversationId,
      );
      if (!existing) {
        cached = items;
        return items;
      }
      if (kind !== "support") {
        const sameId = Boolean(confirmedMessageId && existing.messageId === confirmedMessageId);
        const newerOrEqual = Boolean(
          confirmedSentAt && existing.sentAt && !isNewerIso(existing.sentAt, confirmedSentAt),
        );
        if (!sameId && !newerOrEqual) {
          cached = items;
          return items;
        }
      }
      return writeRaw(
        items.filter(row => !(row.kind === kind && row.conversationId === conversationId)),
      );
    });
  }

  async function remove(kind: ReadReceiptKind, conversationId: string): Promise<PendingReadReceipt[]> {
    return serialized(storageKey, async () => {
      const items = await readRaw();
      const next = items.filter(
        row => !(row.kind === kind && row.conversationId === conversationId),
      );
      if (next.length === items.length) {
        cached = items;
        return items;
      }
      return writeRaw(next);
    });
  }

  async function flush({
    signal,
    chatClient,
    dmClient,
  }: {
    signal?: AbortSignal;
    chatClient?: Pick<ChatClient, "markRead" | "readSupport">;
    dmClient?: Pick<DmClient, "markRead">;
  }): Promise<Set<ReadReceiptKind>> {
    const flushedKinds = new Set<ReadReceiptKind>();
    const items = await list();
    for (const entry of items) {
      if (signal?.aborted) break;
      try {
        if (entry.kind === "chat") {
          if (!chatClient?.markRead || !entry.messageId) continue;
          await chatClient.markRead(entry.conversationId, entry.messageId);
          if (signal?.aborted) break;
          await clearIfCovered("chat", entry.conversationId, entry.sentAt, entry.messageId);
          flushedKinds.add("chat");
        } else if (entry.kind === "dm") {
          if (!dmClient?.markRead || !entry.messageId) continue;
          await dmClient.markRead(entry.conversationId, entry.messageId);
          if (signal?.aborted) break;
          await clearIfCovered("dm", entry.conversationId, entry.sentAt, entry.messageId);
          flushedKinds.add("dm");
        } else if (entry.kind === "support") {
          if (!chatClient?.readSupport) continue;
          const res = await chatClient.readSupport();
          if (res.unread !== 0) throw new Error("Unconfirmed support read.");
          if (signal?.aborted) break;
          await remove("support", "support");
          flushedKinds.add("support");
        }
      } catch (error) {
        if (signal?.aborted) break;
        if (isFatalReadError(error)) {
          await remove(entry.kind, entry.conversationId);
        } else {
          // Stop on transient transport error to preserve battery and avoid hammering offline sockets.
          break;
        }
      }
    }
    return flushedKinds;
  }

  return {
    list,
    record,
    clearIfCovered,
    remove,
    flush,
    peek: (): readonly PendingReadReceipt[] => cached ?? [],
    subscribe(listener: (items: readonly PendingReadReceipt[]) => void) {
      listeners.add(listener);
      if (cached) listener(cached);
      return () => { listeners.delete(listener); };
    },
  };
}

export type ReadReceiptStore = ReturnType<typeof createReadReceiptStore>;
