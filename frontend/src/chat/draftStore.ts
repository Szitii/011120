import type { ChatClient } from "./client.ts";
import { createMediaOutbox, type MediaRow } from "./mediaOutbox.ts";
import {
  createOutboxPersistence,
  type OutboxFileCheck,
  type OutboxPersistence,
  type OutboxStorage,
  type PersistedOutboxEntry,
  type RestoredOutboxEntry,
} from "./outboxPersistence.ts";
import { createTextOutbox, type TextOutboxRow } from "./textOutbox.ts";
import type { CommunityShareTarget } from "../community/share-message.ts";

export type DmOutboxRow = {
  key: string;
  body: string;
  share?: CommunityShareTarget;
  recipientId?: string;
  createdAt: string;
  state: "sending" | "failed";
  reason: string;
};

export type ChatDraft = {
  text: string;
  mentions: string[];
};

export interface ChatDraftStore {
  outbox: ReturnType<typeof createTextOutbox>;
  mediaOutbox: ReturnType<typeof createMediaOutbox>;
  dmOutbox: {
    list(id: string): readonly DmOutboxRow[];
    upsert(id: string, row: DmOutboxRow): void;
    remove(id: string, key: string): void;
    clear(id: string): void;
    subscribe(listener: () => void): () => void;
  };
  restoreOutbox(
    client: ChatClient,
    readBytes: (uri: string) => Promise<ArrayBuffer>,
    describe: (error: unknown) => string,
  ): Promise<void>;
  clearPersistedOutbox(): Promise<void>;
  read(key: string | undefined): ChatDraft;
  /**
   * Read-only lookup by accountId and chatId without changing existing key-based APIs.
   */
  readByChatId(accountId: string | undefined, chatId: string | undefined): ChatDraft;
  write(key: string | undefined, draft: ChatDraft): void;
  clear(key: string | undefined): void;
  /**
   * Move a draft from a provisional key (companion-only, before a chat exists)
   * onto the resolved chat key. A non-empty provisional draft wins because it is
   * the text the owner just typed; otherwise the resolved draft is kept.
   */
  adopt(from: string | undefined, to: string | undefined): ChatDraft;
  subscribe?(listener: () => void): () => void;
}

const emptyDraft = (): ChatDraft => ({ text: "", mentions: [] });

export function chatDraftKey(
  accountId: string | undefined,
  target: { chatId?: string; companionId?: string },
): string | undefined {
  if (!accountId) return undefined;
  if (target.chatId) return `${accountId}|chat|${target.chatId}`;
  if (target.companionId) return `${accountId}|companion|${target.companionId}`;
  return undefined;
}

export function createChatDraftStore(options?: {
  ownerId?: string;
  storage?: OutboxStorage;
  fileExists?: OutboxFileCheck;
  persistence?: OutboxPersistence;
  onPersistenceError?: () => void;
  /** The account's: after it ends, nothing more is stored. */
  signal?: AbortSignal;
}): ChatDraftStore {
  const drafts = new Map<string, ChatDraft>();
  const listeners = new Set<() => void>();
  const dmRows = new Map<string, readonly DmOutboxRow[]>();
  const dmListeners = new Set<() => void>();
  const persistence = options?.persistence ?? (
    options?.ownerId && options?.storage
      ? createOutboxPersistence(options.storage, options.ownerId, options.fileExists ?? (async () => true), options.onPersistenceError, options.signal)
      : undefined
  );
  let restoredOnce = false;
  // Only track deletions while a stale snapshot can still arrive.
  let restoring: { removed: Map<string, Set<string>>; cleared: Set<string>; clearedChats: Set<string> } | undefined;

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const notifyDm = () => {
    for (const listener of dmListeners) listener();
  };

  const toPersistedChatEntries = (
    id: string,
    tRows: readonly TextOutboxRow[],
    mRows: readonly MediaRow[],
  ): PersistedOutboxEntry[] => {
    const now = new Date().toISOString();
    const out: PersistedOutboxEntry[] = [];
    for (const row of tRows) {
      out.push({
        key: row.key,
        channel: "chat",
        conversationId: id,
        createdAt: row.createdAt ?? now,
        state: row.state,
        reason: row.state === "failed" ? row.reason : undefined,
        payload: { kind: "text", body: row.body, text: row.text, mentions: [...row.mentions], replyId: row.replyId },
      });
    }
    for (const row of mRows) {
      if (row.request.kind === "voice") {
        out.push({
          key: row.request.key,
          channel: "chat",
          conversationId: id,
          createdAt: row.createdAt ?? now,
          state: row.state,
          reason: row.reason,
          dispatched: row.dispatched,
          retryable: row.retryable,
          invalidState: row.invalidState,
          payload: { kind: "voice", input: row.request.input },
        });
      } else {
        out.push({
          key: row.request.key,
          channel: "chat",
          conversationId: id,
          createdAt: row.createdAt ?? (row.request.sentAt || now),
          state: row.state,
          reason: row.reason,
          dispatched: row.dispatched,
          retryable: row.retryable,
          invalidState: row.invalidState,
          payload: {
            kind: row.request.kind,
            body: row.request.body,
            text: row.request.text,
            mentions: [...row.request.mentions],
            replyId: row.request.replyId,
            sentAt: row.request.sentAt,
            images: row.request.images.map(img => ({
              previewUri: img.previewUri,
              width: img.input.width,
              height: img.input.height,
              path: img.input.path,
              contentType: img.contentType,
            })),
          },
        });
      }
    }
    return out;
  };

  // Until the initial read succeeds, this store only owns the rows it has seen.
  // Preserve other keys in the same conversation, even when a new send completes.
  let partialKeys: Map<string, Set<string>> | undefined = new Map();
  const persistChat = (id: string) => {
    if (!persistence) return;
    const entries = toPersistedChatEntries(id, textOutbox.read(id), mediaOutbox.list(id));
    let replaceKeys: Set<string> | undefined;
    if (partialKeys) {
      const keys = new Set(entries.map(entry => entry.key));
      replaceKeys = new Set([...(partialKeys.get(id) ?? []), ...keys]);
      if (keys.size) partialKeys.set(id, keys);
      else partialKeys.delete(id);
    }
    void persistence.saveConversation("chat", id, entries, replaceKeys).catch(() => undefined);
  };

  const persistDm = (id: string, row: DmOutboxRow) => {
    if (!persistence) return;
    void persistence.upsertDm({
      key: row.key,
      channel: "dm",
      conversationId: id,
      createdAt: row.createdAt,
      state: row.state,
      reason: row.reason,
      payload: {
        kind: "dm",
        body: row.body,
        ...(row.share ? { share: row.share } : {}),
        ...(row.recipientId ? { recipientId: row.recipientId } : {}),
      },
    }).catch(() => undefined);
  };

  const read = (key: string | undefined): ChatDraft => {
    if (!key) return emptyDraft();
    const value = drafts.get(key);
    return value ? { text: value.text, mentions: [...value.mentions] } : emptyDraft();
  };

  const readByChatId = (accountId: string | undefined, chatId: string | undefined): ChatDraft => {
    if (!accountId || !chatId) return emptyDraft();
    return read(chatDraftKey(accountId, { chatId }));
  };

  const setEntry = (key: string, draft: ChatDraft): boolean => {
    if (draft.text === "" && draft.mentions.length === 0) {
      return drafts.delete(key);
    }
    const prev = drafts.get(key);
    if (
      prev &&
      prev.text === draft.text &&
      prev.mentions.length === draft.mentions.length &&
      prev.mentions.every((id, index) => id === draft.mentions[index])
    ) {
      return false;
    }
    drafts.set(key, { text: draft.text, mentions: [...draft.mentions] });
    return true;
  };

  const write = (key: string | undefined, draft: ChatDraft) => {
    if (!key) return;
    if (setEntry(key, draft)) notify();
  };

  const textOutbox = createTextOutbox(id => persistChat(id));
  const mediaOutbox = createMediaOutbox(id => persistChat(id));
  const emptyDm: readonly DmOutboxRow[] = [];
  const dmOutbox: ChatDraftStore["dmOutbox"] = {
    list: id => dmRows.get(id) ?? emptyDm,
    upsert(id, row) {
      const current = dmRows.get(id) ?? emptyDm;
      const next = [row, ...current.filter(item => item.key !== row.key)];
      dmRows.set(id, next);
      persistDm(id, row);
      notifyDm();
    },
    remove(id, key) {
      const current = dmRows.get(id) ?? emptyDm;
      const next = current.filter(item => item.key !== key);
      if (next.length) dmRows.set(id, next);
      else dmRows.delete(id);
      if (restoring) {
        const keys = restoring.removed.get(id) ?? new Set<string>();
        keys.add(key);
        restoring.removed.set(id, keys);
      }
      void persistence?.removeEntry("dm", id, key).catch(() => undefined);
      notifyDm();
    },
    clear(id) {
      restoring?.cleared.add(id);
      void persistence?.clearConversation("dm", id).catch(() => undefined);
      if (dmRows.delete(id)) notifyDm();
    },
    subscribe(listener) {
      dmListeners.add(listener);
      return () => { dmListeners.delete(listener); };
    },
  };
  const outbox: ChatDraftStore["outbox"] = {
    ...textOutbox,
    hasUnsent: () => textOutbox.hasUnsent() || mediaOutbox.hasUnsent() || dmRows.size > 0,
    status: id => textOutbox.status(id) ?? (mediaOutbox.list(id).some(row => row.state === "failed") ? "发送失败"
      : mediaOutbox.read(id) ? "发送中" : undefined),
    latestAt: id => {
      const t = textOutbox.latestAt(id);
      const m = mediaOutbox.latestAt(id);
      if (!t) return m;
      if (!m) return t;
      return (Date.parse(m) || 0) > (Date.parse(t) || 0) ? m : t;
    },
    clear(id) {
      restoring?.clearedChats.add(id);
      const hasRows = textOutbox.read(id).length || mediaOutbox.list(id).length;
      textOutbox.clear(id);
      mediaOutbox.clear(id);
      // An empty in-memory outbox can still have rows on disk during hydration.
      if (!hasRows || partialKeys) void persistence?.clearConversation("chat", id).catch(() => undefined);
    },
    clearAll() { restoring = undefined; textOutbox.clearAll(); mediaOutbox.clearAll(); dmRows.clear(); notifyDm(); },
    subscribe(listener) {
      const text = textOutbox.subscribe(listener);
      const media = mediaOutbox.subscribe(listener);
      return () => { text(); media(); };
    },
    onSent(listener) {
      const text = textOutbox.onSent(listener);
      const media = mediaOutbox.onSent(listener);
      return () => { text(); media(); };
    },
  };

  async function restoreOutbox(
    client: ChatClient,
    readBytes: (uri: string) => Promise<ArrayBuffer>,
    describe: (error: unknown) => string,
  ): Promise<void> {
    if (!persistence || restoredOnce) return;
    restoredOnce = true;
    restoring = { removed: new Map(), cleared: new Set(), clearedChats: new Set() };
    let restored: RestoredOutboxEntry[];
    try {
      restored = await persistence.loadRestored();
    } catch {
      restoring = undefined;
      restoredOnce = false;
      return;
    }
    const changes = restoring;
    restoring = undefined;
    if (!changes) return;
    if (persistence.isComplete()) partialKeys = undefined;
    else {
      // Something on the phone could not be read: try again the next time the app comes to the front.
      restoredOnce = false;
      for (const { channel, conversationId, key } of restored) {
        if (channel === "chat") partialKeys?.set(conversationId, new Set([...(partialKeys.get(conversationId) ?? []), key]));
      }
    }
    if (!restored.length) return;
    const chatTexts = new Map<string, TextOutboxRow[]>();
    const chatMedias = new Map<string, MediaRow[]>();
    const dms = new Map<string, DmOutboxRow[]>();
    for (const entry of restored) {
      if (entry.channel === "chat" && changes.clearedChats.has(entry.conversationId)) continue;
      if (entry.channel === "dm" && entry.payload.kind === "dm") {
        const id = entry.conversationId;
        if (changes.cleared.has(id) || changes.removed.get(id)?.has(entry.key)) continue;
        const list = dms.get(id) ?? [...dmOutbox.list(id)];
        if (list.some(row => row.key === entry.key)) continue;
        list.push({
          key: entry.key,
          body: entry.payload.body,
          share: entry.payload.share,
          recipientId: entry.payload.recipientId,
          createdAt: entry.createdAt,
          state: "failed",
          reason: entry.reason,
        });
        dms.set(id, list);
      } else if (entry.channel === "chat" && entry.payload.kind === "text") {
        const list = chatTexts.get(entry.conversationId) ?? [];
        list.push({
          key: entry.key,
          body: entry.payload.body,
          text: entry.payload.text,
          mentions: [...entry.payload.mentions],
          replyId: entry.payload.replyId,
          createdAt: entry.createdAt,
          state: "failed",
          reason: entry.reason,
        });
        chatTexts.set(entry.conversationId, list);
      } else if (entry.channel === "chat" && entry.payload.kind === "voice") {
        const list = chatMedias.get(entry.conversationId) ?? [];
        list.push({
          request: { kind: "voice", key: entry.key, input: entry.payload.input },
          createdAt: entry.createdAt,
          state: "failed",
          reason: entry.reason,
          retryable: entry.retryable,
          invalidState: entry.invalidState,
          dispatched: entry.dispatched,
        });
        chatMedias.set(entry.conversationId, list);
      } else if (entry.channel === "chat" && (entry.payload.kind === "message" || entry.payload.kind === "favorite")) {
        const list = chatMedias.get(entry.conversationId) ?? [];
        list.push({
          request: {
            kind: entry.payload.kind,
            key: entry.key,
            body: entry.payload.body,
            text: entry.payload.text,
            mentions: [...entry.payload.mentions],
            replyId: entry.payload.replyId,
            sentAt: entry.payload.sentAt,
            images: entry.payload.images.map(img => ({
              previewUri: img.previewUri,
              contentType: img.contentType as "image/jpeg" | "image/png" | "image/webp" | "image/gif",
              input: {
                path: img.path,
                ...(img.width ? { width: img.width } : {}),
                ...(img.height ? { height: img.height } : {}),
              },
            })),
          },
          createdAt: entry.createdAt,
          state: "failed",
          reason: entry.reason,
          retryable: entry.retryable,
          invalidState: entry.invalidState,
          dispatched: entry.dispatched,
        });
        chatMedias.set(entry.conversationId, list);
      }
    }
    for (const [id, list] of dms) {
      dmRows.set(id, list);
    }
    for (const [id, list] of chatTexts) textOutbox.restore(id, list);
    for (const [id, list] of chatMedias) mediaOutbox.restore(id, list, client, readBytes, describe);
    if (dms.size) notifyDm();
  }

  return {
    outbox,
    mediaOutbox,
    dmOutbox,
    restoreOutbox,
    clearPersistedOutbox: async () => {
      outbox.clearAll();
      await persistence?.clearAll();
    },
    read,
    readByChatId,
    write,
    clear: key => {
      if (key && drafts.delete(key)) notify();
    },
    adopt: (from, to) => {
      if (!to || !from || from === to) return read(to ?? from);
      const provisional = read(from);
      const chosen = provisional.text !== "" || provisional.mentions.length > 0
        ? provisional
        : read(to);
      const removed = drafts.delete(from);
      const updated = setEntry(to, chosen);
      if (removed || updated) notify();
      return read(to);
    },
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
