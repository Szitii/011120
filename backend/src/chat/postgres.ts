import { PostgresPersistenceError, persistenceError, type SqlExecutor } from "../persistence/postgres/types.ts";
import type { ChatActivity, ChatImageInput, ChatSettings, ChatShareInput, ConnectionFailure, DiaryEntry, DiarySettings, OwnerCity } from "../../../contracts/chat.ts";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import type { Connection } from "../connections/model.ts";
import type {
  AgentScope, Booking, ChatClaim, ChatOutcome, ChatPort, ChatReservation, DiaryStart, FollowUpNote, LifeStart, MemoryNote, MemoryStart, PostOutcome, PostStart,
  MoodChange, ReachStart, ReminderChange, ReservationDecision,
} from "./port.ts";
import type { Clip } from "./voices.ts";
import { PostgresContentAdapter } from "../content/postgres.ts";
import type { AppErrorReport } from "../errors/report.ts";

/** Uses the same authenticated transaction executor as the rest of the Owner API. */
export class PostgresChatAdapter implements ChatPort {
  readonly #executor: SqlExecutor;
  readonly content: PostgresContentAdapter;
  constructor(executor: SqlExecutor) { this.#executor = executor; this.content = new PostgresContentAdapter(executor); }

  open(companionIds: string[], title: string | null, keyHash: string): Promise<unknown> {
    return this.#object("select public.chat_open($1::uuid[],$2,$3) as payload", [companionIds, title, keyHash]);
  }

  list(): Promise<unknown> {
    return this.#object("select public.chat_list() as payload", []);
  }

  read(chatId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#object("select public.chat_read($1,$2,$3) as payload", [chatId, beforeAt, beforeId]);
  }

  send(chatId: string, body: string, mentions: string[], keyHash: string, images?: readonly ChatImageInput[], share?: ChatShareInput): Promise<unknown> {
    const pictures = images === undefined || images.length === 0 ? null : JSON.stringify(images);
    return share === undefined
      ? this.#object("select public.chat_send($1,$2,$3::uuid[],$4,$5::jsonb) as payload", [chatId, body, mentions, keyHash, pictures])
      : this.#object("select public.chat_send($1,$2,$3::uuid[],$4,$5::jsonb,$6::jsonb) as payload",
        [chatId, body, mentions, keyHash, pictures, JSON.stringify(share)]);
  }

  imageSeen(path: string, description: string | null): Promise<unknown> {
    return this.#object("select public.chat_image_seen($1,$2) as payload", [path, description]);
  }

  retry(chatId: string, messageId: string): Promise<unknown> {
    return this.#object("select public.chat_retry($1,$2) as payload", [chatId, messageId]);
  }

  recall(chatId: string, messageId: string): Promise<unknown> {
    return this.#object("select public.chat_recall($1,$2) as payload", [chatId, messageId]);
  }

  act(companionId: string, action: CompanionAction, keyHash: string): Promise<unknown> {
    return this.#object("select public.chat_act($1,$2,$3) as payload", [companionId, action, keyHash]);
  }

  remove(chatId: string): Promise<unknown> {
    return this.#object("select public.chat_delete($1) as payload", [chatId]);
  }

  saveAvatar(companionId: string | null, avatar: string | null): Promise<unknown> {
    return companionId === null ? this.#object("select public.owner_set_avatar($1) as payload", [avatar])
      : this.#object("select public.companion_set_avatar($1,$2) as payload", [companionId, avatar]);
  }

  deleteCompanion(companionId: string): Promise<unknown> {
    return this.#object("select public.companion_delete($1) as payload", [companionId]);
  }

  markRead(chatId: string, messageId: string): Promise<unknown> {
    return this.#object("select public.chat_mark_read($1,$2) as payload", [chatId, messageId]);
  }

  features(): Promise<unknown> {
    return this.#object("select public.platform_features() as payload", []);
  }

  wallet(): Promise<unknown> {
    return this.#object("select public.wallet_get() as payload", []);
  }

  walletEntries(before: string | null): Promise<unknown> {
    return this.#object("select public.wallet_entries_list($1) as payload", [before]);
  }

  reportChat(chatId: string, messageIds: readonly string[], reason: string, details: string, keyHash: string): Promise<unknown> {
    return this.#object("select public.chat_report($1,$2::uuid[],$3,$4,$5) as payload", [chatId, messageIds, reason, details, keyHash]);
  }

  dmList(box: "INBOX" | "REQUESTS", beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#object("select public.dm_list($1,$2,$3) as payload", [box, beforeAt, beforeId]);
  }

  dmStart(recipientId: string, body: string | null, share: ChatShareInput | null, keyHash: string): Promise<unknown> {
    return this.#object("select public.dm_start($1,$2,$3::jsonb,$4) as payload", [recipientId, body, share === null ? null : JSON.stringify(share), keyHash]);
  }

  dmSend(conversationId: string, body: string | null, share: ChatShareInput | null, keyHash: string): Promise<unknown> {
    return this.#object("select public.dm_send($1,$2,$3::jsonb,$4) as payload", [conversationId, body, share === null ? null : JSON.stringify(share), keyHash]);
  }

  dmMessages(conversationId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#object("select public.dm_messages($1,$2,$3) as payload", [conversationId, beforeAt, beforeId]);
  }

  dmRead(conversationId: string, messageId: string | null): Promise<unknown> {
    return this.#object("select public.dm_read($1,$2) as payload", [conversationId, messageId]);
  }

  dmAnswer(conversationId: string, accept: boolean): Promise<unknown> {
    return this.#object("select public.dm_answer($1,$2) as payload", [conversationId, accept]);
  }

  dmReport(messageId: string, reason: string, details: string): Promise<unknown> {
    return this.#object("select public.dm_report($1,$2,$3) as payload", [messageId, reason, details]);
  }

  savePushDevice(installationId: string, platform: string, token: string,
    preferences: { messages: boolean | null; communityInteractions: boolean | null; companionActivity: boolean | null }, mutedChats: string[] | null): Promise<unknown> {
    return this.#object("select public.push_device_save($1,$2,$3,$4,$5,$6,$7::uuid[]) as payload",
      [installationId, platform, token, preferences.messages, preferences.communityInteractions, preferences.companionActivity, mutedChats]);
  }

  removePushDevice(installationId: string): Promise<unknown> {
    return this.#object("select public.push_device_remove($1) as payload", [installationId]);
  }

  signPushDevice(installationId: string, signInId: string): Promise<unknown> {
    return this.#object("select public.push_device_session($1,$2) as payload", [installationId, signInId]);
  }

  async trashPictures(paths: readonly string[]): Promise<number> {
    return Number(await this.#payload("select public.media_trash_add($1::text[]) as payload", [paths]));
  }

  async addAppError(report: AppErrorReport): Promise<boolean> {
    return await this.#payload("select public.app_error_add($1,$2,$3,$4,$5,$6,$7,$8,$9) as payload", [report.group, report.fatal, report.message,
      report.stack, report.screen, report.appVersion, report.platform, report.osVersion, report.at]) === true;
  }

  support(beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#object("select public.support_page($1,$2) as payload", [beforeAt, beforeId]);
  }

  crisisNote(chatId: string, messageId: string, level: string, category: string, notice: string): Promise<unknown> {
    return this.#object("select public.chat_crisis_note($1,$2,$3,$4,$5) as payload", [chatId, messageId, level, category, notice]);
  }

  crisisRefused(chatId: string, level: string, category: string, notice: string): Promise<unknown> {
    return this.#object("select public.chat_crisis_refused($1,$2,$3,$4) as payload", [chatId, level, category, notice]);
  }

  crisisFlag(replyId: string, level: string, notice: string, said: string | null): Promise<unknown> {
    return this.#object("select public.chat_crisis_flag($1,$2,$3,$4) as payload", [replyId, level, notice, said]);
  }

  sendSupport(body: string, appVersion: string | null, platform: string | null, keyHash: string): Promise<unknown> {
    return this.#object("select public.support_send($1,$2,$3,$4) as payload", [body, appVersion, platform, keyHash]);
  }

  readSupport(messageId: string | null = null): Promise<unknown> {
    return this.#object("select public.support_read($1) as payload", [messageId]);
  }

  covenant(): Promise<unknown> {
    return this.#object("select public.covenant() as payload", []);
  }

  acceptCovenant(version: number): Promise<unknown> {
    return this.#object("select public.covenant_accept($1) as payload", [version]);
  }

  badges(): Promise<unknown> {
    return this.#object("select public.home_badges() as payload", []);
  }

  companionMood(companionId: string): Promise<unknown> {
    return this.#object("select public.companion_mood($1) as payload", [companionId]);
  }

  homeChanges(companionId: string): Promise<unknown> {
    return this.#object("select public.home_changes($1) as payload", [companionId]);
  }

  homeSeen(companionId: string): Promise<unknown> {
    return this.#object("select public.home_seen($1) as payload", [companionId]);
  }

  homeWeek(companionId: string, from: string | null): Promise<unknown> {
    return this.#object("select public.home_week($1,$2::date) as payload", [companionId, from]);
  }

  days(companionId: string): Promise<unknown> {
    return this.#object("select public.days_list($1) as payload", [companionId]);
  }

  addDay(companionId: string, title: string, date: string, keyHash: string): Promise<unknown> {
    return this.#object("select public.day_add($1,$2,$3::date,$4) as payload", [companionId, title, date, keyHash]);
  }

  updateDay(companionId: string, dayId: string, title: string | null, date: string | null): Promise<unknown> {
    return this.#object("select public.day_update($1,$2,$3,$4::date) as payload", [companionId, dayId, title, date]);
  }

  deleteDay(companionId: string, dayId: string): Promise<unknown> {
    return this.#object("select public.day_delete($1,$2) as payload", [companionId, dayId]);
  }

  marry(companionId: string, date: string): Promise<unknown> {
    return this.#object("select public.marry($1,$2::date) as payload", [companionId, date]);
  }

  divorce(companionId: string): Promise<unknown> {
    return this.#object("select public.divorce($1) as payload", [companionId]);
  }

  badgeWall(companionId: string): Promise<unknown> {
    return this.#object("select public.badges_get($1) as payload", [companionId]);
  }

  showBadgeWall(companionId: string, shown: boolean): Promise<unknown> {
    return this.#object("select public.badges_show($1,$2) as payload", [companionId, shown]);
  }

  ownerCity(): Promise<unknown> {
    return this.#object("select public.owner_city_get() as payload", []);
  }

  saveOwnerCity(city: OwnerCity | null): Promise<unknown> {
    return this.#object("select public.owner_city_set($1,$2,$3,$4) as payload",
      city === null ? [null, null, null, null] : [city.name, city.latitude, city.longitude, city.timeZone]);
  }

  saveOwnerTimeZone(timeZone: string): Promise<unknown> {
    return this.#payload("select public.owner_time_zone_set($1) as payload", [timeZone]);
  }

  ownerBirthDate(): Promise<unknown> {
    return this.#object("select public.owner_birth_date_get() as payload", []);
  }

  saveOwnerBirthDate(birthDate: string): Promise<unknown> {
    return this.#object("select public.owner_birth_date_set($1::date) as payload", [birthDate]);
  }

  secret(companionId: string): Promise<unknown> {
    return this.#object("select public.secret_get($1) as payload", [companionId]);
  }

  saveSecret(companionId: string, phrase: string | null, meaning: string | null): Promise<unknown> {
    return this.#object("select public.secret_set($1,$2,$3) as payload", [companionId, phrase, meaning]);
  }

  saveMood(replyId: string, mood: MoodChange): Promise<unknown> {
    return this.#object("select public.chat_mood_set($1,$2,$3,$4) as payload", [replyId, mood.mood, mood.strength, mood.cause]);
  }

  followUpsDone(replyId: string, ids: readonly string[]): Promise<unknown> {
    return this.#object("select public.chat_follow_up_done($1,$2::uuid[]) as payload", [replyId, ids]);
  }

  anniversary(companionId: string): Promise<unknown> {
    return this.#object("select public.anniversary_get($1) as payload", [companionId]);
  }

  saveAnniversary(companionId: string, startDate: string | null, timeZone: string, revision: number): Promise<unknown> {
    return this.#object("select public.anniversary_save($1,$2::date,$3,$4) as payload", [companionId, startDate, timeZone, revision]);
  }

  memories(companionId: string): Promise<unknown> {
    return this.#object("select public.memory_list($1) as payload", [companionId]);
  }

  persona(companionId: string): Promise<unknown> {
    return this.#object("select public.persona_get($1) as payload", [companionId]);
  }

  savePersona(companionId: string, version: number, fields: Readonly<Record<string, string>>): Promise<unknown> {
    return this.#object("select public.persona_save($1,$2,$3::jsonb) as payload", [companionId, version, JSON.stringify(fields)]);
  }

  addMemory(companionId: string, body: string, keyHash: string): Promise<unknown> {
    return this.#object("select public.memory_add($1,$2,$3) as payload", [companionId, body, keyHash]);
  }

  updateMemory(companionId: string, memoryId: string, body: string | null, important: boolean | null): Promise<unknown> {
    return this.#object("select public.memory_update($1,$2,$3,$4) as payload", [companionId, memoryId, body, important]);
  }

  deleteMemory(companionId: string, memoryId: string): Promise<unknown> {
    return this.#object("select public.memory_delete($1,$2) as payload", [companionId, memoryId]);
  }

  personaTemplates(): Promise<unknown> {
    return this.#object("select public.persona_template_list() as payload", []);
  }

  async exportAccount(): Promise<string | null> {
    // As text, so the document is never taken apart and put together again here.
    const payload = await this.#payload("select public.account_export()::text as payload", []);
    if (payload !== null && typeof payload !== "string") throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid chat response.");
    return payload;
  }

  closeAccount(): Promise<unknown> {
    return this.#object("select public.account_close() as payload", []);
  }

  skills(companionId: string): Promise<unknown> {
    return this.#object("select public.skill_list($1) as payload", [companionId]);
  }

  setSkill(companionId: string, skillId: string, enabled: boolean): Promise<unknown> {
    return this.#object("select public.skill_set($1,$2,$3) as payload", [companionId, skillId, enabled]);
  }

  saveOwnSkill(companionId: string, skillId: string | null, title: string, body: string, enabled: boolean): Promise<unknown> {
    return this.#object("select public.own_skill_save($1,$2,$3,$4,$5) as payload", [companionId, skillId, title, body, enabled]);
  }

  deleteOwnSkill(companionId: string, skillId: string): Promise<unknown> {
    return this.#object("select public.own_skill_delete($1,$2) as payload", [companionId, skillId]);
  }

  async skillTexts(companionId: string): Promise<unknown> {
    const payload = await this.#payload("select public.skill_texts($1) as payload", [companionId]);
    if (!Array.isArray(payload)) throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid chat response.");
    return payload;
  }

  sharedSkills(companionId: string | null, query: string | null, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#object("select public.shared_skill_list($1,$2,$3,$4) as payload", [companionId, query, beforeAt, beforeId]);
  }

  mySharedSkills(): Promise<unknown> {
    return this.#object("select public.shared_skill_mine() as payload", []);
  }

  shareSkill(companionId: string, skillId: string, summary: string): Promise<unknown> {
    return this.#object("select public.shared_skill_submit($1,$2,$3) as payload", [companionId, skillId, summary]);
  }

  withdrawSharedSkill(skillId: string): Promise<unknown> {
    return this.#object("select public.shared_skill_withdraw($1) as payload", [skillId]);
  }

  reportSharedSkill(skillId: string, reason: string, details: string): Promise<unknown> {
    return this.#object("select public.shared_skill_report($1,$2,$3) as payload", [skillId, reason, details]);
  }

  worldEntries(companionId: string): Promise<unknown> {
    return this.#object("select public.world_list($1) as payload", [companionId]);
  }

  saveWorldEntry(companionId: string, entryId: string | null, keys: readonly string[], body: string, enabled: boolean): Promise<unknown> {
    return this.#object("select public.world_save($1,$2,$3::text[],$4,$5) as payload", [companionId, entryId, keys, body, enabled]);
  }

  deleteWorldEntry(companionId: string, entryId: string): Promise<unknown> {
    return this.#object("select public.world_delete($1,$2) as payload", [companionId, entryId]);
  }

  connectionView(companionId: string): Promise<unknown> {
    return this.#object("select public.connection_get($1) as payload", [companionId]);
  }

  saveConnection(companionId: string, c: Connection, hint: string): Promise<unknown> {
    return this.#object("select public.connection_save($1,$2,$3,$4,$5,$6,$7,$8) as payload",
      [companionId, c.kind, c.provider, c.baseUrl, c.model, c.name, c.secret, hint]);
  }

  createAgentKey(companionId: string, name: string, tokenHash: string, days: number, scopes: readonly AgentScope[]): Promise<unknown> {
    return this.#object("select public.agent_key_create($1,$2,$3,$4,$5::text[]) as payload", [companionId, name, tokenHash, days, scopes]);
  }

  agentKeys(companionId: string): Promise<unknown> {
    return this.#object("select public.agent_key_list($1) as payload", [companionId]);
  }

  updateAgentKey(companionId: string, keyId: string, scopes: readonly AgentScope[]): Promise<unknown> {
    return this.#object("select public.agent_key_update($1,$2,$3::text[]) as payload", [companionId, keyId, scopes]);
  }

  rotateAgentKey(companionId: string, keyId: string, tokenHash: string): Promise<unknown> {
    return this.#object("select public.agent_key_rotate($1,$2,$3) as payload", [companionId, keyId, tokenHash]);
  }

  revokeAgentKey(companionId: string, keyId: string): Promise<unknown> {
    return this.#object("select public.agent_key_revoke($1,$2) as payload", [companionId, keyId]);
  }

  removeConnection(companionId: string): Promise<unknown> {
    return this.#object("select public.connection_delete($1) as payload", [companionId]);
  }

  async connection(companionId: string): Promise<Connection | null> {
    const payload = await this.#payload("select public.connection_secret($1) as payload", [companionId]);
    return payload === null ? null : this.#check(payload) as Connection;
  }

  settings(companionId: string): Promise<unknown> {
    return this.#object("select public.chat_get_settings($1) as payload", [companionId]);
  }

  saveSettings(companionId: string, settings: ChatSettings): Promise<unknown> {
    return this.#object("select public.chat_update_settings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11) as payload",
      [companionId, settings.groupActivity, settings.companionInteraction, settings.model, settings.voice ?? null,
        settings.revision, settings.preferredUserTitle === undefined ? null : settings.preferredUserTitle ?? "", settings.autoMemory ?? null,
        settings.proactive ?? null, settings.replyRules === undefined ? null : JSON.stringify(settings.replyRules),
        settings.ownKeyLife ?? null]);
  }

  async claim(chatId: string): Promise<ChatClaim | null> {
    const payload = await this.#payload("select public.chat_claim($1, true) as payload", [chatId]);
    return payload === null ? null : this.#check(payload) as ChatClaim;
  }

  async finish(replyId: string, claimId: string, outcome: ChatOutcome, bodies: string[] | null,
    clips?: readonly (Clip | null)[], action?: CompanionAction, reminders?: ReminderChange, activities?: readonly ChatActivity[]): Promise<boolean> {
    const audio = clips === undefined || clips.every(clip => clip === null) ? null : JSON.stringify(clips.map(clip => clip === null ? null
      : { mime: clip.mime, durationMs: clip.durationMs, characters: clip.characters, data: Buffer.from(clip.bytes).toString("base64") }));
    const args: unknown[] = [replyId, claimId, outcome, bodies, audio, action ?? null, reminders === undefined ? null : JSON.stringify(reminders)];
    const sql = activities?.length
      ? "select public.chat_finish($1,$2,$3,$4::text[],$5::jsonb,$6,$7::jsonb,$8::jsonb) as payload"
      : "select public.chat_finish($1,$2,$3,$4::text[],$5::jsonb,$6,$7::jsonb) as payload";
    if (activities?.length) args.push(JSON.stringify(activities));
    const payload = await this.#object(sql, args);
    return (payload as { accepted?: unknown }).accepted === true;
  }

  shareReply(replyId: string, postId: string): Promise<unknown> {
    return this.#object("select public.chat_share_set($1,$2) as payload", [replyId, postId]);
  }

  saveActivity(replyId: string, claimId: string, activities: readonly ChatActivity[]): Promise<unknown> {
    return this.#object("select public.chat_activity_set($1,$2,$3::jsonb) as payload", [replyId, claimId, JSON.stringify(activities)]);
  }

  failNote(replyId: string, reason: ConnectionFailure): Promise<unknown> {
    return this.#object("select public.chat_fail_note($1,$2) as payload", [replyId, reason]);
  }

  toolServers(): Promise<unknown> {
    return this.#object("select public.tool_server_list() as payload", []);
  }

  companionTools(companionId: string): Promise<unknown> {
    return this.#object("select public.companion_tool_list($1) as payload", [companionId]);
  }

  saveCompanionTool(companionId: string, serverId: string, sealedToken: string, hint: string, tools: unknown, url: string): Promise<unknown> {
    return this.#object("select public.companion_tool_save($1,$2,$3,$4,$5::jsonb,$6) as payload", [companionId, serverId, sealedToken, hint, JSON.stringify(tools), url]);
  }

  removeCompanionTool(companionId: string, serverId: string): Promise<unknown> {
    return this.#object("select public.companion_tool_delete($1,$2) as payload", [companionId, serverId]);
  }

  companionToolSecrets(companionId: string): Promise<unknown> {
    return this.#object("select public.companion_tool_secrets($1) as payload", [companionId]);
  }

  async toolCallNote(companionId: string, serverKey: string, tool: string, ok: boolean): Promise<unknown> {
    await this.#payload("select public.tool_call_note($1,$2,$3,$4) as payload", [companionId, serverKey, tool, ok]);
    return undefined;
  }

  toolRequestOpen(replyId: string, claimId: string, serverId: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
    return this.#object("select public.tool_request_open($1,$2,$3,$4,$5::jsonb) as payload", [replyId, claimId, serverId, tool, JSON.stringify(args)]);
  }

  toolRequestTake(chatId: string, requestId: string): Promise<unknown> {
    return this.#object("select public.tool_request_take($1,$2) as payload", [chatId, requestId]);
  }

  toolRequestFinish(requestId: string, ok: boolean, result: string): Promise<unknown> {
    return this.#object("select public.tool_request_finish($1,$2,$3) as payload", [requestId, ok, result]);
  }

  toolRequestDecline(chatId: string, requestId: string): Promise<unknown> {
    return this.#object("select public.tool_request_decline($1,$2) as payload", [chatId, requestId]);
  }

  async reachBegin(companionId: string): Promise<ReachStart> {
    return await this.#object("select public.chat_reach_begin($1) as payload", [companionId]) as ReachStart;
  }

  async firstWordBegin(companionId: string): Promise<Awaited<ReturnType<NonNullable<ChatPort["firstWordBegin"]>>>> {
    return await this.#object("select public.chat_first_word_begin($1) as payload", [companionId]) as { status: "QUEUED"; chatId: string } | { status: "BUSY" | "NOT_DUE" };
  }

  reminders(companionId: string): Promise<unknown> {
    return this.#object("select public.chat_reminder_list($1) as payload", [companionId]);
  }

  cancelReminder(companionId: string, reminderId: string): Promise<unknown> {
    return this.#object("select public.chat_reminder_cancel($1,$2) as payload", [companionId, reminderId]);
  }

  async voiceLeft(): Promise<{ companion: number; owner: number; capped?: "SPEAK" | "BOTH" }> {
    const payload = await this.#object("select public.chat_voice_left() as payload", []) as { left?: unknown; ownerLeft?: unknown; capped?: unknown };
    const count = (value: unknown): number => (typeof value === "number" ? value : 0);
    return { companion: count(payload.left), owner: count(payload.ownerLeft),
      ...(payload.capped === "SPEAK" || payload.capped === "BOTH" ? { capped: payload.capped } : {}) };
  }

  async providerUnpaid(provider: string): Promise<void> {
    await this.#payload("select public.provider_unpaid($1) as payload", [provider]);
  }

  async voiceUsed(kind: "SPEAK" | "HEAR", amount: number, sample = false): Promise<void> {
    await this.#payload("select public.voice_usage_add($1,$2,$3) as payload", [kind, Math.max(0, Math.round(amount)), sample]);
  }

  async ownVoices(): Promise<{ items: { id: string; name: string; createdAt: string }[]; limit: number; cloning: boolean }> {
    const payload = await this.#object("select public.own_voices() as payload", []) as { items?: unknown; limit?: unknown; cloning?: unknown };
    return { items: Array.isArray(payload.items) ? payload.items as { id: string; name: string; createdAt: string }[] : [],
      limit: typeof payload.limit === "number" ? payload.limit : 0, cloning: payload.cloning === true };
  }

  async voiceCloneBegin(name: string, consent: boolean, provider: string, providerVoice: string): Promise<{ id: string }> {
    return await this.#object("select public.voice_clone_begin($1,$2,$3,$4) as payload", [name, consent, provider, providerVoice]) as { id: string };
  }

  voiceCloneFinish(id: string, provider: string, providerVoice: string): Promise<unknown> {
    return this.#object("select public.voice_clone_finish($1,$2,$3) as payload", [id, provider, providerVoice]);
  }

  async voiceCloneFail(id: string, maybeMade: boolean): Promise<void> {
    await this.#payload("select public.voice_clone_fail($1,$2) as payload", [id, maybeMade]);
  }

  async ownVoice(id: string): Promise<{ provider: string; providerVoice: string } | null> {
    const payload = await this.#payload("select public.own_voice($1) as payload", [id]);
    return payload === null ? null : this.#check(payload) as { provider: string; providerVoice: string };
  }

  async ownVoiceRemove(id: string): Promise<{ provider: string; providerVoice: string }> {
    return await this.#object("select public.own_voice_remove($1) as payload", [id]) as { provider: string; providerVoice: string };
  }

  async ownVoiceForgotten(id: string): Promise<void> {
    await this.#payload("select public.own_voice_forgotten($1) as payload", [id]);
  }

  async voiceSent(chatId: string, keyHash: string): Promise<unknown> {
    const payload = await this.#payload("select public.chat_voice_sent($1,$2) as payload", [chatId, keyHash]);
    return payload === null ? null : this.#check(payload);
  }

  sendVoice(chatId: string, body: string, recording: { mime: string; durationMs: number; bytes: Uint8Array }, keyHash: string): Promise<unknown> {
    return this.#object("select public.chat_send_voice($1,$2,$3,$4::jsonb) as payload", [chatId, body, keyHash, JSON.stringify({
      mime: recording.mime, durationMs: recording.durationMs, data: Buffer.from(recording.bytes).toString("base64"),
    })]);
  }

  async audio(chatId: string, messageId: string): Promise<{ mime: string; bytes: Uint8Array }> {
    const payload = await this.#object("select public.chat_audio_get($1,$2) as payload", [chatId, messageId]) as { mime?: unknown; data?: unknown };
    if (typeof payload.mime !== "string" || typeof payload.data !== "string") {
      throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid chat response.");
    }
    return { mime: payload.mime, bytes: Buffer.from(payload.data, "base64") };
  }

  async reserve(input: ChatReservation): Promise<ReservationDecision> {
    return await this.#object("select public.chat_reserve($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as payload", [
      input.replyId, input.claimId, input.purpose, input.provider, input.model, input.pricingVersion,
      input.inputTokens, input.outputTokens, input.costMinor, input.traceId, input.step ?? "",
    ]) as ReservationDecision;
  }

  async settle(transactionId: string, inputTokens: number, outputTokens: number, costMinor: number, ok: boolean, cachedTokens?: number): Promise<void> {
    await this.#object("select public.chat_settle($1,$2,$3,$4,$5,$6) as payload", [transactionId, inputTokens, outputTokens, costMinor, ok, cachedTokens ?? null]);
  }

  async modelsEnabled(models: readonly { provider: string; model: string }[]): Promise<boolean[]> {
    const payload = await this.#payload("select public.chat_models_enabled($1::text[],$2::text[]) as payload",
      [models.map(m => m.provider), models.map(m => m.model)]);
    if (!Array.isArray(payload) || payload.some(value => typeof value !== "boolean")) {
      throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid chat response.");
    }
    return payload as boolean[];
  }

  promptTexts(): Promise<unknown> {
    return this.#object("select public.prompt_texts() as payload", []);
  }

  diary(companionId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#object("select public.diary_list($1,$2,$3) as payload", [companionId, beforeAt, beforeId]);
  }

  deleteDiary(companionId: string, entryId: string): Promise<unknown> {
    return this.#object("select public.diary_delete($1,$2) as payload", [companionId, entryId]);
  }

  diarySettings(companionId: string): Promise<unknown> {
    return this.#object("select public.diary_get_settings($1) as payload", [companionId]);
  }

  saveDiarySettings(companionId: string, settings: DiarySettings): Promise<unknown> {
    return this.#object("select public.diary_update_settings($1,$2,$3,$4) as payload",
      [companionId, settings.frequency, settings.autoWrite ?? null, settings.revision]);
  }

  async diaryBegin(companionId: string): Promise<DiaryStart> {
    return await this.#object("select public.diary_begin($1) as payload", [companionId]) as DiaryStart;
  }

  async diaryReserve(entryId: string, claimId: string, b: Booking, step = ""): Promise<ReservationDecision> {
    return await this.#object("select public.diary_reserve($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as payload", [
      entryId, claimId, b.provider, b.model, b.pricingVersion, b.inputTokens, b.outputTokens, b.costMinor, entryId, step,
    ]) as ReservationDecision;
  }

  async diaryFinish(entryId: string, claimId: string, body: string | null): Promise<DiaryEntry | null> {
    const payload = await this.#object("select public.diary_finish($1,$2,$3) as payload", [entryId, claimId, body]);
    return (payload as { entry?: DiaryEntry | null }).entry ?? null;
  }

  async postBegin(companionId: string): Promise<PostStart> {
    return await this.#object("select public.agent_auto_begin($1) as payload", [companionId]) as PostStart;
  }

  async postReserve(runId: string, claimId: string, b: Booking): Promise<ReservationDecision> {
    return await this.#object("select public.agent_auto_reserve($1,$2,$3,$4,$5,$6,$7,$8,$9) as payload", [
      runId, claimId, b.provider, b.model, b.pricingVersion, b.inputTokens, b.outputTokens, b.costMinor, runId,
    ]) as ReservationDecision;
  }

  async postFinish(runId: string, claimId: string, body: string | null, nothing: boolean): Promise<PostOutcome | null> {
    const payload = await this.#object("select public.agent_auto_finish($1,$2,$3,$4) as payload", [runId, claimId, body, nothing]);
    return (payload as { status?: PostOutcome }).status ?? null;
  }

  async lifeBegin(companionId: string): Promise<LifeStart> {
    return await this.#object("select public.life_begin($1) as payload", [companionId]) as LifeStart;
  }

  async lifeReserve(lifeId: string, claimId: string, b: Booking): Promise<ReservationDecision> {
    return await this.#object("select public.life_reserve($1,$2,$3,$4,$5,$6,$7,$8,$9) as payload", [
      lifeId, claimId, b.provider, b.model, b.pricingVersion, b.inputTokens, b.outputTokens, b.costMinor, claimId,
    ]) as ReservationDecision;
  }

  async lifeFinish(lifeId: string, claimId: string, body: string | null): Promise<boolean> {
    const payload = await this.#object("select public.life_finish($1,$2,$3) as payload", [lifeId, claimId, body]) as Record<string, unknown>;
    return payload.accepted === true;
  }

  async memoryBegin(companionId: string): Promise<MemoryStart> {
    return await this.#object("select public.memory_auto_begin($1) as payload", [companionId]) as MemoryStart;
  }

  async memoryReserve(companionId: string, claimId: string, b: Booking): Promise<ReservationDecision> {
    return await this.#object("select public.memory_auto_reserve($1,$2,$3,$4,$5,$6,$7,$8,$9) as payload", [
      companionId, claimId, b.provider, b.model, b.pricingVersion, b.inputTokens, b.outputTokens, b.costMinor, claimId,
    ]) as ReservationDecision;
  }

  async memoryFinish(companionId: string, claimId: string, notes: readonly MemoryNote[] | null, followUps: readonly FollowUpNote[] = [], summary: string | null = null):
    Promise<{ accepted: boolean; added: number; replaced: number; followUps: number; summary: boolean }> {
    const payload = await this.#object("select public.memory_auto_save($1,$2,$3::jsonb,$4::jsonb,$5) as payload",
      [companionId, claimId, notes === null ? null : JSON.stringify(notes.map(({ body, replaces, importance = 2 }) => ({ body, replaces, importance }))),
        notes === null || followUps.length === 0 ? null : JSON.stringify(followUps.map(({ body, askOn }) => ({ body, askOn }))),
        notes === null ? null : summary]) as Record<string, unknown>;
    const count = (value: unknown): number => (typeof value === "number" ? value : 0);
    return { accepted: payload.accepted === true, added: count(payload.added), replaced: count(payload.replaced), followUps: count(payload.followUps), summary: payload.summary === true };
  }

  async #object(sql: string, values: readonly unknown[]): Promise<unknown> {
    return this.#check(await this.#payload(sql, values));
  }

  async #payload(sql: string, values: readonly unknown[]): Promise<unknown> {
    const result = await this.#executor.query(sql, values).catch((error: unknown) => { throw persistenceError(error); });
    if (result.rows.length !== 1) throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid chat response.");
    return result.rows[0]!.payload ?? null;
  }

  #check(payload: unknown): unknown {
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid chat response.");
    }
    return payload;
  }
}
