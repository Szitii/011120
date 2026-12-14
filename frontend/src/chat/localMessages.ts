import type { DmConversation, DmPage, DmSendResult } from "../../../contracts/dms.ts";
import type { DmClient } from "../dms/client.ts";
import type { Chat, ChatMessage, ChatSendResult } from "../../../contracts/chat.ts";
import type { ChatClient } from "./client.ts";

import { accessLost, chatSnapshot, dmSnapshot, offlineKey, offlinePages, type LocalStorage as Storage } from "./offline.ts";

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
  const pages = offlinePages(storage, offlineKey(owner, "chat"), chatSnapshot, signal);
  const versions = new Map<string, number>();
  async function forget(id: string) {
    versions.set(id, (versions.get(id) ?? 0) + 1);
    known.delete(id);
    summaries.delete(id);
    await pages.remove(id);
  }
  async function rememberSent(id: string, result: ChatSendResult) {
    const page = await pages.read(id);
    if (page) void pages.put(id, { ...page, items: visible(id, [result.message, ...page.items.filter(m => m.id !== result.message.id)]) });
    return result;
  }
  return {
    ...client,
    summary(id?: string, companionId?: string) {
      if (signal?.aborted) return;
      const chat = id ? summaries.get(id) : companionId ? [...summaries.values()].find(item =>
        item.direct && item.members.some(member => member.companionId === companionId)) : undefined;
      return chat && project(chat);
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
      return { ...page, items: visible(id, page.items) };
    },
    async deleteLocalMessages(id: string, ids: string[]) {
      await deleteLocalMessages(id, ids);
      const page = await pages.read(id);
      if (page) await pages.put(id, { ...page, items: visible(id, page.items) });
    },
    async deleteChat(id: string) {
      const result = await client.deleteChat(id);
      await forget(id);
      return result;
    },
    recallMessage: client.recallMessage && (async (id: string, messageId: string) => {
      const result = await client.recallMessage!(id, messageId);
      versions.set(id, (versions.get(id) ?? 0) + 1);
      const page = await pages.read(id);
      if (page) await pages.put(id, { ...page, items: page.items.map(item => item.id === messageId ? result.message : item) });
      return result;
    }),
    cachedChat(id: string) {
      const chat = known.get(id);
      return chat && client.localHistory?.().has(id) ? chat : undefined;
    },
    async listChats() {
      const [result] = await Promise.all([client.listChats(), load()]);
      summaries.clear();
      for (const chat of result.items) summaries.set(chat.id, chat);
      return { ...result, items: result.items.map(project) };
    },
    async getChat(id: string, cursor?: string) {
      const version = versions.get(id);
      const [page] = await Promise.all([client.getChat(id, cursor), load()]).catch(async error => {
        if (accessLost(error)) await forget(id);
        throw error;
      });
      if (version !== versions.get(id)) throw new Error("会话已更新");
      if (!cursor) {
        summaries.set(id, page.chat);
        const history = client.localHistory?.();
        for (const key of known.keys()) if (!history?.has(key)) known.delete(key);
        if (history?.has(id)) known.set(id, { ...page.chat, lastMessage: null, typing: [], recording: [] });
      }
      const result = { ...page, chat: project(page.chat), items: visible(id, page.items) };
      if (!cursor) void pages.put(id, result);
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
  const revisions = new Map<string, number>();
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
    people.delete(id);
    warm.delete(id);
    await pages.remove(id);
  }
  async function rememberSent(result: DmSendResult) {
    const { conversation, message } = result;
    revisions.set(conversation.id, (revisions.get(conversation.id) ?? 0) + 1);
    const page = warm.get(conversation.id) ?? await pages.read(conversation.id);
    const items = [message, ...(page?.items ?? []).filter(m => m.id !== message.id)];
    remember({ conversation: { ...conversation, lastMessage: message }, items: visible(conversation.id, items), next: null });
    return result;
  }
  return {
    ...client,
    cachedDm,
    forgetDm: forget,
    async respond(...args: Parameters<DmClient["respond"]>) {
      const conversation = await client.respond(...args);
      if (args[1] === "decline") await forget(args[0]);
      else people.set(args[0], conversation);
      return conversation;
    },
    async send(...args: Parameters<DmClient["send"]>) { return rememberSent(await client.send(...args)); },
    async start(...args: Parameters<DmClient["start"]>) { return rememberSent(await client.start(...args)); },
    async dmIdFor(recipientId: string) {
      return (await pages.find(page => page.conversation.other.id === recipientId))?.conversation.id;
    },
    async restoreDm(id: string) {
      const [page] = await Promise.all([pages.read(id), load()]);
      if (page) return { ...page, items: visible(id, page.items) };
    },
    async deleteLocalMessages(id: string, ids: string[]) {
      await deleteLocalMessages(id, ids);
      const page = await pages.read(id);
      if (page) await pages.put(id, { ...page, items: visible(id, page.items) });
    },
    async list(...args: Parameters<DmClient["list"]>) {
      const [page] = await Promise.all([client.list(...args), load()]);
      for (const item of page.items) people.set(item.id, item);
      return { ...page, items: page.items.map(project) };
    },
    async read(...args: Parameters<DmClient["read"]>) {
      const revision = revisions.get(args[0]);
      const [page] = await Promise.all([client.read(...args), load()]).catch(async error => {
        if (accessLost(error) && revision === revisions.get(args[0])) await forget(args[0]);
        throw error;
      });
      const result = { ...page, conversation: project(page.conversation), items: visible(args[0], page.items) };
      if (!args[1] && revision === revisions.get(args[0])) remember(result);
      return result;
    },
  };
}
