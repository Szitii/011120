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
  state: "queued" | "sending" | "failed";
  reason: string;
  /** The content rules do not allow it: the words go back into the box. */
  refused?: true;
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
    /** The first message to a person made the conversation `to`: what waited under `from` belongs to it, whichever name is used. */
    adopt(from: string, to: string): void;
    subscribe(listener: () => void): () => void;
  };
  restoreOutbox(
    client: ChatClient,
    readBytes: (uri: string) => Promise<ArrayBuffer>,
    describe: (error: unknown) => string,
  ): Promise<void>;
  clearPersistedOutbox(): Promise<void>;
  /** Store what was typed now, instead of a moment after the last key: the app leaves the screen. */
  saveDrafts(): Promise<void>;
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
const DRAFT_SAVE_MS = 500;
/** What is typed and not sent, all chats of an account. auth/account-data.ts erases it at sign-out. */
export const draftsStorageKey = (ownerId: string) => `chat:drafts:v1:${encodeURIComponent(ownerId)}`;

function parseDrafts(raw: string | null, ownerId: string): [string, ChatDraft][] {
  try {
    const stored: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(stored) ? stored.filter(entry => Array.isArray(entry) && typeof entry[0] === "string" && entry[0].startsWith(`${ownerId}|`)
      && typeof entry[1]?.text === "string" && Array.isArray(entry[1].mentions) && entry[1].mentions.every((id: unknown) => typeof id === "string")) : [];
  } catch {
    return [];
  }
}

export function chatDraftKey(
  accountId: string | undefined,
  target: { chatId?: string; companionId?: string; dmId?: string; recipientId?: string; support?: true },
): string | undefined {
  if (!accountId) return undefined;
  if (target.chatId) return `${accountId}|chat|${target.chatId}`;
  if (target.companionId) return `${accountId}|companion|${target.companionId}`;
  if (target.dmId) return `${accountId}|dm|${target.dmId}`;
  if (target.recipientId) return `${accountId}|dm-to|${target.recipientId}`;
  if (target.support) return `${accountId}|support`;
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
        unsure: row.state === "failed" ? row.unsure : undefined,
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
          unsure: row.unsure,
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
          unsure: row.unsure,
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

  const { ownerId, storage, signal } = options ?? {};
  // Until the stored drafts are read: what was written here since is newer than they are.
  let written: Set<string> | undefined = new Set();
  let draftsRead: Promise<void> | undefined;
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  let draftSaves = Promise.resolve();
  let unsaved = false;

  function readDrafts(): Promise<void> {
    if (!ownerId || !storage) return Promise.resolve();
    return draftsRead ??= storage.getItem(draftsStorageKey(ownerId)).then(raw => {
      if (signal?.aborted) return;
      const restored = parseDrafts(raw, ownerId).filter(([key, draft]) => !written?.has(key) && setEntry(key, draft));
      written = undefined;
      if (restored.length) notify();
    }, error => { draftsRead = undefined; throw error; });
  }

  function saveDrafts(): Promise<void> {
    clearTimeout(draftTimer);
    draftTimer = undefined;
    if (!ownerId || !storage || !unsaved) return draftSaves;
    return draftSaves = draftSaves.then(async () => {
      // Stored drafts that could not be read are not written over; the next change tries again.
      await readDrafts();
      if (signal?.aborted || !unsaved) return;
      unsaved = false;
      const key = draftsStorageKey(ownerId);
      await (drafts.size ? storage.setItem(key, JSON.stringify([...drafts])) : storage.removeItem(key));
    }).catch(() => { unsaved = true; });
  }

  function changed(...keys: string[]) {
    for (const key of keys) written?.add(key);
    unsaved = true;
    if (ownerId && storage && !signal?.aborted) draftTimer ??= setTimeout(() => void saveDrafts(), DRAFT_SAVE_MS);
    notify();
  }

  const write = (key: string | undefined, draft: ChatDraft) => {
    if (key && setEntry(key, draft)) changed(key);
  };
  const clear = (key: string | undefined) => {
    if (key && (drafts.delete(key) || written)) changed(key);
  };
  void readDrafts().catch(() => undefined);

  const textOutbox = createTextOutbox(id => persistChat(id));
  const mediaOutbox = createMediaOutbox(id => persistChat(id));
  const emptyDm: readonly DmOutboxRow[] = [];
  const dmNames = new Map<string, string>();
  const dmId = (id: string) => dmNames.get(id) ?? id;
  const dmOutbox: ChatDraftStore["dmOutbox"] = {
    list: id => dmRows.get(dmId(id)) ?? emptyDm,
    upsert(name, row) {
      const id = dmId(name);
      const current = dmRows.get(id) ?? emptyDm;
      const next = [row, ...current.filter(item => item.key !== row.key)];
      dmRows.set(id, next);
      persistDm(id, row);
      notifyDm();
    },
    remove(name, key) {
      const id = dmId(name);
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
    clear(name) {
      const id = dmId(name);
      restoring?.cleared.add(id);
      void persistence?.clearConversation("dm", id).catch(() => undefined);
      if (dmRows.delete(id)) notifyDm();
    },
    adopt(from, to) {
      if (from === to || dmNames.get(from) === to) return;
      const rows = dmRows.get(from) ?? emptyDm;
      for (const row of rows) dmOutbox.remove(from, row.key);
      dmNames.set(from, to);
      for (const row of [...rows].reverse()) dmOutbox.upsert(to, row);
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
      clear(chatDraftKey(ownerId, { chatId: id }));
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
        const from = entry.conversationId, id = dmId(from);
        if ([from, id].some(name => changes.cleared.has(name) || changes.removed.get(name)?.has(entry.key))) continue;
        const list = dms.get(id) ?? [...dmOutbox.list(id)];
        if (list.some(row => row.key === entry.key)) continue;
        const row: DmOutboxRow = {
          key: entry.key,
          body: entry.payload.body,
          share: entry.payload.share,
          recipientId: entry.payload.recipientId,
          createdAt: entry.createdAt,
          state: "failed",
          reason: entry.reason,
        };
        list.push(row);
        dms.set(id, list);
        if (id !== from) {
          persistDm(id, row);
          void persistence.removeEntry("dm", from, entry.key).catch(() => undefined);
        }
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
          unsure: entry.unsure,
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
          unsure: entry.unsure,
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
          unsure: entry.unsure,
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
    clear,
    saveDrafts,
    adopt: (from, to) => {
      if (!to || !from || from === to) return read(to ?? from);
      const provisional = read(from);
      const chosen = provisional.text !== "" || provisional.mentions.length > 0
        ? provisional
        : read(to);
      const removed = drafts.delete(from);
      const updated = setEntry(to, chosen);
      if (removed || updated) changed(from, to);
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
