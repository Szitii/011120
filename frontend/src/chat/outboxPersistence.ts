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
};

export type OutboxFileCheck = (uri: string) => Promise<boolean>;

export const MISSING_ATTACHMENT_REASON = "本地文件已失效，请重新选择";
export const RESTORED_FAILED_REASON = "上次未能确认发送，轻触重试或删除。";

export function outboxStorageKey(ownerId: string): string {
  return `companion:outbox:v1:${ownerId}`;
}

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
  for (const entry of entries) {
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

export function createOutboxPersistence(
  storage: OutboxStorage,
  ownerId: string,
  fileExists: OutboxFileCheck,
  onWriteFailure?: () => void,
) {
  const storageKey = outboxStorageKey(ownerId);
  let reportedFailure = false;
  function reportFailure() {
    if (reportedFailure) return;
    reportedFailure = true;
    onWriteFailure?.();
  }

  async function readRaw(): Promise<PersistedOutboxEntry[]> {
    try { return await readSnapshot(); }
    catch (error) { reportFailure(); throw error; }
  }

  async function readSnapshot(): Promise<PersistedOutboxEntry[]> {
    // All conversations share one snapshot. Only a missing key means an empty queue.
    const raw = await storage.getItem(storageKey).catch(() => storage.getItem(storageKey));
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Invalid outbox snapshot");
    const valid: PersistedOutboxEntry[] = [];
    for (const item of parsed) {
      const entry = parseEntry(item);
      if (entry) valid.push(entry);
    }
    return valid;
  }

  async function writeRaw(entries: readonly PersistedOutboxEntry[]): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (entries.length === 0) await storage.removeItem(storageKey);
        else await storage.setItem(storageKey, JSON.stringify(entries));
        reportedFailure = false;
        return;
      } catch (error) {
        if (attempt === 1) { reportFailure(); throw error; }
      }
    }
  }

  return {
    async loadRestored(): Promise<RestoredOutboxEntry[]> {
      return enqueueWork(storageKey, async () => {
        const raw = await readRaw();
        if (!raw.length) return [];
        const restored = await restorePersistedOutboxEntries(raw, fileExists);
        await writeRaw(restored).catch(() => undefined);
        return restored;
      });
    },
    saveConversation(channel: OutboxChannel, conversationId: string, entries: readonly PersistedOutboxEntry[],
      replaceKeys?: ReadonlySet<string>) {
      return enqueueWork(storageKey, async () => {
        const existing = await readRaw();
        const kept = existing.filter(item => item.channel !== channel || item.conversationId !== conversationId
          || (replaceKeys && !replaceKeys.has(item.key)));
        await writeRaw([...kept, ...entries]);
      });
    },
    upsertDm(entry: PersistedOutboxEntry) {
      return enqueueWork(storageKey, async () => {
        const existing = await readRaw();
        const kept = existing.filter(item => item.channel !== "dm" ||
          item.conversationId !== entry.conversationId || item.key !== entry.key);
        await writeRaw([entry, ...kept]);
      });
    },
    removeEntry(channel: OutboxChannel, conversationId: string, key: string) {
      return enqueueWork(storageKey, async () => {
        const existing = await readRaw();
        const next = existing.filter(
          item => !(item.channel === channel && item.conversationId === conversationId && item.key === key),
        );
        await writeRaw(next);
      });
    },
    clearConversation(channel: OutboxChannel, conversationId: string) {
      return enqueueWork(storageKey, async () => {
        const existing = await readRaw();
        const next = existing.filter(
          item => !(item.channel === channel && item.conversationId === conversationId),
        );
        await writeRaw(next);
      });
    },
    clearChannel(channel: OutboxChannel) {
      return enqueueWork(storageKey, async () => {
        const existing = await readRaw();
        const next = existing.filter(item => item.channel !== channel);
        await writeRaw(next);
      });
    },
    clearAll() {
      return enqueueWork(storageKey, () => writeRaw([]));
    },
  };
}

export type OutboxPersistence = ReturnType<typeof createOutboxPersistence>;
