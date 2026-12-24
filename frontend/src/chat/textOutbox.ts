import type { ChatSendResult } from "../../../contracts/chat.ts";

export type TextEnvelope = {
  key: string;
  body: string;
  text: string;
  mentions: string[];
  replyId?: string;
  createdAt?: string;
};
export type TextOutboxRow = TextEnvelope & (
  | { state: "queued" | "sending" }
  | { state: "failed"; reason: string; /** The content rules do not allow it: sending the same words again is pointless. */ refused?: true }
);
type Row = TextOutboxRow;
type Send = (message: TextEnvelope) => Promise<ChatSendResult>;
const empty: readonly Row[] = [];

// One instance per signed-in world. No screen references are retained by pending work.
export function createTextOutbox(onChange?: (id: string, rows: readonly Row[]) => void) {
  const chats = new Map<string, readonly Row[]>();
  const listeners = new Set<() => void>();
  const receipts = new Set<(id: string, result: ChatSendResult) => void>();
  const read = (id: string) => chats.get(id) ?? empty;
  function write(id: string, rows: readonly Row[], persist = true) {
    if (rows.length) chats.set(id, rows);
    else chats.delete(id);
    if (persist) onChange?.(id, rows);
    for (const listener of listeners) listener();
  }
  async function drain(id: string, send: Send, describe: (err: unknown) => string) {
    if (read(id).some(row => row.state === "sending")) return;
    const next = read(id).find(row => row.state === "queued");
    if (!next) return;
    const current: Row = { ...next, state: "sending" };
    write(id, read(id).map(row => row === next ? current : row));
    try {
      let result: ChatSendResult;
      try {
        result = await send(current);
      } catch (err) {
        if (read(id).includes(current)) {
          const refused = (err as { code?: string } | null)?.code === "CONTENT_NOT_ALLOWED";
          const failed: Row = { ...current, state: "failed", reason: describe(err), ...(refused ? { refused } : {}) };
          write(id, read(id).map(row => row === current ? failed : row));
        }
        return;
      }
      if (!read(id).includes(current)) return;
      write(id, read(id).filter(row => row !== current));
      for (const notify of receipts) notify(id, result);
    } finally {
      if (read(id).some(row => row.state === "queued")) void drain(id, send, describe);
    }
  }
  function enqueue(id: string, item: TextEnvelope, send: Send, describe: (err: unknown) => string) {
    if (read(id).some(row => row.key === item.key)) return;
    const createdAt = item.createdAt ?? new Date().toISOString();
    write(id, [...read(id), { ...item, createdAt, mentions: [...item.mentions], state: "queued" }]);
    void drain(id, send, describe);
  }
  function removeFailed(id: string, key: string) {
    const row = read(id).find(entry => entry.key === key && entry.state === "failed");
    if (row) write(id, read(id).filter(entry => entry !== row));
    return row;
  }
  function restore(id: string, restoredRows: readonly Row[]) {
    if (!restoredRows.length) return;
    const existing = read(id);
    const seen = new Set(existing.map(row => row.key));
    const merged = [
      ...existing,
      ...restoredRows
        .filter(row => !seen.has(row.key))
        .map(row => ({
          ...row,
          mentions: [...row.mentions],
          state: "failed" as const,
          reason: row.state === "failed" ? row.reason : "上次未能确认发送，轻触重试或删除。",
        })),
    ];
    if (merged.length !== existing.length) write(id, merged, false);
  }
  return {
    read, enqueue, removeFailed, restore,
    hasUnsent: () => chats.size > 0,
    status(id: string) {
      const rows = read(id);
      if (rows.some(row => row.state === "failed")) return "发送失败";
      return rows.length ? "发送中" : undefined;
    },
    latestAt(id: string) {
      let latestIso: string | undefined;
      let latestMs = -Infinity;
      for (const row of read(id)) {
        if (!row.createdAt) continue;
        const ms = Date.parse(row.createdAt);
        if (Number.isFinite(ms) && ms > latestMs) {
          latestMs = ms;
          latestIso = row.createdAt;
        }
      }
      return latestIso;
    },
    clearAll() { chats.clear(); },
    clear(id: string) { if (chats.has(id)) write(id, empty); },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onSent(listener: (id: string, result: ChatSendResult) => void) {
      receipts.add(listener);
      return () => { receipts.delete(listener); };
    },
  };
}
