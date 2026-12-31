import type { DmConversation, DmList, DmPage, DmSendResult } from "../../../contracts/dms.ts";
import type { DmClient } from "../dms/client.ts";
import type { Chat, ChatMessage, ChatSendResult } from "../../../contracts/chat.ts";
import type { ChatClient } from "./client.ts";

import { projectChatMessage } from "./chat-recall.ts";
import { accessLost, chatSnapshot, dmSnapshot, offlineKey, offlinePages, type LocalStorage as Storage } from "./offline.ts";
import { inboxAccessDenied } from "../api/errors.ts";

// Only IDs are persisted. Local deletion must never call the server's recall/delete APIs.
function deletionIndex(key: string, storage: Storage) {
  const hidden = new Map<string, Set<string>>();
  let ready: Promise<void> | undefined;
  let loaded = false;
  let writes = Promise.resolve();
  function load() {
    return ready ??= storage.getItem(key).then(raw => {
      const entries: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(entries)) throw Error("Invalid local message index");
      for (const pair of entries) {
        if (!Array.isArray(pair) || typeof pair[0] !== "string" || !Array.isArray(pair[1])
          || !pair[1].every(id => typeof id === "string")) throw Error("Invalid local message index");
        hidden.set(pair[0], new Set(pair[1]));
      }
      loaded = true;
    }).catch(error => { ready = undefined; throw error; });
  }
  const visible = <T extends { id: string }>(id: string, items: readonly T[]) =>
    items.filter(item => !hidden.get(id)?.has(item.id));
  const project = <T extends { id: string; lastMessage: { id: string } | null }>(chat: T) => chat.lastMessage && hidden.get(chat.id)?.has(chat.lastMessage.id)
    ? { ...chat, lastMessage: null } : chat;
  return {
    load, project, visible, isLoaded: () => loaded,
    deleteLocalMessages(id: string, ids: string[]) {
      const write = writes.then(async () => {
        await load();
        const next = new Set([...(hidden.get(id) ?? []), ...ids]);
        const updated = new Map(hidden).set(id, next);
        await storage.setItem(key, JSON.stringify(Array.from(updated, ([chat, values]) => [chat, [...values]])));
        hidden.set(id, next);
      });
      writes = write.catch(() => undefined);
      return write;
    },
  };
}

export function voiceAvailability(input?: boolean, feature?: boolean) {
  return input ?? feature;
}


export function withLocalMessages(client: ChatClient, owner: string, storage: Storage, signal?: AbortSignal) {
  const { load, project, visible, isLoaded, deleteLocalMessages } =
    deletionIndex("chat:deleted:v1:" + encodeURIComponent(owner), storage);
  // Reuse only known conversations while their authorized history is still in memory.
  const known = new Map<string, Chat>();
  const summaries = new Map<string, Chat>();
  const sanitize = (item: ChatMessage) => projectChatMessage(item, client.isMessageRecalled ?? (() => false), client.isShareUnavailable);
  const pages = offlinePages(storage, offlineKey(owner, "chat"), chatSnapshot, signal);
  const versions = new Map<string, number>();
  let readRevision = 0;
  let readRequest = 0;
  const confirmedReads = new Map<string, {
    revision: number; request: number; head: string | undefined; position: Pick<Chat, "readUpTo" | "unreadCount">;
  }>();
  function reconcileRead(chat: Chat, started: number) {
    const read = confirmedReads.get(chat.id);
    return read && read.revision > started && read.head === chat.lastMessage?.id
      ? { ...chat, ...read.position } : chat;
  }
  let accessRevision = 0;
  async function forget(id: string) {
    versions.set(id, (versions.get(id) ?? 0) + 1);
    known.delete(id);
    summaries.delete(id);
    confirmedReads.delete(id);
    await pages.remove(id);
  }
  function rememberSent(id: string, result: ChatSendResult) {
    void pages.update(id, page => ({ ...page, items: visible(id, [result.message, ...page.items.filter(m => m.id !== result.message.id)]) }));
    return result;
  }
  return {
    ...client,
    summary(id?: string, companionId?: string) {
      if (signal?.aborted) return;
      const chat = id ? summaries.get(id) : companionId ? [...summaries.values()].find(item =>
        item.direct && item.members.some(member => member.companionId === companionId)) : undefined;
      return chat && project(chat.lastMessage ? { ...chat, lastMessage: sanitize(chat.lastMessage) } : chat);
    },
    async directChatId(companionId: string) {
      return (await pages.find(page => page.chat.direct && page.chat.members.some(m => m.companionId === companionId)))?.chat.id;
    },
    async sendMessage(...args: Parameters<ChatClient["sendMessage"]>) {
      return rememberSent(args[0], await client.sendMessage(...args));
    },
    sendVoice: client.sendVoice && (async (...args: Parameters<NonNullable<ChatClient["sendVoice"]>>) =>
      rememberSent(args[0], await client.sendVoice!(...args))),
    async restoreChat(id: string) {
      const [page] = await Promise.all([pages.read(id), load()]);
      if (!page) return;
      return { ...page, items: visible(id, page.items).map(sanitize) };
    },
    async deleteLocalMessages(id: string, ids: string[]) {
      await deleteLocalMessages(id, ids);
      await pages.update(id, page => ({ ...page, items: visible(id, page.items) }));
    },
    async deleteChat(id: string) {
      const result = await client.deleteChat(id);
      await forget(id);
      return result;
    },
    recallMessage: client.recallMessage && (async (id: string, messageId: string) => {
      const result = await client.recallMessage!(id, messageId);
      versions.set(id, (versions.get(id) ?? 0) + 1);
      await pages.update(id, page => ({ ...page, items: page.items.map(item => item.id === messageId ? result.message : item) }));
      return result;
    }),
    cachedChat(id: string) {
      const chat = known.get(id);
      return chat && client.localHistory?.().has(id) ? chat : undefined;
    },
    markRead: client.markRead && (async (id: string, messageId: string) => {
      const scope = accessRevision;
      const version = versions.get(id);
      const request = ++readRequest;
      const updated = await client.markRead!(id, messageId);
      if (signal?.aborted || scope !== accessRevision || version !== versions.get(id)
        || (confirmedReads.get(id)?.request ?? 0) > request) return updated;

      const revision = ++readRevision;
      confirmedReads.set(id, {
        revision, request, head: updated.lastMessage?.id,
        position: { readUpTo: updated.readUpTo, unreadCount: updated.unreadCount },
      });
      const previous = summaries.get(id);
      if (previous) summaries.set(id, reconcileRead(previous, revision - 1));
      void pages.update(id, page => ({ ...page, chat: reconcileRead(page.chat, revision - 1) }));
      return updated;
    }),
    async listChats() {
      const started = accessRevision;
      const readStarted = readRevision;
      const [result] = await Promise.all([client.listChats(), load()]).catch(async error => {
        if (started === accessRevision && inboxAccessDenied(error)) {
          accessRevision++;
          known.clear();
          summaries.clear();
          confirmedReads.clear();
          await pages.clear();
        }
        throw error;
      });
      if (started !== accessRevision || signal?.aborted) throw new Error("会话已更新");
      summaries.clear();
      const items = result.items.map(chat => reconcileRead(chat, readStarted));
      for (const chat of items) {
        summaries.set(chat.id, chat);
        const head = chat.lastMessage;
        // A list refresh can be the only time we learn of a recall on another device.
        if (head?.status === "RECALLED" || head?.share?.available === false) {
          void pages.update(chat.id, page => ({ ...page, items: page.items.map(item =>
            projectChatMessage(item, id => id === head.id && head.status === "RECALLED",
              id => id === head.id && head.share?.available === false)) }));
        }
      }
      return { ...result, items: items.map(project) };
    },
    async getChat(id: string, cursor?: string) {
      const started = accessRevision;
      const readStarted = readRevision;
      const version = versions.get(id);
      const [page] = await Promise.all([client.getChat(id, cursor), load()]).catch(async error => {
        if (accessLost(error)) await forget(id);
        throw error;
      });
      if (started !== accessRevision || version !== versions.get(id) || signal?.aborted) throw new Error("会话已更新");
      const chat = reconcileRead(page.chat, readStarted);
      if (!cursor) {
        summaries.set(id, chat);
        const history = client.localHistory?.();
        for (const key of known.keys()) if (!history?.has(key)) known.delete(key);
        if (history?.has(id)) known.set(id, { ...chat, lastMessage: null, typing: [], recording: [] });
      }
      const result = { ...page, chat: project(chat), items: visible(id, page.items) };
      if (!cursor) void pages.put(id, { ...result, items: result.items.map(sanitize) });
      return result;
    },
    localHistory() {
      const history = new Map<string, ChatMessage[]>();
      if (isLoaded()) client.localHistory?.().forEach((items, id) => history.set(id, visible(id, items)));
      return history;
    },
  };
}

export function withLocalDms(client: DmClient, owner: string, storage: Storage, signal?: AbortSignal) {
  const { load, project, visible, deleteLocalMessages } =
    deletionIndex("dm:deleted:v1:" + encodeURIComponent(owner), storage);
  const pages = offlinePages(storage, offlineKey(owner, "dm"), dmSnapshot, signal);
  // Live previews stay in this session. Only the redacted snapshot reaches disk.
  const warm = new Map<string, DmPage>();
  const people = new Map<string, DmConversation>();
  // Keep only first-page order in this session. Resolve previews through the
  // existing owner-scoped index so a local deletion also affects the next mount.
  const firstPages = new Map<string, { ids: string[]; next: DmList["next"] }>();
  const latestPage = new Map<string, symbol>();
  function cachedList(box: "inbox" | "requests") {
    const page = firstPages.get(box);
    if (!page || signal?.aborted) return;
    const items = page.ids.flatMap(id => {
      const item = people.get(id);
      return item ? [project(item)] : [];
    });
    return { items, next: page.next };
  }
  const lists = new Map<string, Promise<DmList>>();
  function listPage(box: "requests" | "inbox", cursor?: DmList["next"]) {
    const key = JSON.stringify([box, cursor?.at, cursor?.id]);
    const hit = lists.get(key);
    if (hit) return hit;
    const request = client.list(box, cursor ?? undefined).finally(() => {
      if (lists.get(key) === request) lists.delete(key);
    });
    lists.set(key, request);
    return request;
  }
  const readListeners = new Set<() => void>();
  let readRequest = 0;
  const confirmedReads = new Map<string, { request: number; at: number; head: string | undefined; unread: number }>();
  function reconcileUnread(conversation: DmConversation, started: number) {
    const read = confirmedReads.get(conversation.id);
    return read && started < read.at && conversation.lastMessage?.id === read.head
      ? { ...conversation, unread: read.unread } : conversation;
  }
  const revisions = new Map<string, number>();
  // A list or start request can predate a block even before we know its thread ID.
  let epoch = 0;
  let deniedAt = 0;
  const revoked = new Map<string, number>();
  const stale = (id: string, started: number) => signal?.aborted || started < deniedAt || (revoked.get(id) ?? 0) > started;
  function remember(page: DmPage) {
    if (signal?.aborted) return;
    const id = page.conversation.id;
    people.set(id, page.conversation);
    warm.delete(id);
    warm.set(id, { ...page, items: page.items.slice(0, 40) });
    if (warm.size > 32) warm.delete(warm.keys().next().value!);
    void pages.put(id, page);
  }
  function cachedDm(id?: string, recipient?: string) {
    if (signal?.aborted) return;
    const conversation = id ? people.get(id) : recipient ? [...people.values()].find(item => item.other.id === recipient) : undefined;
    if (!conversation) return;
    const page = warm.get(conversation.id);
    const head = conversation.lastMessage;
    const items = page?.items ?? [];
    return { conversation: project(conversation), next: page?.next ?? null,
      items: visible(conversation.id, head ? [head, ...items.filter(m => m.id !== head.id)] : items) };
  }
  async function forget(id: string) {
    revisions.set(id, (revisions.get(id) ?? 0) + 1);
    lists.clear();
    revoked.set(id, ++epoch);
    latestPage.clear();
    people.delete(id);
    confirmedReads.delete(id);
    warm.delete(id);
    await pages.remove(id);
  }
  async function rememberSent(started: number, result: DmSendResult) {
    const { conversation, message } = result;
    if (stale(conversation.id, started)) return result;
    lists.clear();
    latestPage.clear();
    revisions.set(conversation.id, (revisions.get(conversation.id) ?? 0) + 1);
    const saved = warm.has(conversation.id) ? undefined : await pages.read(conversation.id);
    const page = warm.get(conversation.id) ?? saved;
    if (stale(conversation.id, started)) return result;
    const items = [message, ...(page?.items ?? []).filter(m => m.id !== message.id)];
    remember({ conversation: { ...conversation, lastMessage: message }, items: visible(conversation.id, items), next: null });
    return result;
  }
  return {
    ...client,
    cachedDm,
    cachedList,
    subscribeRead(listener: () => void) {
      readListeners.add(listener);
      return () => { readListeners.delete(listener); };
    },
    forgetDm: forget,
    async respond(...args: Parameters<DmClient["respond"]>) {
      const started = epoch;
      const conversation = await client.respond(...args);
      lists.clear();
      firstPages.clear();
      latestPage.clear();
      if (args[1] === "decline") await forget(args[0]);
      else if (!stale(args[0], started)) people.set(args[0], conversation);
      return conversation;
    },
    async markRead(...args: Parameters<DmClient["markRead"]>) {
      const started = epoch;
      const id = args[0];
      const request = ++readRequest;
      const result = await client.markRead(...args);
      if (stale(id, started) || (confirmedReads.get(id)?.request ?? 0) > request) return result;
      const head = result.lastMessage?.id;
      const at = ++epoch;
      confirmedReads.set(id, { request, at, head, unread: result.unread });
      lists.clear();
      const previous = people.get(id);
      if (previous && previous.lastMessage?.id === head) {
        people.set(id, { ...previous, unread: result.unread });
      }
      const page = warm.get(id);
      if (page && page.conversation.lastMessage?.id === head) {
        warm.set(id, { ...page, conversation: { ...page.conversation, unread: result.unread } });
      }
      void pages.update(id, saved => ({
        ...saved,
        conversation: reconcileUnread(saved.conversation, at - 1),
      }));
      readListeners.forEach(listener => listener());
      return result;
    },
    async send(...args: Parameters<DmClient["send"]>) { return rememberSent(epoch, await client.send(...args)); },
    async start(...args: Parameters<DmClient["start"]>) { return rememberSent(epoch, await client.start(...args)); },
    async dmIdFor(recipientId: string) {
      return (await pages.find(page => page.conversation.other.id === recipientId))?.conversation.id;
    },
    async restoreDm(id: string) {
      const [page] = await Promise.all([pages.read(id), load()]);
      if (page) return { ...page, items: visible(id, page.items) };
    },
    async deleteLocalMessages(id: string, ids: string[]) {
      await deleteLocalMessages(id, ids);
      await pages.update(id, page => ({ ...page, items: visible(id, page.items) }));
    },
    async list(...args: Parameters<DmClient["list"]>) {
      const started = epoch;
      const [box, cursor] = args;
      const token = Symbol();
      if (!cursor) latestPage.set(box, token);
      const [page] = await Promise.all([listPage(...args), load()]).catch(async error => {
        if (started >= deniedAt && inboxAccessDenied(error)) {
          deniedAt = ++epoch;
          lists.clear();
          warm.clear();
          people.clear();
          confirmedReads.clear();
          firstPages.clear();
          latestPage.clear();
          await pages.clear();
        }
        throw error;
      });
      const items = page.items.filter(item => !stale(item.id, started)).map(item => reconcileUnread(item, started));
      if (!cursor && latestPage.get(box) === token && !signal?.aborted) {
        firstPages.set(box, { ids: items.map(item => item.id), next: page.next });
      }
      for (const item of items) {
        if (cursor ? !people.has(item.id) : latestPage.get(box) === token) people.set(item.id, item);
      }
      return { ...page, items: items.map(project) };
    },
    async read(...args: Parameters<DmClient["read"]>) {
      const started = epoch;
      const revision = revisions.get(args[0]);
      const [page] = await Promise.all([client.read(...args), load()]).catch(async error => {
        if (accessLost(error) && revision === revisions.get(args[0])) await forget(args[0]);
        throw error;
      });
      if (stale(args[0], started)) throw new Error("私信已更新");
      const result = { ...page, conversation: project(reconcileUnread(page.conversation, started)), items: visible(args[0], page.items) };
      if (!args[1] && revision === revisions.get(args[0])) remember(result);
      return result;
    },
  };
}
