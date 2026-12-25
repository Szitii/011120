import type { ChatVoiceInput } from "../../../contracts/chat.ts";
import type { CommunityShareTarget } from "../community/share-message.ts";

export type OutboxChannel = "chat" | "dm";

export type PersistedImageDraft = {
  previewUri: string;
  width?: number;
  height?: number;
  path: string;
  contentType: string;
};

export type PersistedOutboxPayload =
  | {
      kind: "text";
      body: string;
      text: string;
      mentions: string[];
      replyId?: string;
    }
  | {
      kind: "message" | "favorite";
      body: string;
      text: string;
      mentions: string[];
      replyId?: string;
      sentAt: string;
      images: PersistedImageDraft[];
    }
  | {
      kind: "voice";
      input: ChatVoiceInput;
    }
  | {
      kind: "dm";
      body: string;
      share?: CommunityShareTarget;
      recipientId?: string;
    };

export type PersistedOutboxEntry = {
  key: string;
  channel: OutboxChannel;
  conversationId: string;
  createdAt: string;
  state: "queued" | "sending" | "failed";
  reason?: string;
  dispatched?: boolean;
  retryable?: boolean;
  invalidState?: boolean;
  /** No answer came: it may have been sent all the same. */
  unsure?: true;
  payload: PersistedOutboxPayload;
};

export type RestoredOutboxEntry = PersistedOutboxEntry & {
  state: "failed";
  retryable: boolean;
  fileMissing?: boolean;
  reason: string;
};

export type OutboxStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
};

export type OutboxFileCheck = (uri: string) => Promise<boolean>;

export const MISSING_ATTACHMENT_REASON = "本地文件已失效，请重新选择";
export const RESTORED_FAILED_REASON = "上次未能确认发送，轻触重试或删除。";

/** Where the first version kept every unsent message of an account, all in one value. */
export function outboxStorageKey(ownerId: string): string {
  return `companion:outbox:v1:${ownerId}`;
}

// Android cannot read back a value over about 2 MB, and one damaged value is lost whole. So every
// message has its own key: a long voice message that cannot be stored takes no other message with it.
const accountPrefix = (ownerId: string) => `companion:outbox:v2:${encodeURIComponent(ownerId)}:`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function parseEntry(value: unknown): PersistedOutboxEntry | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.key !== "string" ||
    (value.channel !== "chat" && value.channel !== "dm") ||
    typeof value.conversationId !== "string" ||
    !isRecord(value.payload) ||
    typeof value.payload.kind !== "string"
  ) {
    return undefined;
  }
  const payload = value.payload;
  if ((value.channel === "dm") !== (payload.kind === "dm")) return undefined;
  if (payload.kind === "text") {
    if (typeof payload.body !== "string" || typeof payload.text !== "string" || !Array.isArray(payload.mentions)) {
      return undefined;
    }
  } else if (payload.kind === "message" || payload.kind === "favorite") {
    if (
      typeof payload.body !== "string" ||
      typeof payload.text !== "string" ||
      !Array.isArray(payload.mentions) ||
      typeof payload.sentAt !== "string" ||
      !Array.isArray(payload.images) ||
      !payload.images.every(image => isRecord(image) && typeof image.previewUri === "string" &&
        typeof image.path === "string" && typeof image.contentType === "string")
    ) {
      return undefined;
    }
  } else if (payload.kind === "voice") {
    if (!isRecord(payload.input) || typeof payload.input.audio !== "string") {
      return undefined;
    }
  } else if (payload.kind === "dm") {
    if (typeof payload.body !== "string") return undefined;
  } else {
    return undefined;
  }
  return value as PersistedOutboxEntry;
}

/**
 * Restore persisted entries after a cold restart or re-login.
 * Never auto-sends on startup: every restored entry becomes `state: "failed"`.
 * Missing attachment files downgrade safely to non-retryable with a clear Chinese hint.
 */
export async function restorePersistedOutboxEntries(
  entries: readonly PersistedOutboxEntry[],
  fileExists: OutboxFileCheck,
): Promise<RestoredOutboxEntry[]> {
  const restored: RestoredOutboxEntry[] = [];
  for (const stored of entries) {
    // The app was closed while it waited for the answer.
    const entry = stored.state === "sending" ? { ...stored, unsure: true as const } : stored;
    let fileMissing = false;
    if (entry.payload.kind === "message" || entry.payload.kind === "favorite") {
      for (const image of entry.payload.images) {
        const ok = await fileExists(image.previewUri).catch(() => false);
        if (!ok) {
          fileMissing = true;
          break;
        }
      }
    } else if (entry.payload.kind === "voice") {
      if (!entry.payload.input.audio) fileMissing = true;
    }

    if (fileMissing) {
      restored.push({
        ...entry,
        state: "failed",
        retryable: false,
        fileMissing: true,
        reason: MISSING_ATTACHMENT_REASON,
      });
    } else {
      restored.push({
        ...entry,
        state: "failed",
        retryable: entry.retryable !== false,
        reason: typeof entry.reason === "string" && entry.reason.trim() ? entry.reason : RESTORED_FAILED_REASON,
      });
    }
  }
  return restored;
}

const queues = new Map<string, Promise<unknown>>();
function enqueueWork<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(work, work);
  queues.set(key, next);
  const release = () => { if (queues.get(key) === next) queues.delete(key); };
  void next.then(release, release);
  return next;
}

const twice = <T>(work: () => Promise<T>) => work().catch(work);

function decodeRow(raw: string): PersistedOutboxEntry | undefined {
  try { return parseEntry(JSON.parse(raw)); }
  catch { return undefined; }
}

export function createOutboxPersistence(
  storage: OutboxStorage,
  ownerId: string,
  fileExists: OutboxFileCheck,
  onWriteFailure?: () => void,
  signal?: AbortSignal,
) {
  const legacyKey = outboxStorageKey(ownerId);
  const prefix = accountPrefix(ownerId);
  const conversationPrefix = (channel: OutboxChannel, id: string) => `${prefix}${channel}:${encodeURIComponent(id)}:`;
  const rowKey = (entry: PersistedOutboxEntry) =>
    conversationPrefix(entry.channel, entry.conversationId) + encodeURIComponent(entry.key);
  let reportedFailure = false;
  let legacyMoved = false;
  let complete = false;

  function run<T>(work: () => Promise<T>): Promise<T> {
    return enqueueWork(prefix, async () => {
      // Signing out erases these keys. A send that settles later must not write them again.
      if (signal?.aborted) throw new Error("Account session changed.");
      try {
        const result = await work();
        reportedFailure = false;
        return result;
      } catch (error) {
        if (!reportedFailure) onWriteFailure?.();
        reportedFailure = true;
        throw error;
      }
    });
  }

  const stored = async (under: string) => (await twice(() => storage.getAllKeys())).filter(key => key.startsWith(under));

  // Every step is tried, so that one failure does not keep the others from the disk.
  async function all(steps: (() => Promise<void>)[]) {
    const errors: unknown[] = [];
    for (const step of steps) await twice(step).catch(error => { errors.push(error); });
    if (errors.length) throw errors[0];
  }
  const write = (entry: PersistedOutboxEntry) => () => storage.setItem(rowKey(entry), JSON.stringify(entry));
  const erase = (key: string) => () => storage.removeItem(key);

  /** False while the old value cannot be read or copied: it stays as it is, and new messages are stored without it. */
  async function moveLegacy(): Promise<boolean> {
    if (legacyMoved) return true;
    let raw: string | null;
    try { raw = await twice(() => storage.getItem(legacyKey)); }
    catch { return false; }
    let rows: unknown;
    try { rows = raw === null ? undefined : JSON.parse(raw); }
    catch { rows = undefined; }
    if (Array.isArray(rows)) {
      const entries = rows.flatMap(row => parseEntry(row) ?? []);
      try {
        await all(entries.map(write));
        await twice(erase(legacyKey));
      } catch {
        // All or nothing, or a message sent meanwhile would come back from the old copy.
        await all(entries.map(entry => erase(rowKey(entry)))).catch(() => undefined);
        return false;
      }
    }
    legacyMoved = true;
    return true;
  }

  return {
    /** True once every stored message has been read. Until then a caller only knows part of a conversation. */
    isComplete: () => complete,
    loadRestored(): Promise<RestoredOutboxEntry[]> {
      return run(async () => {
        complete = await moveLegacy();
        const rows: PersistedOutboxEntry[] = [];
        for (const key of await stored(prefix)) {
          let raw: string | null;
          try { raw = await twice(() => storage.getItem(key)); }
          catch { complete = false; continue; }
          if (raw === null) continue;
          const entry = decodeRow(raw);
          if (entry) rows.push(entry);
          else await erase(key)().catch(() => undefined);
        }
        // Chats queue oldest first; private messages list newest first.
        const at = (entry: PersistedOutboxEntry) => Date.parse(entry.createdAt) || 0;
        return restorePersistedOutboxEntries([
          ...rows.filter(row => row.channel === "chat").sort((a, b) => at(a) - at(b)),
          ...rows.filter(row => row.channel === "dm").sort((a, b) => at(b) - at(a)),
        ], fileExists);
      });
    },
    saveConversation(channel: OutboxChannel, conversationId: string, entries: readonly PersistedOutboxEntry[],
      replaceKeys?: ReadonlySet<string>) {
      return run(async () => {
        await moveLegacy();
        const under = conversationPrefix(channel, conversationId);
        const kept = new Set(entries.map(rowKey));
        await all([async () => {
          const gone = (await stored(under)).filter(key => !kept.has(key)
            && (!replaceKeys || replaceKeys.has(decodeURIComponent(key.slice(under.length)))));
          await all(gone.map(erase));
        }, ...entries.map(write)]);
      });
    },
    upsertDm(entry: PersistedOutboxEntry) {
      return run(async () => {
        await moveLegacy();
        await all([write(entry)]);
      });
    },
    removeEntry(channel: OutboxChannel, conversationId: string, key: string) {
      return run(async () => {
        await moveLegacy();
        await all([erase(conversationPrefix(channel, conversationId) + encodeURIComponent(key))]);
      });
    },
    clearConversation(channel: OutboxChannel, conversationId: string) {
      return run(async () => {
        await moveLegacy();
        await all((await stored(conversationPrefix(channel, conversationId))).map(erase));
      });
    },
    clearAll() {
      return run(async () => {
        await all([erase(legacyKey), async () => { await all((await stored(prefix)).map(erase)); }]);
        legacyMoved = true;
      });
    },
  };
}

export type OutboxPersistence = ReturnType<typeof createOutboxPersistence>;
