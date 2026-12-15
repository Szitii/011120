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
  let pending = Promise.resolve();
  const pages = new Map<string, T>();
  let initialized: Promise<void> | undefined;
  function init() {
    return initialized ??= storage.getItem(key).then(raw => {
      if (signal?.aborted || !raw || raw.length > MAX_CHARS) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const page of parsed) {
        const thread = page?.chat ?? page?.conversation;
        if (typeof thread?.id !== "string" || !Array.isArray(page.items)
          || !page.items.every((item: { id: string }) => typeof item?.id === "string")) continue;
        if (!!page.chat !== key.startsWith("companion:offline:chat:") || (page.conversation && !thread.other)) continue;
        if (page.chat && (!Array.isArray(thread.members) || !Array.isArray(thread.typing))) continue;
        if (!page.items.every((item: { body?: unknown }) => item.body == null || typeof item.body === "string")) continue;
        pages.set(thread.id, project(page));
      }
    }).catch(() => undefined);
  }
  function put(id: string, page?: T, update?: (current: T) => T) {
    pending = pending.then(async () => {
      await init();
      if (signal?.aborted) return;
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
      if (!pages.size && storage.removeItem) await storage.removeItem(key);
      else await storage.setItem(key, raw);
    }).catch(() => undefined);
    return pending;
  }
  function clear() {
    pending = pending.then(async () => {
      if (initialized) await initialized;
      initialized = Promise.resolve();
      pages.clear();
      if (storage.removeItem) {
        try { await storage.removeItem(key); return; } catch { /* Replace the old snapshot instead. */ }
      }
      await storage.setItem(key, "[]");
    }).catch(() => undefined);
    return pending;
  }
  if (signal?.aborted) clear();
  else signal?.addEventListener("abort", clear, { once: true });
  return {
    put, clear,
    update: (id: string, change: (current: T) => T) => put(id, undefined, change),
    async find(match: (page: T) => boolean) { await init(); await pending; return [...pages.values()].reverse().find(match); },
    async read(id: string) { await init(); await pending; return pages.get(id); },
    async remove(id: string) { await put(id); },
  };
}
