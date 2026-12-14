import { createMediaOutbox } from "./mediaOutbox.ts";
import { createTextOutbox } from "./textOutbox.ts";

export type ChatDraft = {
  text: string;
  mentions: string[];
};

/**
 * In-memory drafts for chat composer input. One store lives inside the signed-in
 * world scope, so signing out (or switching accounts) drops every draft with the
 * component tree. Nothing here touches AsyncStorage.
 */
export interface ChatDraftStore {
  outbox: ReturnType<typeof createTextOutbox>;
  mediaOutbox: ReturnType<typeof createMediaOutbox>;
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

export function createChatDraftStore(): ChatDraftStore {
  const drafts = new Map<string, ChatDraft>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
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

  const textOutbox = createTextOutbox();
  const mediaOutbox = createMediaOutbox();
  const outbox: ChatDraftStore["outbox"] = {
    ...textOutbox,
    hasUnsent: () => textOutbox.hasUnsent() || mediaOutbox.hasUnsent(),
    status: id => textOutbox.status(id) ?? (mediaOutbox.list(id).some(row => row.state === "failed") ? "发送失败"
      : mediaOutbox.read(id) ? "发送中" : undefined),
    clear(id) { textOutbox.clear(id); mediaOutbox.clear(id); },
    clearAll() { textOutbox.clearAll(); mediaOutbox.clearAll(); },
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
  return {
    outbox,
    mediaOutbox,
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
