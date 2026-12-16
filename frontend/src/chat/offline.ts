import type { ChatPage } from "../../../contracts/chat.ts";
import type { DmPage } from "../../../contracts/dms.ts";
import { mergeChatMessages } from "./chat-recall.ts";

export type LocalStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem?(key: string): Promise<unknown>;
};

const MAX_ROWS = 40;
const MAX_CHATS = 32;
const MAX_CHARS = 320_000;
type Queue = { pending: Promise<void>; generation: number; revision: number; denied: boolean };
const queues = new WeakMap<LocalStorage, Map<string, Queue>>();
export const offlineKey = (owner: string, channel: "chat" | "dm") =>
  `companion:offline:${channel}:v1:${encodeURIComponent(owner)}`;

// A missing list endpoint is not evidence that every conversation was revoked.
export function inboxAccessDenied(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return status === 401 || status === 403;
}

export function accessLost(error: unknown) {
  return [401, 403, 404].includes((error as { status?: number } | null)?.status ?? 0);
}

// Bound a single owner/channel snapshot below the native row limit. Never cache
// the transport envelope, audio bytes, signed media or private share previews.
export function chatSnapshot(page: ChatPage): ChatPage {
  const items = mergeChatMessages([], page.items.slice(0, MAX_ROWS)).filter(item => !item.share).map(item => ({
    id: item.id, companionId: item.companionId, sentAt: item.sentAt, status: item.status,
    body: item.body, failure: item.failure, retryable: false,
    mentions: item.mentions, action: item.action, audio: item.audio, images: item.images,
  }));
  return { chat: { ...page.chat, lastMessage: null, typing: [], recording: [], replying: false, activities: [] }, items, nextCursor: null };
}

export function dmSnapshot(page: DmPage): DmPage {
  return { conversation: { ...page.conversation, lastMessage: null, canSend: false },
    items: page.items.slice(0, MAX_ROWS).filter(item => !item.share), next: null };
}

export function offlinePages<T extends ChatPage | DmPage>(storage: LocalStorage, key: string, project: (page: T) => T, signal?: AbortSignal) {
  // React can mount a replacement client while its predecessor is still writing.
  // Serialize the entire read/modify/write cycle by storage, owner and channel.
  const byKey = queues.get(storage) ?? new Map<string, Queue>();
  queues.set(storage, byKey);
  const queue: Queue = byKey.get(key) ?? { pending: Promise.resolve(), generation: 0, revision: 0, denied: false };
  byKey.set(key, queue);
  const marker = key + ":revoked";
  let revision = queue.revision;
  const pages = new Map<string, T>();
  let initialized: Promise<void> | undefined;
  function init() {
    if (revision !== queue.revision) {
      pages.clear();
      initialized = undefined;
      revision = queue.revision;
    }
    const reading = revision;
    return initialized ??= (async () => {
      if (signal?.aborted || queue.denied) return;
      const revoked = await storage.getItem(marker);
      if (reading !== queue.revision || signal?.aborted) return;
      if (revoked) { queue.denied = true; return; }
      const raw = await storage.getItem(key);
      if (signal?.aborted || queue.denied || reading !== queue.revision) return;
      if (raw === null) return;
      if (raw.length > MAX_CHARS) throw new Error("Offline snapshot exceeds limit");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Invalid offline snapshot");
      for (const page of parsed) {
        const thread = page?.chat ?? page?.conversation;
        if (typeof thread?.id !== "string" || !Array.isArray(page.items)
          || !page.items.every((item: { id: string }) => typeof item?.id === "string")) continue;
        if (!!page.chat !== key.startsWith("companion:offline:chat:") || (page.conversation && !thread.other)) continue;
        if (page.chat && (!Array.isArray(thread.members) || !Array.isArray(thread.typing))) continue;
        if (!page.items.every((item: { body?: unknown }) => item.body == null || typeof item.body === "string")) continue;
        pages.set(thread.id, project(page));
      }
    })().catch(error => { if (reading === revision) initialized = undefined; throw error; });
  }
  function put(id: string, page?: T, update?: (current: T) => T) {
    const started = queue.generation;
    queue.pending = queue.pending.then(async () => {
      await init();
      if (signal?.aborted || started !== queue.generation) return;
      if (queue.denied) {
        if (!page) return;
        // A fresh authorized response may replace revoked data only after the
        // previous snapshot has been erased. The marker survives process death.
        await storage.setItem(key, "[]");
        await storage.setItem(marker, "");
        pages.clear();
        if (signal?.aborted || started !== queue.generation) return;
        queue.denied = false;
      }
      if (update) {
        const current = pages.get(id);
        if (!current) return;
        page = update(current);
      }
      const value = page && project(page);
      if (value && JSON.stringify(pages.get(id)) === JSON.stringify(value)) return;
      pages.delete(id);
      if (value) pages.set(id, value);
      while (pages.size > MAX_CHATS) pages.delete(pages.keys().next().value!);
      let raw = JSON.stringify([...pages.values()]);
      if (raw.length > MAX_CHARS) {
        // Trim the oldest rows of the largest snapshots before evicting entire conversations.
        // Both endpoints list newest first. Keep at least one intact row per conversation.
        let excess = raw.length - MAX_CHARS;
        const largest = [...pages].map(([key, page]) => ({ key, page, size: JSON.stringify(page).length }))
          .sort((a, b) => b.size - a.size);
        for (const { key, page } of largest) {
          let keep = page.items.length;
          while (keep > 1 && excess > 0) excess -= JSON.stringify(page.items[--keep]).length + 1;
          if (keep < page.items.length) pages.set(key, { ...page, items: page.items.slice(0, keep) });
          if (excess <= 0) break;
        }
        raw = JSON.stringify([...pages.values()]);
      }
      while (pages.size && raw.length > MAX_CHARS) {
        pages.delete(pages.keys().next().value!);
        raw = JSON.stringify([...pages.values()]);
      }
      if (!pages.size && storage.removeItem) {
        try { await storage.removeItem(key); }
        catch { await storage.setItem(key, "[]"); }
      } else await storage.setItem(key, raw);
      revision = ++queue.revision;
    }).catch(async () => {
      // A failed write must not make the identical next response a cache hit.
      initialized = undefined;
      pages.clear();
      if (!page && !update && started === queue.generation) {
        // Never recover a revoked thread from a stale multi-thread snapshot.
        invalidate();
        await erase();
      }
    });
    return queue.pending;
  }
  function invalidate() {
    queue.generation++;
    queue.revision++;
    queue.denied = true;
    pages.clear();
  }
  async function erase() {
    await storage.setItem(marker, "1").catch(() => undefined);
    try {
      if (storage.removeItem) await storage.removeItem(key);
      else await storage.setItem(key, "[]");
    } catch {
      try { await storage.setItem(key, "[]"); }
      catch { return; } // Keep the marker until erasure succeeds.
    }
    await storage.removeItem?.(marker).catch(() => undefined);
  }
  function clear() {
    invalidate();
    queue.pending = queue.pending.then(erase);
    return queue.pending;
  }
  if (signal?.aborted) clear();
  else signal?.addEventListener("abort", clear, { once: true });
  return {
    put, clear,
    update: (id: string, change: (current: T) => T) => put(id, undefined, change),
    async find(match: (page: T) => boolean) { try { await queue.pending; await init(); } catch { return; } return !signal?.aborted && !queue.denied && revision === queue.revision ? [...pages.values()].reverse().find(match) : undefined; },
    async read(id: string) { try { await queue.pending; await init(); } catch { return; } return !signal?.aborted && !queue.denied && revision === queue.revision ? pages.get(id) : undefined; },
    async remove(id: string) { await put(id); },
  };
}
