import { inboxAccessDenied } from "./offline.ts";
import { mergeChatMessages, projectChatMessage } from "./chat-recall.ts";
import type { ChatImageStorage } from "./chat-images.ts";
import type {
  AvatarChoice, HomeChanges, HomeWeek, CompanionMoodResult, CompanionDays, CompanionDay, CompanionDayChange, CompanionDayInput, MarriageInput, CompanionSecret, CompanionSecretInput,
  Anniversary, Badges, CompanionMemory, CompanionPersona, MemoryList,
  CompanionConnection, ConnectionCopyInput, ConnectionInput, ConnectionSaveResult,
  Chat,
  ChatMessage,
  ChatImageInput,
  ChatModelList,
  ChatPage,
  ChatRecallResult,
  ChatSendResult,
  ChatShareInput,
  ChatShare,
  ChatReportInput,
  ChatReportResult,
  ChatSettings,
  ChatVoiceInput,
  SupportInput, SupportMessage, SupportPage,
  PersonaBodyInput,
  CompanionSkills, OwnSkill, OwnSkillInput, WorldEntry, WorldEntryInput, WorldEntryList,
  SharedSkillPage, SharedSkillInput, SharedSkillSubmission, SharedSkillMine, SharedSkillReportInput,
  PlatformFeatures, BadgeWall, CityList, OwnerCity, OwnerCityView,
  OwnerCityInput,
  OwnerBirthDate, PushDeviceInput,
  ReminderList,
  VoiceList,
  Wallet, WalletEntryPage,
  CompanionActionResult,
} from "../../../contracts/chat.ts";

import type { CompanionAction } from "../../../contracts/companion-actions.ts";

export interface AudioClip {
  bytes: ArrayBuffer;
  mime: ChatVoiceInput["mime"];
}

interface ChatRetryResult {
  typing: string[];
  replying: boolean;
}

export type AgentScope = "COMMUNITY_READ" | "COMMUNITY_DRAFT" | "CHAT_RECEIVE" | "CHAT_REPLY" | "LOCAL_BINDING" | "COMMUNITY_POST" | "COMMUNITY_COMMENT" | "COMMUNITY_LIKE" | "COMMUNITY_FOLLOW";

export interface AgentKey {
  id: string;
  companionId: string;
  name: string;
  scopes: AgentScope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  lastChatReadyAt?: string | null;
  active: boolean;
  revoked?: boolean;
}

export interface ChatClient {
  ownerBirthDate?(): Promise<OwnerBirthDate>;
  saveOwnerBirthDate?(birthDate: string): Promise<OwnerBirthDate>;
  /** From server 0.11.0 on, like `walletEntries` and `updateMemory`. */
  saveOwnerTimeZone?(timeZone: string): Promise<void>;
  savePushDevice?(installationId: string, input: PushDeviceInput): Promise<void>;

  listAgentKeys?(id: string): Promise<{ items: AgentKey[] }>;
  createAgentKey?(id: string, name: string, scopes?: AgentScope[], days?: number): Promise<AgentKey & { token: string }>;
  updateAgentKey?(id: string, keyId: string, scopes: AgentScope[]): Promise<AgentKey>;
  rotateAgentKey?(id: string, keyId: string): Promise<AgentKey & { token: string }>;
  revokeAgentKey?(id: string, keyId: string): Promise<AgentKey>;
  listVoices?(): Promise<VoiceList>;
  voiceSample?(voiceId: string): Promise<AudioClip>;
  messageAudio?(chatId: string, messageId: string): Promise<AudioClip>;
  sendVoice?(chatId: string, input: ChatVoiceInput, key: string): Promise<ChatSendResult>;
  wallet?(): Promise<Wallet>;
  walletEntries?(cursor?: string): Promise<WalletEntryPage>;
  features?(): Promise<PlatformFeatures>;
  ownerCity?(): Promise<OwnerCityView>;
  saveOwnerCity?(city: OwnerCity | null): Promise<OwnerCityView>;
  searchCities?(query: string): Promise<CityList>;
  companionBadges?(id: string): Promise<BadgeWall>;
  showCompanionBadges?(id: string, visible: boolean): Promise<BadgeWall>;
  badges?(): Promise<Badges>;
  support?(cursor?: string): Promise<SupportPage>;
  sendSupport?(input: SupportInput, key: string): Promise<SupportMessage>;
  /** Read up to this message; the answer is what is still unread. Without one: everything so far. */
  readSupport?(messageId?: string): Promise<{ unread: number }>;
  markRead?(chatId: string, messageId: string): Promise<Chat>;
  listReminders?(id: string): Promise<ReminderList>;
  cancelReminder?(id: string, reminderId: string): Promise<{ deleted: true }>;
  homeChanges?(id: string): Promise<HomeChanges>;
  markHomeChangesSeen?(id: string): Promise<{ seenAt: string }>;
  homeWeek?(id: string, from?: string): Promise<HomeWeek>;
  companionMood?(id: string): Promise<CompanionMoodResult>;
  companionDays?(id: string): Promise<CompanionDays>;
  addCompanionDay?(id: string, input: CompanionDayInput, key: string): Promise<CompanionDay>;
  updateCompanionDay?(id: string, dayId: string, change: CompanionDayChange): Promise<CompanionDay>;
  deleteCompanionDay?(id: string, dayId: string): Promise<{ deleted: true }>;
  marry?(id: string, input: MarriageInput): Promise<CompanionDay>;
  divorce?(id: string): Promise<CompanionDay>;
  companionSecret?(id: string): Promise<CompanionSecret>;
  saveCompanionSecret?(id: string, input: CompanionSecretInput): Promise<CompanionSecret>;
  getAnniversary?(id: string): Promise<Anniversary>;
  saveAnniversary?(id: string, value: Pick<Anniversary, "startDate" | "timeZone" | "revision">): Promise<Anniversary>;
  listMemories?(id: string): Promise<MemoryList>;
  addMemory?(id: string, body: string, key: string): Promise<CompanionMemory>;
  updateMemory?(id: string, memoryId: string, body: string): Promise<CompanionMemory>;
  deleteMemory?(id: string, memoryId: string): Promise<unknown>;
  deleteCompanion?(id: string): Promise<{ deleted: true }>;
  saveAvatar?(id: string | null, avatar: string | null): Promise<AvatarChoice>;
  getConnection?(id: string): Promise<CompanionConnection>;
  saveConnection?(id: string, input: ConnectionInput | ConnectionCopyInput): Promise<ConnectionSaveResult>;
  removeConnection?(id: string): Promise<CompanionConnection>;
  getPersona?(id: string): Promise<CompanionPersona>;
  savePersona?(id: string, input: PersonaBodyInput): Promise<CompanionPersona>;
  listWorldEntries?(id: string): Promise<WorldEntryList>;
  saveWorldEntry?(id: string, input: WorldEntryInput, entryId?: string): Promise<WorldEntry>;
  deleteWorldEntry?(id: string, entryId: string): Promise<{ deleted: true }>;
  listSkills?(id: string): Promise<CompanionSkills>;
  toggleOfficialSkill?(id: string, skillId: string, enabled: boolean): Promise<CompanionSkills>;
  listSharedSkills?(options?: { companionId?: string; q?: string; cursor?: string }): Promise<SharedSkillPage>;
  listOwnSubmissions?(): Promise<SharedSkillMine>;
  submitSharedSkill?(input: SharedSkillInput): Promise<SharedSkillSubmission>;
  withdrawSharedSkill?(id: string): Promise<{ deleted: true }>;
  reportSharedSkill?(id: string, input: SharedSkillReportInput): Promise<{ reported: true }>;
  saveOwnSkill?(id: string, input: OwnSkillInput, skillId?: string): Promise<OwnSkill>;
  deleteOwnSkill?(id: string, skillId: string): Promise<{ deleted: true }>;
  listChats(): Promise<{ items: Chat[] }>;
  openChat(companionIds: string[], title?: string, key?: string): Promise<Chat>;
  localHistory?(): ReadonlyMap<string, readonly ChatMessage[]>;
  getChat(chatId: string, cursor?: string): Promise<ChatPage>;
  recallMessage?(chatId: string, messageId: string): Promise<ChatRecallResult>;
  isMessageRecalled?(messageId: string): boolean;
  isShareUnavailable?(messageId: string): boolean;
  deleteChat(chatId: string): Promise<{ deleted: true }>;
  imageStorage?: ChatImageStorage;
  reportChat?(chatId: string, input: ChatReportInput, key: string): Promise<ChatReportResult>;
  sendMessage(
    chatId: string,
    body: string,
    mentions?: string[],
    idempotencyKey?: string,
    images?: ChatImageInput[],
    share?: ChatShareInput,
  ): Promise<ChatSendResult>;
  retryMessage(chatId: string, messageId: string): Promise<ChatRetryResult>;
  getChatSettings(companionId: string): Promise<ChatSettings>;
  updateChatSettings(companionId: string, settings: ChatSettings): Promise<ChatSettings>;
  sendAction(companionId: string, action: CompanionAction, key: string): Promise<CompanionActionResult>;
  listModels?(): Promise<ChatModelList>;
}

type SendFn = <T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  idempotencyKey?: string,
) => Promise<T>;

// The API lists only visible messages, newest first. Any of them can advance the read position.
export function chatReadTarget(chat: Pick<Chat, "unreadCount" | "readUpTo"> | null, latest?: Pick<ChatMessage, "id">): string | undefined {
  if (!chat?.unreadCount) return undefined;
  const latestId = latest?.id;
  return latestId === chat.readUpTo ? undefined : latestId;
}

export function makeIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function ownerCityInput(city: OwnerCity | null): OwnerCityInput {
  if (city === null) return { city: null };
  const { name, latitude, longitude, timeZone } = city;
  return { city: { name, latitude, longitude, timeZone } };
}

export function createChatClient(send: SendFn, getAudio?: (path: string) => Promise<AudioClip>, imageStorage?: ChatImageStorage): ChatClient {
  // This cache belongs to the authenticated client instance and never touches disk.
  const history = new Map<string, ChatMessage[]>();
  const cachedConversations = 32;
  const cachedMessages = 500;
  // Retain IDs for the session even if their searchable pages are evicted.
  const recalled = new Set<string>();
  const rememberRecall = (message: ChatMessage | null) => {
    if (message?.status !== "RECALLED" || recalled.has(message.id)) return false;
    recalled.add(message.id);
    return true;
  };
  const isRecalled = (id: string) => recalled.has(id);
  // A late history response must not revive a card after a newer read hid it.
  let readSequence = 0;
  let deniedAt = 0;
  const shareReads = new Map<string, { sequence: number; hidden?: ChatShare }>();
  const isShareUnavailable = (id: string) => shareReads.get(id)?.hidden !== undefined;
  function noteShare(message: ChatMessage | null, sequence: number) {
    if (!message?.share) return false;
    const previous = shareReads.get(message.id);
    if (previous && (sequence < previous.sequence
      || (sequence === previous.sequence && previous.hidden && message.share.available))) return false;
    if (message.share.available === false) {
      const hidden = { ...message.share, author: null, excerpt: null, firstImage: null };
      shareReads.set(message.id, { sequence, hidden });
      return true;
    }
    if (!previous) return false;
    shareReads.set(message.id, { sequence });
    return previous.hidden !== undefined;
  }
  function projectRead(message: ChatMessage): ChatMessage {
    const hidden = shareReads.get(message.id)?.hidden;
    return projectChatMessage(hidden ? { ...message, share: hidden } : message, isRecalled, isShareUnavailable);
  }
  function cachePage(chatId: string, items: readonly ChatMessage[]) {
    const merged = mergeChatMessages(history.get(chatId) ?? [], items, isRecalled, isShareUnavailable);
    const incoming = new Set(items.map(message => message.id));
    const preferred = merged.filter(message => incoming.has(message.id));
    const retained = merged.filter(message => !incoming.has(message.id));
    history.delete(chatId);
    history.set(chatId, [...preferred, ...retained].slice(0, cachedMessages));
    if (history.size > cachedConversations) {
      const oldest = history.keys().next().value;
      if (oldest !== undefined) history.delete(oldest);
    }
  }
  const companion = (id: string) => `/v0/companions/${encodeURIComponent(id)}`;
  let inbox: Promise<{ items: Chat[] }> | undefined;
  const invalidated = new Map<string, number>();
  function invalidateHistory(id: string) {
    history.delete(id);
    invalidated.set(id, ++readSequence);
    inbox = undefined;
  }
  // Each pending read ignores only failures acknowledged after that read began.
  const activeReads = new Set<Set<string>>();
  async function readWithRetryFence<T>(request: () => Promise<T>) {
    const retried = new Set<string>();
    activeReads.add(retried);
    try {
      const result = await request();
      return { result, stale: (message: ChatMessage) => message.status === "FAILED" && retried.has(message.id) };
    } finally {
      activeReads.delete(retried);
    }
  }
  async function readInbox() {
    const sequence = ++readSequence;
    const { result: { items }, stale } = await readWithRetryFence(() => send<{ items: Chat[] }>("GET", "/v0/chats"));
    return { items: items.filter(chat => sequence > (invalidated.get(chat.id) ?? 0)).map(chat => {
      const head = chat.lastMessage;
      if (!head) return chat;
      if (stale(head)) return { ...chat, lastMessage: null };
      const recalledHead = rememberRecall(head);
      const changedShare = noteShare(head, sequence);
      const message = projectRead(head);
      if ((recalledHead || changedShare) && history.has(chat.id)) cachePage(chat.id, [message]);
      return message === head ? chat : { ...chat, lastMessage: message };
    }) };
  }

  return {
    deleteCompanion: id => send("DELETE", companion(id)),
    saveAvatar: (id, avatar) => send("PUT", id === null ? "/v0/owner/avatar" : `${companion(id)}/avatar`, { avatar }),
    listAgentKeys: id => send("GET", `${companion(id)}/agent-keys`),
    createAgentKey: (id, name, scopes, days) => send("POST", `${companion(id)}/agent-keys`,
      { name, ...(scopes ? { scopes } : {}), ...(days ? { days } : {}) }),
    updateAgentKey: (id, keyId, scopes) => send("PUT", `${companion(id)}/agent-keys/${encodeURIComponent(keyId)}`, { scopes }),
    rotateAgentKey: (id, keyId) => send("POST", `${companion(id)}/agent-keys/${encodeURIComponent(keyId)}`),
    revokeAgentKey: (id, keyId) => send("DELETE", `${companion(id)}/agent-keys/${encodeURIComponent(keyId)}`),
    listVoices: () => send("GET", "/v0/voices"),
    voiceSample: getAudio ? id => getAudio(`/v0/voices/${encodeURIComponent(id)}/sample`) : undefined,
    messageAudio: getAudio ? (id, messageId) =>
      getAudio(`/v0/chats/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/audio`) : undefined,
    sendVoice: (chatId, input, key) => send("POST", `/v0/chats/${encodeURIComponent(chatId)}/voice`, input, key),
    ownerBirthDate: () => send("GET", "/v0/owner/birth-date"),
    saveOwnerBirthDate: birthDate => send("PUT", "/v0/owner/birth-date", { birthDate }),
    saveOwnerTimeZone: timeZone => send("PUT", "/v0/owner/time-zone", { timeZone }),
    savePushDevice: (id, input) => send("PUT", `/v0/push-devices/${encodeURIComponent(id)}`, input),
    async features() {
      const response = await send<Partial<PlatformFeatures> | null>("GET", "/v0/features");
      return {
        ...(typeof response?.version === "string" ? { version: response.version } : {}),
        ...(typeof response?.minAppVersion === "string" ? { minAppVersion: response.minAppVersion } : {}),
        groupChatCreate: response?.groupChatCreate === true,
        groupChatSend: response?.groupChatSend === true,
        connections: response?.connections === true,
        ...(typeof response?.push === "boolean" ? { push: response.push } : {}),
        ...(typeof response?.userDms === "boolean" ? { userDms: response.userDms } : {}),
        ...(typeof response?.companionMood === "boolean" ? { companionMood: response.companionMood } : {}),
        ...(typeof response?.companionWeather === "boolean" ? { companionWeather: response.companionWeather } : {}),
        ...(typeof response?.companionReach === "boolean" ? { companionReach: response.companionReach } : {}),
        ...(typeof response?.chatLogTwin === "boolean" ? { chatLogTwin: response.chatLogTwin } : {}),
        ...(typeof response?.aiCompanionImport === "boolean" ? { aiCompanionImport: response.aiCompanionImport } : {}),
      };
    },
    ownerCity: () => send("GET", "/v0/owner/city"),
    saveOwnerCity: city => send("PUT", "/v0/owner/city", ownerCityInput(city)),
    searchCities: q => send("GET", `/v0/cities?${new URLSearchParams({ q })}`),
    wallet: () => send("GET", "/v0/wallet"),
    walletEntries: cursor => send("GET", `/v0/wallet/entries${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`),
    companionBadges: id => send("GET", `${companion(id)}/badges`),
    showCompanionBadges: (id, visible) => send("PUT", `${companion(id)}/badges`, { public: visible }),
    badges: () => send("GET", "/v0/badges"),
    support: cursor => send("GET", cursor === undefined ? "/v0/support" : `/v0/support?${new URLSearchParams({ cursor })}`),
    sendSupport: (input, key) => send("POST", "/v0/support/messages", input, key),
    readSupport: messageId => messageId === undefined ? send("PUT", "/v0/support/read")
      : send("PUT", "/v0/support/read", { messageId }),
    async markRead(id, messageId) {
      const updated = await send<Chat>("PUT", `/v0/chats/${encodeURIComponent(id)}/read`, { messageId });
      inbox = undefined;
      return updated;
    },
    homeChanges: id => send("GET", `${companion(id)}/home-changes`),
    markHomeChangesSeen: id => send("PUT", `${companion(id)}/home-changes/seen`),
    homeWeek: (id, from) => send("GET", `${companion(id)}/week${from ? `?from=${encodeURIComponent(from)}` : ""}`),
    companionMood: id => send("GET", `${companion(id)}/mood`),
    companionDays: id => send("GET", `${companion(id)}/days`),
    addCompanionDay: (id, input, key) => send("POST", `${companion(id)}/days`, input, key),
    updateCompanionDay: (id, dayId, change) => send("PATCH", `${companion(id)}/days/${encodeURIComponent(dayId)}`, change),
    deleteCompanionDay: (id, dayId) => send("DELETE", `${companion(id)}/days/${encodeURIComponent(dayId)}`),
    marry: (id, input) => send("PUT", `${companion(id)}/marriage`, input),
    divorce: id => send("DELETE", `${companion(id)}/marriage`),
    companionSecret: id => send("GET", `${companion(id)}/secret`),
    saveCompanionSecret: (id, input) => send("PUT", `${companion(id)}/secret`, input),
    getAnniversary: id => send("GET", `${companion(id)}/anniversary`),
    saveAnniversary: (id, value) => send("PUT", `${companion(id)}/anniversary`, value),
    listReminders: id => send("GET", `${companion(id)}/reminders`),
    cancelReminder: (id, reminderId) => send("DELETE", `${companion(id)}/reminders/${encodeURIComponent(reminderId)}`),
    listMemories: id => send("GET", `${companion(id)}/memories`),
    addMemory: (id, body, key) => send("POST", `${companion(id)}/memories`, { body }, key),
    updateMemory: (id, memoryId, body) => send("PATCH", `${companion(id)}/memories/${encodeURIComponent(memoryId)}`, { body }),
    deleteMemory: (id, memoryId) => send("DELETE", `${companion(id)}/memories/${encodeURIComponent(memoryId)}`),
    getConnection: id => send("GET", `${companion(id)}/connection`),
    saveConnection: (id, input) => send("PUT", `${companion(id)}/connection`, input),
    removeConnection: id => send("DELETE", `${companion(id)}/connection`),
    getPersona: id => send("GET", `${companion(id)}/persona`),
    savePersona: (id, input) => send("PUT", `${companion(id)}/persona`, input),
    listWorldEntries: id => send("GET", `${companion(id)}/world-entries`),
    saveWorldEntry: (id, input, entryId) => entryId
      ? send("PUT", `${companion(id)}/world-entries/${encodeURIComponent(entryId)}`, input)
      : send("POST", `${companion(id)}/world-entries`, input),
    deleteWorldEntry: (id, entryId) => send("DELETE", `${companion(id)}/world-entries/${encodeURIComponent(entryId)}`),
    listSkills: id => send("GET", `${companion(id)}/skills`),
    toggleOfficialSkill: (id, skillId, enabled) => send("PUT", `${companion(id)}/skills/${encodeURIComponent(skillId)}`, { enabled }),
    listSharedSkills: ({ companionId, q, cursor } = {}) => {
      const query = new URLSearchParams();
      if (companionId) query.set("companionId", companionId);
      if (q?.trim()) query.set("q", q.trim());
      if (cursor) query.set("cursor", cursor);
      const params = query.toString();
      return send("GET", `/v0/shared-skills${params ? `?${params}` : ""}`);
    },
    listOwnSubmissions: () => send("GET", "/v0/shared-skills/mine"),
    submitSharedSkill: input => send("POST", "/v0/shared-skills", input),
    withdrawSharedSkill: id => send("DELETE", `/v0/shared-skills/${encodeURIComponent(id)}`),
    reportSharedSkill: (id, input) => send("POST", `/v0/shared-skills/${encodeURIComponent(id)}/report`, input),
    saveOwnSkill: (id, input, skillId) => skillId
      ? send("PUT", `${companion(id)}/own-skills/${encodeURIComponent(skillId)}`, input)
      : send("POST", `${companion(id)}/own-skills`, input),
    deleteOwnSkill: (id, skillId) => send("DELETE", `${companion(id)}/own-skills/${encodeURIComponent(skillId)}`),
    listChats() {
      if (!inbox) {
        const request = readInbox().catch(error => {
          if (inbox === request && inboxAccessDenied(error)) {
            history.clear();
            deniedAt = ++readSequence;
          }
          throw error;
        }).finally(() => { if (inbox === request) inbox = undefined; });
        inbox = request;
      }
      return inbox;
    },
    openChat(companionIds: string[], title?: string, key?: string) {
      return send(
        "POST",
        "/v0/chats",
        { companionIds, ...(title ? { title } : {}) },
        key ?? makeIdempotencyKey("chat-open"),
      );
    },
    localHistory: () => history,
    isMessageRecalled: isRecalled,
    isShareUnavailable,
    async getChat(chatId: string, cursor?: string) {
      const sequence = ++readSequence;
      const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const { result: page, stale } = await readWithRetryFence(() => send<ChatPage>("GET", `/v0/chats/${encodeURIComponent(chatId)}${q}`)).catch(error => {
        if ([401, 403, 404].includes(error?.status)) invalidateHistory(chatId);
        throw error;
      });
      if (sequence < deniedAt || sequence < (invalidated.get(chatId) ?? 0)) throw new Error("Stale conversation read");
      const head = page.chat.lastMessage && !stale(page.chat.lastMessage) ? page.chat.lastMessage : null;
      rememberRecall(head);
      noteShare(head, sequence);
      for (const message of page.items) {
        rememberRecall(message);
        noteShare(message, sequence);
      }
      const items = page.items.filter(item => !stale(item)).map(projectRead);
      const lastMessage = head && projectRead(head);
      cachePage(chatId, lastMessage && !items.some(item => item.id === lastMessage.id) ? [...items, lastMessage] : items);
      return { ...page, chat: { ...page.chat, lastMessage }, items };
    },
    async recallMessage(chatId, id) {
      const result = await send<ChatRecallResult>("POST",
        `/v0/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(id)}/recall`);
      if (result.message?.id !== id || result.message.status !== "RECALLED") throw new Error("Invalid recall response");
      rememberRecall(result.message);
      const message = projectChatMessage(result.message, isRecalled);
      cachePage(chatId, [message]);
      return { ...result, message };
    },
    async deleteChat(chatId: string) {
      const result = await send<Awaited<ReturnType<ChatClient["deleteChat"]>>>("DELETE", `/v0/chats/${encodeURIComponent(chatId)}`);
      invalidateHistory(chatId);
      return result;
    },
    imageStorage,
    reportChat: (chatId, { messageIds, reason, details }, key) => send("POST",
      `/v0/chats/${encodeURIComponent(chatId)}/reports`, { messageIds, reason, ...(details ? { details } : {}) }, key),
    async sendMessage(chatId, body, mentions, idempotencyKey, images, share) {
      const sequence = ++readSequence;
      const result = await send<ChatSendResult>(
        "POST",
        `/v0/chats/${encodeURIComponent(chatId)}/messages`,
        { ...(body || (!images?.length && !share) ? { body } : {}), ...(mentions?.length ? { mentions } : {}),
          ...(images?.length ? { images } : {}), ...(share ? { share } : {}) },
        idempotencyKey ?? makeIdempotencyKey("chat-msg"),
      );
      if (!result.message?.share) return result;
      noteShare(result.message, sequence);
      return { ...result, message: projectRead(result.message) };
    },
    async retryMessage(chatId: string, messageId: string) {
      const result = await send<ChatRetryResult>(
        "POST",
        `/v0/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/retry`,
        undefined,
        makeIdempotencyKey("chat-retry"),
      );
      for (const read of activeReads) read.add(messageId);
      inbox = undefined;
      const cached = history.get(chatId);
      if (cached) history.set(chatId, cached.filter(item => item.id !== messageId || item.status !== "FAILED"));
      return result;
    },
    getChatSettings(companionId: string) {
      return send("GET", `/v0/companions/${encodeURIComponent(companionId)}/chat-settings`);
    },
    updateChatSettings(companionId: string, settings: ChatSettings) {
      return send("PUT", `/v0/companions/${encodeURIComponent(companionId)}/chat-settings`, settings);
    },
    sendAction(companionId, action, key) {
      return send("POST", `/v0/companions/${encodeURIComponent(companionId)}/actions`, { action }, key);
    },
    listModels() {
      return send("GET", "/v0/chat-models");
    },
  };
}
