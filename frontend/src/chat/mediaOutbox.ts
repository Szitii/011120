import type { ChatMessage, ChatSendResult, ChatVoiceInput } from "../../../contracts/chat.ts";
import type { ChatClient } from "./client.ts";
import { discardChatImages, stageChatImages, type ChatImageDraft } from "./chat-images.ts";
import { isConnectionError } from "../state/connection-status.ts";
import { CLOCK_SLACK_MS } from "./textOutbox.ts";

export type MediaRequest =
  | { kind: "voice"; key: string; input: ChatVoiceInput }
  | { kind: "message" | "favorite"; key: string; body: string; text: string;
      mentions: string[]; images: ChatImageDraft[]; replyId?: string; sentAt: string };
export type MediaRow = {
  request: MediaRequest;
  state: "sending" | "failed";
  createdAt?: string;
  reason?: string;
  retryable?: boolean;
  invalidState?: boolean;
  dispatched?: boolean;
  /** No answer came: it may have been sent all the same. */
  unsure?: true;
};
type Task = {
  row: MediaRow;
  client: ChatClient;
  readBytes: (uri: string) => Promise<ArrayBuffer>;
  describe: (error: unknown) => string;
  dispatched: boolean;
  previewTaken?: boolean;
  promise?: Promise<ChatSendResult>;
};

/** A recording ends by itself at this length (VoiceComposer.tsx). */
export const MAX_VOICE_MS = 60_000;

// Owned by the signed-in world, so requests can settle while their screen is absent.
export function createMediaOutbox(onChange?: (id: string, rows: readonly MediaRow[]) => void) {
  const tasks = new Map<string, Map<string, Task>>();
  const rows = new Map<string, readonly MediaRow[]>();
  const empty: readonly MediaRow[] = [];
  const list = (id: string) => rows.get(id) ?? empty;
  const previews = new Map<string, (image: ChatImageDraft) => void>();
  /** The server's voice messages that belong to a recording here already. */
  const heard = new Set<string>();
  const listeners = new Set<() => void>();
  const receipts = new Set<(id: string, result: ChatSendResult) => void>();
  function notify(id: string, persist = true) {
    const batch = tasks.get(id);
    if (batch?.size) rows.set(id, Array.from(batch.values(), task => task.row).reverse());
    else { tasks.delete(id); rows.delete(id); }
    if (persist) onChange?.(id, list(id));
    for (const listener of listeners) listener();
  }
  function release(task: Task) {
    const request = task.row.request;
    if (request.kind === "voice" || task.previewTaken) return;
    // After dispatch, a lost response may represent a successful message. Never delete its media.
    if (task.dispatched) request.images.forEach(image => image.revokePreview?.());
    else void discardChatImages(task.client.imageStorage, request.images);
  }
  function run(id: string, task: Task): Promise<ChatSendResult> {
    if (task.promise) return task.promise;
    const createdAt = task.row.createdAt ?? (task.row.request.kind === "voice" ? undefined : task.row.request.sentAt || undefined);
    task.row = { request: task.row.request, state: "sending", ...(createdAt ? { createdAt } : {}) };
    const current = () => tasks.get(id)?.get(task.row.request.key) === task;
    const execute = async () => {
      const request = task.row.request;
      const invalidReply = () => request.kind !== "voice" && request.replyId &&
        (task.client.isMessageRecalled?.(request.replyId) || task.client.isShareUnavailable?.(request.replyId));
      try {
        if (!current()) throw new Error("发送已取消。");
        let result: ChatSendResult;
        if (request.kind === "voice") {
          if (!task.client.sendVoice) throw new Error("语音暂不可用。");
          task.dispatched = true;
          result = await task.client.sendVoice(id, request.input, request.key);
        } else {
          if (!task.client.imageStorage) throw new Error("图片暂不可用。");
          if (invalidReply()) throw new Error("引用已失效。");
          const images = await stageChatImages(task.client.imageStorage, request.images, task.readBytes, current);
          if (!current()) throw new Error("发送已取消。");
          if (invalidReply()) throw new Error("引用已失效。");
          task.dispatched = true;
          result = await task.client.sendMessage(id, request.body, request.mentions, request.key, images);
        }
        if (current()) {
          if (request.kind === "voice" && result.message?.id) heard.add(result.message.id);
          tasks.get(id)?.delete(request.key);
          // A visible conversation can keep its local sticker until the screen closes.
          const take = previews.get(id);
          if (take && request.kind === "favorite" && result.message.status === "SENT"
              && result.message.images?.[0]?.path === request.images[0].input.path) {
            take(request.images[0]);
            task.previewTaken = true;
          }
          for (const listener of receipts) listener(id, result);
          notify(id);
        }
        return result;
      } catch (error) {
        if (current()) {
          const code = (error as { code?: string } | null)?.code;
          const expired = invalidReply();
          task.row = { request, state: "failed",
            ...(createdAt ? { createdAt } : {}),
            dispatched: task.dispatched,
            invalidState: code === "INVALID_STATE",
            ...(isConnectionError(error) ? { unsure: true } : {}),
            retryable: !expired && code !== "VOICE_LIMIT" && code !== "VOICE_NOT_UNDERSTOOD" && code !== "CONTENT_NOT_ALLOWED",
            reason: expired ? "引用已失效，请移除此消息后重新编辑。"
              : !task.dispatched ? "图片上传失败，请重试或重新选择。一直不行，可能是图片总量满了，要先删掉带图的动态或整段聊天。" : task.describe(error) };
          notify(id);
        }
        throw error;
      } finally {
        task.promise = undefined;
        if (!current()) release(task);
      }
    };
    // Assign before transport starts, protecting against synchronous subscribers and double taps.
    task.promise = Promise.resolve().then(execute);
    notify(id);
    return task.promise;
  }
  function clear(id: string, key?: string) {
    const batch = tasks.get(id);
    if (!batch) return;
    for (const [k, task] of batch) {
      if (key !== undefined && key !== k) continue;
      batch.delete(k);
      if (!task.promise) release(task);
    }
    notify(id);
  }
  return {
    onFavoritePreview(id: string, take: (image: ChatImageDraft) => void) {
      previews.set(id, take);
      return () => { if (previews.get(id) === take) previews.delete(id); };
    },
    list,
    read: (id: string) => list(id)[0],
    latestAt(id: string) {
      let latestIso: string | undefined;
      let latestMs = -Infinity;
      for (const row of list(id)) {
        const candidate = row.createdAt ?? (row.request.kind !== "voice" ? row.request.sentAt : undefined);
        if (!candidate) continue;
        const ms = Date.parse(candidate);
        if (Number.isFinite(ms) && ms > latestMs) {
          latestMs = ms;
          latestIso = candidate;
        }
      }
      return latestIso;
    },
    hasUnsent: () => tasks.size > 0,
    send(id: string, request: MediaRequest, client: ChatClient,
      readBytes: Task["readBytes"], describe: Task["describe"]) {
      const batch = tasks.get(id) ?? new Map<string, Task>();
      const existing = batch.get(request.key);
      if (existing) {
        if (existing.row.request.key === request.key && existing.row.retryable !== false) return run(id, existing);
        return Promise.reject(new Error("请先处理上一条附件消息。"));
      }
      const createdAt = request.kind === "voice"
        ? new Date().toISOString()
        : (request.sentAt || new Date().toISOString());
      const task: Task = { row: { request, state: "sending", createdAt }, client, readBytes, describe, dispatched: false };
      batch.set(request.key, task);
      tasks.set(id, batch);
      return run(id, task);
    },
    retry(id: string, key: string) {
      const task = tasks.get(id)?.get(key);
      return task?.row.request.key === key && task.row.retryable !== false ? run(id, task) : Promise.reject(new Error("待发送消息已变化。"));
    },
    reconcile(id: string, messages: readonly ChatMessage[]) {
      for (const [key, task] of tasks.get(id) ?? []) {
        if ((!task.dispatched && !task.row.unsure) || task.row.state !== "failed") continue;
        if (task.row.request.kind === "voice") {
          if (!task.row.unsure) continue;
          // Asking again could have it recognised, and counted, twice. Its length in milliseconds is as good as a name,
          // except the longest one's, which they all share.
          const { durationMs } = task.row.request.input, since = Date.parse(task.row.createdAt ?? "") - CLOCK_SLACK_MS;
          const found = durationMs < MAX_VOICE_MS && messages.find(m => m.companionId === null && m.audio?.durationMs === durationMs
            && !heard.has(m.id) && Date.parse(m.sentAt) >= since);
          if (!found) continue;
          heard.add(found.id);
          clear(id, key);
          continue;
        }
        const { images } = task.row.request;
        if (images.length && messages.some(m => m.status === "SENT" && m.companionId === null
          && m.images?.length === images.length && images.every((image, i) => image.input.path === m.images?.[i].path))) {
          clear(id, key);
        }
      }
    },
    clear,
    restore(
      id: string,
      restoredRows: readonly MediaRow[],
      client: ChatClient,
      readBytes: Task["readBytes"],
      describe: Task["describe"],
    ) {
      if (!restoredRows.length) return;
      const batch = tasks.get(id) ?? new Map<string, Task>();
      let changed = false;
      for (const row of restoredRows) {
        if (batch.has(row.request.key)) continue;
        batch.set(row.request.key, {
          row: { ...row, state: "failed" },
          client,
          readBytes,
          describe,
          dispatched: Boolean(row.dispatched),
        });
        changed = true;
      }
      if (changed) {
        tasks.set(id, batch);
        notify(id, false);
      }
    },
    clearAll() { for (const id of tasks.keys()) clear(id); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    onSent(listener: (id: string, result: ChatSendResult) => void) {
      receipts.add(listener); return () => { receipts.delete(listener); };
    },
  };
}
