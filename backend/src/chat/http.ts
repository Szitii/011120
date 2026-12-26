/**
 * Chat routes. Authentication runs in MvpApiBoundary first; every call goes to the database as
 * the signed-in Owner, which checks that the chat and the Companions are theirs.
 *
 *   GET    /v0/chats                                   every chat, most recently active first
 *   POST   /v0/chats                                   { companionIds, title? }  one-to-one or a new group
 *   GET    /v0/chats/{id}?cursor=                      the chat and a page of messages, newest first
 *   DELETE /v0/chats/{id}                              delete the chat and its messages
 *   PUT    /v0/chats/{id}/read                         { messageId }  the Owner has read up to here
 *   GET    /v0/badges                                  every unread count for the tab badges
 *   GET|PUT /v0/companions/{id}/anniversary            the day the Owner and the Companion count from
 *   POST   /v0/chats/{id}/messages                     { body?, mentions?, images?, share? }  send (1 to 4 uploaded pictures, or a community post/comment; then the words may be left out)
 *   POST   /v0/chats/{id}/messages/{messageId}/retry   try a failed reply again
 *   POST   /v0/chats/{id}/messages/{messageId}/recall  take back one of the Owner's own messages (within 24 hours)
 *   POST   /v0/chats/{id}/voice                        { audio, mime, durationMs }  the Owner's voice message
 *   GET    /v0/chats/{id}/messages/{messageId}/audio   a voice message's audio (supports Range)
 *   GET|PUT /v0/companions/{id}/chat-settings          how a Companion takes part, its model and its voice
 *   GET    /v0/chat-models                             the models an Owner can pick
 *   GET    /v0/voices                                  the voices an Owner can pick, their own among them
 *   POST   /v0/voices                                  a voice of their own, cloned from a recording
 *   DELETE /v0/voices/{id}                             delete one of their own
 *   GET    /v0/voices/{id}/sample                      hear one
 *   POST   /v0/companions/{id}/actions                 { action }  a home-room action, kept in the one-to-one chat
 *   GET    /v0/companions/{id}/diary?cursor=           the Companion's diary, newest first
 *   POST   /v0/companions/{id}/diary                   write an entry if one is due (waits for the model)
 *   DELETE /v0/companions/{id}/diary/{entryId}         erase an entry
 *   GET|PUT /v0/companions/{id}/diary-settings         how often it writes
 *   GET|POST /v0/companions/{id}/memories              its long-term memories; { body } adds one
 *   PATCH|DELETE /v0/companions/{id}/memories/{memoryId}  { body?, important? } puts one right; delete it
 *   GET    /v0/export                                  a copy of everything of the Owner's (5 an hour)
 *   GET    /v0/persona-templates                       ready-made characters to start a Companion from
 *   GET    /v0/companions/{id}/skills                  the skills on offer and its own
 *   PUT    /v0/companions/{id}/skills/{skillId}        { enabled }  switch an official skill on or off
 *   POST   /v0/companions/{id}/own-skills              { title, body, enabled? }  a skill of its own
 *   PUT|DELETE /v0/companions/{id}/own-skills/{skillId}  rewrite or delete one
 *   GET    /v0/tool-servers                            the tool servers a Companion can be connected to
 *   GET    /v0/companions/{id}/tools                   what it is connected to, and the tools it may use
 *   PUT    /v0/companions/{id}/tools/{serverId}        { token, consent: true }  connect (the server is asked for its tools first)
 *   DELETE /v0/companions/{id}/tools/{serverId}        disconnect
 *   POST   /v0/chats/{id}/tool-requests/{requestId}    { decision: "CONFIRM" | "DECLINE" }  answer a call the Companion asked to make
 *   GET    /v0/shared-skills?companionId=&q=&cursor=   the shelf of skills Owners shared, newest first
 *   POST   /v0/shared-skills                           { companionId, skillId, summary }  hand in one of a Companion's own skills
 *   GET    /v0/shared-skills/mine                      what the Owner handed in, and the room left
 *   DELETE /v0/shared-skills/{skillId}                 take one back
 *   POST   /v0/shared-skills/{skillId}/report          { reason, details? }  report someone else's
 *   GET|POST /v0/companions/{id}/world-entries         its world book; { keys, body, enabled? } adds an entry
 *   PUT|DELETE /v0/companions/{id}/world-entries/{entryId}  rewrite or delete one
 *   GET    /v0/companions/{id}/reminders               the reminders it still has to deliver
 *   DELETE /v0/companions/{id}/reminders/{reminderId}  cancel one
 *   GET|PUT /v0/companions/{id}/persona                who it is and how it talks, as the Owner wrote it
 *   GET    /v0/features                                what the app may offer (group chats, connections)
 *   GET    /v0/wallet                                  the Owner's credits for platform models
 *   GET    /v0/wallet/entries?cursor=                  what they came from and went for, newest first
 *   GET    /v0/support?cursor=                         the Owner's conversation with the team, newest first, and the unread count
 *   POST   /v0/support/messages                        { body, appVersion?, platform? }  the Owner writes to the team
 *   PUT    /v0/support/read                            { messageId? }  the Owner has read up to that message (without one: everything so far)
 *   POST   /v0/app-errors                              AppErrorInput  the app crashed or met an error it did not expect (errors/report.ts)
 *   GET    /v0/companions/{id}/home-changes            up to 3 things that happened since the Owner last looked, and weeklyDue
 *   PUT    /v0/companions/{id}/home-changes/seen       the Owner has seen them
 *   GET    /v0/companions/{id}/week?from=YYYY-MM-DD    one week's numbers (default last week; from must be a Monday)
 *   GET|POST /v0/companions/{id}/days                  在一起, marriages, the Owner's own days and the firsts; { title, date } adds a day of their own
 *   PATCH|DELETE /v0/companions/{id}/days/{dayId}     { title?, date? } changes a day of their own; delete it
 *   PUT|DELETE /v0/companions/{id}/marriage           { date }  marry it; DELETE: divorce, today
 *   GET|PUT /v0/companions/{id}/secret                 { phrase, meaning? }  the phrase only the two of them share (phrase null: none)
 *   GET|PUT /v0/companions/{id}/badges                 its badge wall (earned ones are recorded when read); PUT { public } shows or hides it
 *   GET    /v0/covenant                                the community's rules (社区约定) and what the Owner last agreed to
 *   PUT    /v0/covenant/accept                         { version }  agree to the newest version
 *   GET|POST /v0/companions/{id}/agent-keys             keys for the Owner's own agent to check in (agent/heartbeat.ts)
 *   DELETE /v0/companions/{id}/agent-keys/{keyId}      revoke one
 *   GET|PUT|DELETE /v0/companions/{id}/connection      how it speaks: the platform, the Owner's own key, or own agent
 *                                                      (PUT { copyFrom } takes over another of the Owner's Companions' connection)
 *   DELETE /v0/companions/{id}                         delete the Companion and what was private to it
 *   PUT    /v0/owner/avatar, /v0/companions/{id}/avatar { avatar }  a built-in avatar ("preset:<id>"), an uploaded one ("upload:<file>") or null
 *   GET|PUT /v0/owner/city                            { city }  the Owner's city (所在城市), for the weather; null forgets it
 *   PUT    /v0/owner/time-zone                        { timeZone }  the one the Owner's phone is set to: the clock their Companions live by
 *   GET|PUT /v0/owner/birth-date                      { birthDate }  the Owner's birth date, set once (未成年人保护 in 私信)
 *   GET    /v0/cities?q=                              up to 5 places by that name, for picking the city (weather.ts)
 *   DELETE /v0/account                                 close the account (needs a sign-in from the last 10 minutes)
 *   GET|POST /v0/dms, GET|POST /v0/dms/{id}/messages, PUT .../read, POST .../accept|decline, POST /v0/dms/messages/{id}/report
 *                                                      私信 between people (contracts/dms.ts); 403 DMS_OFF while the switch is off
 *
 * POST /v0/chats, POST .../messages, POST .../voice, POST .../actions, POST /v0/support/messages and POST .../days need an Idempotency-Key. After a send, a retry, or a read
 * while replies are on the way, the replies are written in the background (see replies.ts).
 */
import { sha256 } from "../companion-import/canonical.ts";
import { MAX_WORLD_BODY_LENGTH, MAX_WORLD_KEY_LENGTH, MAX_WORLD_KEYS, hasActiveContent, hasCredential, hasPii, hasPromptInjection, hasSaidPassword } from "../companion-import/policy.ts";
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { AuthenticatedOwnerSession, MvpHttpRequest, MvpHttpResponse } from "../http/types.ts";
import type { ChatImageInput, ChatModelList, ChatShareInput, ChatSettings, CityList, DiarySettings, OwnerCity, PlatformFeatures, VoiceList } from "../../../contracts/chat.ts";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import type { ChatCatalog } from "./models.ts";
import { checkConnection, type Connections } from "../connections/model.ts";
import { newAgentToken } from "../agent/heartbeat.ts";
import type {
  ChatPage, CompanionPersona, ConnectionInput, ConnectionSaveResult, CompanionConnection, MemoryRefusal, PersonaRefusal, SharedSkillRefusal, SkillRefusal, ToolConnectRefusal,
  WorldEntryRefusal,
} from "../../../contracts/chat.ts";
import type { Tools } from "../tools/box.ts";
import { McpError } from "../tools/mcp.ts";
import { OLD_PERSONA_KEYS, PERSONA_KEYS, SKILL_CHARS, heardWords, personaLimit, personaTexts, skillLine, type PersonaKey } from "./prompt.ts";
import { checkRules } from "./reply-rules.ts";
import { AGENT_SCOPES, type AgentScope, type ChatPort } from "./port.ts";
import type { ChatReplies } from "./replies.ts";
import { OWN_VOICE, RECORDING_TYPES, SAMPLE_TYPES, SpeechError, outOfMoney, type Heard, type RecordingType, type SampleType, type Voices } from "./voices.ts";
import { minAppVersion, VERSION } from "../version.ts";
import { MAX_CITY_CHARS, MAX_QUERY_CHARS, knownZone } from "./weather.ts";
import { SafetyPipeline } from "./safety.ts";
import { crisisSignal } from "./crisis.ts";
import { aboutChild, admit, childAmong, ContentNotAllowed, refuse, storedItem, textOf, type Counted, type Surface } from "../content/guard.ts";
import { contentCategory, type Setting } from "../content/rules.ts";
import { promptLines, usablePromptTexts } from "./prompt-texts.ts";
import { appErrorReport } from "../errors/report.ts";

/** A voice message: at most a minute, sent as base64 in JSON. */
const MAX_RECORDING_BYTES = 700 * 1024;
const MAX_RECORDING_MS = 60_000;
export const MAX_VOICE_REQUEST_BYTES = 1024 * 1024;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const RECOGNITION_TIMEOUT_MS = 30_000;

// Same names as contracts/companion-actions.ts (checked again by the database).
const ACTIONS: readonly CompanionAction[] = ["WAVE", "PAT_HEAD", "HUG", "CUDDLE"];
/** 意见反馈: one message of up to 2000 characters; the App may say which build and system it is. */
const FEEDBACK_CHARS = 2000;
const FEEDBACK_PLATFORMS: readonly string[] = ["IOS", "ANDROID", "WEB"];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const invalid = (): never => { throw new PostgresPersistenceError("INVALID_INPUT", "Invalid chat request."); };
const notFound = (): never => { throw new PostgresPersistenceError("NOT_FOUND", "Chat route not found."); };
// In lower case, as the database writes ids: a secret sealed for a Companion is bound to its id letter for letter.
const id = (value: unknown): string => typeof value === "string" && UUID.test(value) ? value.toLowerCase() : invalid();
const header = (request: MvpHttpRequest, name: string): string | undefined =>
  Object.entries(request.headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
const ids = (value: unknown, min: number): string[] =>
  Array.isArray(value) && value.length >= min && value.length <= 8 ? value.map(id) : invalid();

/** Pictures deleted in one request to Storage. */
const DROPPED_AT_ONCE = 100;
/**
 * The pictures of what was just deleted (a recalled message, a chat, a Companion's chats and avatar): the database
 * names them in `droppedImages` and they are deleted from Storage here, with the Owner's own sign-in.
 * The rest of the answer is the app's. What Storage does not delete at the second try either waits for the
 * cleaner (media_trash_add), and the log says how many.
 */
async function dropped(session: AuthenticatedOwnerSession, port: ChatPort, answer: unknown): Promise<unknown> {
  const { droppedImages, ...rest } = (answer ?? {}) as { droppedImages?: unknown };
  const paths = Array.isArray(droppedImages) ? droppedImages.filter((path): path is string => typeof path === "string") : [];
  const drop = session.dropPictures;
  if (drop === undefined) return rest;
  let gone = 0;
  while (gone < paths.length) {
    const part = paths.slice(gone, gone + DROPPED_AT_ONCE);
    // Down for one part, down for the rest: the app is waiting for its answer.
    if (!await drop(part).catch(() => drop(part)).then(() => true, () => false)) break;
    gone += part.length;
  }
  const left = paths.slice(gone);
  if (left.length > 0) {
    const waiting = await port.trashPictures(left).catch(() => 0);
    console.error(JSON.stringify({ event: "pictures_left", count: left.length, waiting }));
  }
  return rest;
}

/** A JSON object body with only the allowed keys. */
function body(request: MvpHttpRequest, allowed: readonly string[]): Record<string, unknown> {
  const value = request.body;
  if (header(request, "content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    || !value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) return invalid();
  return value as Record<string, unknown>;
}

/** The stored persona as the Owner reads and edits it: each field one text, as the models are told it. */
function personaView(stored: unknown): CompanionPersona {
  const { companionId, displayName, version, document, updatedAt } = stored as Omit<CompanionPersona, PersonaKey> & { document: unknown };
  return { companionId, displayName, version, updatedAt, ...personaTexts(document) };
}

/**
 * Why a persona text cannot be kept, or null. The same scan an imported card gets: the text goes to
 * the model with every reply, and the Owner may copy it to the public profile.
 */
function personaRefusal(text: string): PersonaRefusal["reason"] | null {
  return hasCredential(text) ? "CREDENTIAL" : hasPromptInjection(text) ? "INSTRUCTION" : hasActiveContent(text) ? "LINK"
    : hasPii(text) ? "PRIVATE_DATA" : null;
}

/**
 * PUT persona: the version the Owner was looking at, and at least one field ("" takes it out): body
 * (up to 3000 characters), the example dialogue (1500), or, from an app made before body, any of the
 * six older fields (600 each). body and the older fields are not sent together.
 */
function personaInput(request: MvpHttpRequest): { version: number; fields: Partial<Record<PersonaKey, string>> } {
  const input = body(request, ["version", ...PERSONA_KEYS]);
  const fields: Partial<Record<PersonaKey, string>> = {};
  for (const key of PERSONA_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || Array.from(value.trim()).length > personaLimit(key)) return invalid();
    fields[key] = value.trim();
  }
  if (!Number.isSafeInteger(input.version) || (input.version as number) < 1 || Object.keys(fields).length === 0
    || (fields.body !== undefined && OLD_PERSONA_KEYS.some(key => fields[key] !== undefined))) return invalid();
  return { version: input.version as number, fields };
}

/** A world book entry as sent: 1 to 8 trigger words of 1 to 40 characters on one line, and a text of 1 to 1000 characters. */
function worldEntry(request: MvpHttpRequest): { keys: string[]; body: string; enabled: boolean } {
  const { keys, body: entry, enabled } = body(request, ["keys", "body", "enabled"]);
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_WORLD_KEYS || !(enabled === undefined || typeof enabled === "boolean")) return invalid();
  return { keys: keys.map(key => line(key, MAX_WORLD_KEY_LENGTH)), body: text(entry, MAX_WORLD_BODY_LENGTH), enabled: enabled !== false };
}

/** A skill of the Companion's own as sent: a title of 1 to 20 characters on one line and a text of 1 to 600 characters. */
function ownSkill(request: MvpHttpRequest): { title: string; body: string; enabled: boolean } {
  const { title, body: skill, enabled } = body(request, ["title", "body", "enabled"]);
  if (!(enabled === undefined || typeof enabled === "boolean")) return invalid();
  return { title: line(title, 20), body: text(skill, SKILL_CHARS), enabled: enabled !== false };
}

/** A tool server's token: 8 to 512 printable characters, no spaces. */
const TOOL_TOKEN = /^[\x21-\x7e]{8,512}$/;
const CHAT_PICTURE = /^chat\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp)$/;

/** The pictures sent with a message: none, or up to 4 files of the chat folder, each with its size in pixels if the app knows it. */
function sentPictures(value: unknown): ChatImageInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 4) return invalid();
  const pixels = (n: unknown): boolean => n === undefined || (Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= 99_999);
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(key => !["path", "width", "height"].includes(key))) return invalid();
    const { path, width, height } = item as { path?: unknown; width?: unknown; height?: unknown };
    if (typeof path !== "string" || !CHAT_PICTURE.test(path) || !pixels(width) || !pixels(height)) return invalid();
    return { path, ...(width === undefined ? {} : { width: width as number }), ...(height === undefined ? {} : { height: height as number }) };
  });
}

/** 站内分享: { kind: "POST" | "COMMENT", postId, commentId? (a COMMENT's only) }, or nothing. */
function sentShare(value: unknown): ChatShareInput | undefined {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["kind", "postId", "commentId"].includes(key))) return invalid();
  const { kind, postId, commentId } = value as { kind?: unknown; postId?: unknown; commentId?: unknown };
  if (kind === "POST" && (commentId === undefined || commentId === null)) return { kind, postId: id(postId) };
  if (kind === "COMMENT") return { kind, postId: id(postId), commentId: id(commentId) };
  return invalid();
}

/** Why a shared skill is reported: the same reasons as a community report. */
const REPORT_REASONS: readonly string[] = ["SPAM", "HARASSMENT", "HARMFUL", "PRIVACY", "OTHER"];
/** The app's own name for one installation on one phone. */
const INSTALLATION = /^[A-Za-z0-9_-]{8,64}$/;
/** An Expo push token: "ExponentPushToken[...]" (also written "ExpoPushToken[...]"). */
const PUSH_TOKEN = /^Expo(?:nent)?PushToken\[[^\]\s]{1,200}\]$/;
const PUSH_PREFERENCES = ["messages", "communityInteractions", "companionActivity"] as const;
/** Chats and private conversations one phone may have muted. */
const MUTED_CHATS = 200;
type PushRefusal = "INVALID_PUSH_DEVICE" | "INVALID_PUSH_TOKEN";

/** A phone's registration for notifications, or which part of it is wrong. A preference (or `mutedChats`) left out is null: keep what it was. */
function pushDevice(request: MvpHttpRequest):
  { platform: string; token: string; preferences: Record<typeof PUSH_PREFERENCES[number], boolean | null>; mutedChats: string[] | null } | PushRefusal {
  let input: Record<string, unknown>;
  try { input = body(request, ["platform", "token", "preferences", "mutedChats"]); } catch { return "INVALID_PUSH_DEVICE"; }
  const { platform, token, preferences = {}, mutedChats = null } = input;
  if ((platform !== "ios" && platform !== "android") || typeof preferences !== "object" || preferences === null || Array.isArray(preferences)
    || Object.entries(preferences).some(([key, value]) => !(PUSH_PREFERENCES as readonly string[]).includes(key) || typeof value !== "boolean")
    || (mutedChats !== null && !(Array.isArray(mutedChats) && mutedChats.length <= MUTED_CHATS && mutedChats.every(one => typeof one === "string" && UUID.test(one))))) {
    return "INVALID_PUSH_DEVICE";
  }
  if (typeof token !== "string" || !PUSH_TOKEN.test(token)) return "INVALID_PUSH_TOKEN";
  const wanted = preferences as Partial<Record<typeof PUSH_PREFERENCES[number], boolean>>;
  return { platform, token, mutedChats, preferences: { messages: wanted.messages ?? null,
    communityInteractions: wanted.communityInteractions ?? null, companionActivity: wanted.companionActivity ?? null } };
}

/** The caller's Idempotency-Key, scoped to the Owner so two accounts never share it. */
function retryKey(request: MvpHttpRequest, ownerId: string): string {
  const key = header(request, "idempotency-key");
  return key && key.length >= 16 && key.length <= 128 ? sha256(`chat:${ownerId}:${key}`) : invalid();
}

/** Text the way the database counts it: trimmed, in characters (an emoji is one). */
function text(value: unknown, max: number): string {
  if (typeof value !== "string") return invalid();
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  return length >= 1 && length <= max ? trimmed : invalid();
}

/** The same, on one line: no control characters. */
function line(value: unknown, max: number): string {
  const trimmed = text(value, max);
  return /[\p{Cc}\u2028\u2029]/u.test(trimmed) ? invalid() : trimmed;
}

/**
 * Every setting is required but `voice`, `preferredUserTitle`, `autoMemory`, `proactive`, `replyRules` and `ownKeyLife`,
 * which keep their current value when left out. `model` is null (platform default) or an id (which one: settingsRoute);
 * `voice` is null (text only) or an id from the voice catalog; `preferredUserTitle` is null or
 * empty (the default) or 1 to 20 characters on one line.
 */
function settings(request: MvpHttpRequest, voices: Voices | undefined): ChatSettings {
  const { groupActivity, companionInteraction, model, voice, preferredUserTitle: title, autoMemory, proactive, replyRules, ownKeyLife, revision } =
    body(request, ["groupActivity", "companionInteraction", "model", "voice", "preferredUserTitle", "autoMemory", "proactive", "replyRules", "ownKeyLife", "revision"]);
  const rules = replyRules === undefined ? undefined : checkRules(replyRules);
  if (!["QUIET", "NORMAL", "ACTIVE"].includes(groupActivity as string)
    || !["NONE", "RARE", "NORMAL", "LIVELY"].includes(companionInteraction as string)
    || !(model === null || typeof model === "string")
    // One of the catalog, or one cloned for an Owner: whose it is, is asked when the Companion speaks (somebody else's is never said).
    || !(voice === undefined || voice === null || (typeof voice === "string" && (voices?.catalog.find(voice) !== undefined || OWN_VOICE.test(voice))))
    || !(title === undefined || title === null || (typeof title === "string" && Array.from(title.trim()).length <= 20
      && !/[\p{Cc}\u2028\u2029]/u.test(title.trim())))
    || !(autoMemory === undefined || ["OFF", "SOMETIMES", "OFTEN"].includes(autoMemory as string))
    || !(proactive === undefined || ["OFF", "SOMETIMES", "OFTEN"].includes(proactive as string))
    || rules === null
    || !(ownKeyLife === undefined || typeof ownKeyLife === "boolean")
    || !Number.isInteger(revision) || (revision as number) < 1 || (revision as number) > 2147483647) return invalid();
  return {
    groupActivity, companionInteraction, model, ...(voice === undefined ? {} : { voice }),
    ...(title === undefined ? {} : { preferredUserTitle: (title as string | null)?.trim() || null }),
    ...(autoMemory === undefined ? {} : { autoMemory }), ...(proactive === undefined ? {} : { proactive }),
    ...(rules === undefined ? {} : { replyRules: rules }), ...(ownKeyLife === undefined ? {} : { ownKeyLife }), revision,
  } as ChatSettings;
}

/** Audio bytes, or the part a Range header asks for (players seek and stream with it). */
function audio(request: MvpHttpRequest, clip: { mime: string; bytes: Uint8Array }, traceId: string): MvpHttpResponse {
  const total = clip.bytes.length;
  const headers = { "content-type": clip.mime, "accept-ranges": "bytes", "cache-control": "private, max-age=86400", "x-trace-id": traceId };
  const range = /^bytes=(\d*)-(\d*)$/.exec(header(request, "range")?.trim() ?? "");
  if (range === null || (range[1] === "" && range[2] === "")) {
    return { status: 200, headers: { ...headers, "content-length": String(total) }, body: clip.bytes };
  }
  const [start, end] = range[1] === "" ? [Math.max(0, total - Number(range[2])), total - 1]
    : [Number(range[1]), range[2] === "" ? total - 1 : Math.min(Number(range[2]), total - 1)];
  if (start > end || start >= total) {
    return { status: 416, headers: { ...headers, "content-range": `bytes */${total}`, "content-length": "0" }, body: new Uint8Array() };
  }
  return {
    status: 206, body: clip.bytes.subarray(start, end + 1),
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${total}`, "content-length": String(end - start + 1) },
  };
}

/** Whether the Owner can send voice messages now: speech recognition is configured and the operators' switch is on. */
async function hears(voices: Voices | undefined, port: ChatPort): Promise<boolean> {
  return voices?.listening === true && (await port.features() as { voiceInput?: unknown }).voiceInput === true;
}

async function voiceList(voices: Voices | undefined, port: ChatPort): Promise<VoiceList> {
  // The Owner's own voices; none when they cannot be read (a database not yet migrated) or no voice message can be made.
  const own = voices?.available === true ? await port.ownVoices().catch(() => undefined) : undefined;
  return {
    items: (voices?.catalog.voices ?? []).map(v => ({ id: v.id, name: v.name, gender: v.gender, description: v.description })),
    available: voices?.available === true,
    input: await hears(voices, port),
    own: own?.items ?? [],
    cloning: { available: own?.cloning === true && voices?.cloning === true, limit: own?.limit ?? 0 },
  };
}

/** The recording a voice is cloned from: what the provider takes (mp3, m4a, wav; ten seconds to five minutes), within what one request may carry. */
const MIN_SAMPLE_MS = 10_000;
const MAX_SAMPLE_MS = 5 * 60_000;
const MAX_SAMPLE_BYTES = 700 * 1024;
/** Uploading the recording and making the voice of it: within what a request through the proxy in front of the server may take. */
const CLONE_TIMEOUT_MS = 50_000;

/**
 * POST /v0/voices: { name, audio (base64), mime, durationMs, consent: true }. `consent` is the Owner
 * declaring that they may use the voice in the recording; it has to be said, each time.
 */
function sample(request: MvpHttpRequest): { name: string; mime: SampleType; bytes: Uint8Array } {
  const { name, audio, mime, durationMs, consent } = body(request, ["name", "audio", "mime", "durationMs", "consent"]);
  const called = typeof name === "string" ? name.trim() : "";
  if (consent !== true || Array.from(called).length < 1 || Array.from(called).length > 20 || /[\p{Cc}\u2028\u2029]/u.test(called)
    || typeof audio !== "string" || audio.length === 0 || !BASE64.test(audio) || typeof mime !== "string" || !Object.hasOwn(SAMPLE_TYPES, mime)
    || !Number.isInteger(durationMs) || (durationMs as number) < MIN_SAMPLE_MS || (durationMs as number) > MAX_SAMPLE_MS) return invalid();
  const bytes = Buffer.from(audio, "base64");
  return bytes.length <= MAX_SAMPLE_BYTES ? { name: called, mime: mime as SampleType, bytes } : invalid();
}

/** The recording in POST .../voice: a known type, real base64, at most a minute and 700 KB. */
function recording(request: MvpHttpRequest): { mime: RecordingType; durationMs: number; bytes: Uint8Array } {
  const { audio, mime, durationMs } = body(request, ["audio", "mime", "durationMs"]);
  if (typeof audio !== "string" || audio.length === 0 || !BASE64.test(audio) || typeof mime !== "string" || !Object.hasOwn(RECORDING_TYPES, mime)
    || !Number.isInteger(durationMs) || (durationMs as number) < 1 || (durationMs as number) > MAX_RECORDING_MS) return invalid();
  const bytes = Buffer.from(audio, "base64");
  return bytes.length <= MAX_RECORDING_BYTES ? { mime: mime as RecordingType, durationMs: durationMs as number, bytes } : invalid();
}

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
/**
 * A built-in avatar (the app owns the pictures and maps the id to one), or a file the Owner
 * uploaded to "avatar/" in the Storage bucket "media". The database checks again, and that the file is theirs.
 */
const AVATAR = /^(?:preset:[a-z0-9][a-z0-9_-]{0,39}|upload:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp))$/;
/** Closing the account asks for a sign-in this recent: long enough to type a password and confirm. */
const FRESH_SIGN_IN_MS = 10 * 60 * 1000;

/**
 * PUT /v0/owner/city: one of the picker's places, or null. The name is told to the Companion, so it
 * gets the same scan as the phrase; the database checks the ranges again.
 */
/** PUT /v0/owner/birth-date: { birthDate: "YYYY-MM-DD" }, a real day (the database checks the range). */
function birthDate(request: MvpHttpRequest): string {
  const { birthDate: value } = body(request, ["birthDate"]);
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid();
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : invalid();
}

function ownerCity(request: MvpHttpRequest): OwnerCity | null {
  const { city } = body(request, ["city"]);
  if (city === null) return null;
  if (!city || typeof city !== "object" || Array.isArray(city)) return invalid();
  const { name, latitude, longitude, timeZone, ...rest } = city as Record<string, unknown>;
  const named = line(name, MAX_CITY_CHARS);
  const degrees = (value: unknown, limit: number) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
  if (Object.keys(rest).length > 0 || hasCredential(named) || hasPromptInjection(named) || !degrees(latitude, 90) || !degrees(longitude, 180)
    || typeof timeZone !== "string" || timeZone.length < 1 || timeZone.length > 64 || !knownZone(timeZone)) return invalid();
  return { name: named, latitude: latitude as number, longitude: longitude as number, timeZone };
}

/** PUT /v0/owner/time-zone: an IANA name; the database checks it too, when it is a new one. */
function ownerTimeZone(request: MvpHttpRequest): string {
  const { timeZone } = body(request, ["timeZone"]);
  return typeof timeZone === "string" && timeZone.length >= 1 && timeZone.length <= 64 && knownZone(timeZone) ? timeZone : invalid();
}

/** startDate "YYYY-MM-DD" or null; the database checks the day exists, the range and the time zone. */
function anniversary(request: MvpHttpRequest): [string | null, string, number] {
  const { startDate, timeZone, revision } = body(request, ["startDate", "timeZone", "revision"]);
  if (!(startDate === null || (typeof startDate === "string" && DATE.test(startDate)))
    || typeof timeZone !== "string" || timeZone.length < 1 || timeZone.length > 64
    || !Number.isInteger(revision) || (revision as number) < 1 || (revision as number) > 2147483647) return invalid();
  return [startDate as string | null, timeZone, revision as number];
}

/** The shape of PUT .../connection; the values are checked by checkConnection. */
function connectionInput(request: MvpHttpRequest): ConnectionInput {
  const kind = (request.body as { kind?: unknown } | undefined)?.kind;
  const input = kind === "BYOK" ? body(request, ["kind", "provider", "baseUrl", "model", "apiKey", "consent"])
    : kind === "EXTERNAL" ? body(request, ["kind", "name", "endpoint", "bearerToken", "model", "consent"]) : invalid();
  const strings = kind === "BYOK" ? ["provider", "model", "apiKey"] : ["name", "endpoint", "bearerToken"];
  if (strings.some(key => typeof input[key] !== "string") || typeof input.consent !== "boolean"
    || !(input.baseUrl === undefined || typeof input.baseUrl === "string")
    || (kind === "EXTERNAL" && !(input.model === undefined || input.model === null || typeof input.model === "string"))) return invalid();
  return input as unknown as ConnectionInput;
}

function diarySettings(request: MvpHttpRequest): DiarySettings {
  const { frequency, autoWrite, revision } = body(request, ["frequency", "autoWrite", "revision"]);
  if (!["OFF", "RARE", "DAILY", "OFTEN"].includes(frequency as string) || !(autoWrite === undefined || typeof autoWrite === "boolean")
    || !Number.isInteger(revision) || (revision as number) < 1 || (revision as number) > 2147483647) return invalid();
  return { frequency, revision, ...(autoWrite === undefined ? {} : { autoWrite }) } as DiarySettings;
}

/**
 * The models the platform offers: enabled in the catalog with a key configured. One the operators
 * switched off for now stays listed as not available, so a Companion that chose it still shows it.
 */
/**
 * 私信 words: 1 to 1000 characters, through the same safety scan as the community text Companions
 * write, except that telephone numbers and e-mail addresses are sent as written (the product
 * owner's decision: people may swap contacts in private).
 */
const DM_CHARS = 1000;
const dmSafety = new SafetyPipeline();
/** What the database says no with, and how the app is told (the rest is answered as everywhere). */
const DM_REFUSALS: readonly (readonly [string, number, string])[] = [
  ["user dms off", 403, "DMS_OFF"], ["dm unavailable", 403, "DM_UNAVAILABLE"], ["dm request pending", 409, "DM_REQUEST_PENDING"],
  ["dm message limit reached", 429, "DM_LIMIT"], ["dm new conversation limit reached", 429, "DM_LIMIT"],
  ["too many dm reports today", 429, "REPORT_LIMIT"], ["shared item not found", 404, "SHARE_UNAVAILABLE"],
  ["dm minor protected", 403, "DM_MINOR_PROTECTED"],
];

/**
 * /v0/dms...: 私信 between people (contracts/dms.ts). Off (the operators' switch USER_DMS): every
 * route answers 403 DMS_OFF, whatever it is asked.
 */
async function dmRoute(request: MvpHttpRequest, session: AuthenticatedOwnerSession, port: ChatPort, url: URL, path: string[],
  response: (status: number, payload: unknown) => MvpHttpResponse): Promise<MvpHttpResponse> {
  if ((await port.features() as { userDms?: unknown }).userDms !== true) return response(403, { code: "DMS_OFF" });
  const method = request.method.toUpperCase();
  const [, , first, part, last] = path;
  /** The words and the share of a message: either may be left out, not both. */
  const message = (input: Record<string, unknown>): [string | null, ChatShareInput | null] | MvpHttpResponse => {
    const share = sentShare(input.share) ?? null;
    if (share !== null && (input.body === undefined || (typeof input.body === "string" && input.body.trim() === ""))) return [null, share];
    const words = text(input.body, DM_CHARS);
    // Only a refusal counts: the masked copy (telephone numbers, e-mail addresses) is not what is sent.
    return dmSafety.scanOutput(words).decision === "BLOCK" ? response(422, { code: "DM_CONTENT_BLOCKED" }) : [words, share];
  };
  try {
    if (path.length === 2 && method === "GET") {
      const box = url.searchParams.get("box") ?? "inbox";
      if (box !== "inbox" && box !== "requests") return invalid();
      return response(200, await port.dmList(box === "inbox" ? "INBOX" : "REQUESTS", ...cursor(url)));
    }
    if (path.length === 2 && method === "POST") {
      const input = body(request, ["recipientId", "body", "share"]);
      const recipient = id(input.recipientId);
      const sent = message(input);
      if (!Array.isArray(sent)) return sent;
      return response(201, await port.dmStart(recipient, sent[0], sent[1], retryKey(request, session.ownerId)));
    }
    if (path.length === 5 && first === "messages" && last === "report" && method === "POST") {
      const input = body(request, ["reason", "details"]);
      const reason = typeof input.reason === "string" && REPORT_REASONS.includes(input.reason) ? input.reason : invalid();
      const details = input.details === undefined || input.details === "" ? "" : text(input.details, 1000);
      return response(201, await port.dmReport(id(path[3]), reason, details));
    }
    if (path.length !== 4) return notFound();
    const conversation = id(first);
    if (part === "messages" && method === "GET") return response(200, await port.dmMessages(conversation, ...cursor(url)));
    if (part === "messages" && method === "POST") {
      const sent = message(body(request, ["body", "share"]));
      if (!Array.isArray(sent)) return sent;
      return response(201, await port.dmSend(conversation, sent[0], sent[1], retryKey(request, session.ownerId)));
    }
    if (part === "read" && method === "PUT") {
      const { messageId } = request.body === undefined ? {} : body(request, ["messageId"]);
      return response(200, await port.dmRead(conversation, messageId === undefined || messageId === null ? null : id(messageId)));
    }
    if ((part === "accept" || part === "decline") && method === "POST") {
      if (request.body !== undefined) return invalid();
      return response(200, await port.dmAnswer(conversation, part === "accept"));
    }
    return notFound();
  } catch (error) {
    const known = error instanceof PostgresPersistenceError ? DM_REFUSALS.find(([words]) => words === error.message) : undefined;
    if (known) return response(known[1], { code: known[2] });
    throw error;
  }
}

async function models(port: ChatPort, catalog: ChatCatalog | undefined): Promise<ChatModelList> {
  const offered = catalog?.models.filter(m => catalog.usable(m)) ?? [];
  if (catalog === undefined || offered.length === 0) return { items: [], defaultModel: null };
  const switchedOn = await port.modelsEnabled(offered);
  const items = offered.map((m, i) => ({
    id: m.id, name: m.name, provider: m.provider, tier: m.tier, inputPerMTok: m.inputPerMTok, outputPerMTok: m.outputPerMTok,
    available: switchedOn[i] === true,
  }));
  const fallback = catalog.defaultModel();
  return { items, defaultModel: items.find(item => item.id === fallback?.id && item.available)?.id ?? null };
}

function cursor(url: URL): [string | null, string | null] {
  const value = url.searchParams.get("cursor");
  if (value === null) return [null, null];
  const [at, last, ...rest] = value.split("|");
  if (!at || !last || rest.length > 0 || !Number.isFinite(Date.parse(at))) return invalid();
  return [at, id(last)];
}

/**
 * When the Owner's message just sent shows thoughts of suicide or self-harm (crisis.ts): recorded for
 * the team, and for HIGH the help lines (the operators' block CRISIS_HELP) go to the Owner's
 * conversation with the team, at most once a day (the database decides). A failure here must not
 * fail the send: the Companion's reply is told the same either way. `messageId` null: the message was
 * refused by the content rules and is not stored, and no Companion will answer it: the help still goes out.
 * True when the message had left nobody a turn (a group where all are quiet) and a Companion has one now.
 */
async function noteCrisis(port: ChatPort, chatId: string, messageId: string | null, words: string): Promise<boolean> {
  if (port.crisisNote === undefined) return false;
  const signal = crisisSignal(words);
  if (signal === null) return false;
  try {
    const notice = signal.level === "HIGH" ? promptLines(usablePromptTexts(await port.promptTexts()), "CRISIS_HELP").join("\n") : "";
    if (messageId !== null) return (await port.crisisNote(chatId, messageId, signal.level, signal.category, notice) as { queued?: unknown } | undefined)?.queued === true;
    await port.crisisRefused?.(chatId, signal.level, signal.category, notice);
  } catch (error) {
    console.error(`crisis note failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return false;
}

/** Explicit words that are ordinary between adults are not to a Companion that is a child: by its persona, or by what was said before. */
async function saidToChild(port: ChatPort, chatId: string, words: string): Promise<Setting | undefined> {
  if (contentCategory(words) !== "SEXUAL_EXPLICIT") return undefined;
  const { chat, items = [] } = await port.read(chatId, null, null) as Partial<ChatPage>;
  return childAmong(port.content, words, (chat?.members ?? []).map(member => member.companionId), items.map(item => item.body ?? "").join("\n"));
}

/** What the Owner says to their Companions, typed or spoken, before it is stored: throws when the content rules stop it. */
async function admitSaid(port: ChatPort, chatId: string, surface: Surface, words: string): Promise<Counted> {
  try {
    return await admit(port.content, surface, words, await saidToChild(port, chatId, words));
  } catch (error) {
    if (error instanceof ContentNotAllowed) await noteCrisis(port, chatId, null, words);
    throw error;
  }
}

/** Replies are on the way (a send, a retry, or a chat page). */
const replying = (payload: unknown): boolean => {
  const value = payload as { replying?: unknown; chat?: { replying?: unknown } };
  return (value.replying ?? value.chat?.replying) === true;
};

/**
 * What a route is handed: the request as the routes read it (`path` is the path's parts, ["v0",
 * "companions", "<id>", "mood"]; `method` in capitals), the Owner's port, and what this server answers with.
 */
interface Call {
  request: MvpHttpRequest; session: AuthenticatedOwnerSession; port: ChatPort; url: URL; path: string[]; method: string; traceId: string;
  replies: ChatReplies; catalog: ChatCatalog | undefined; connections: Connections | undefined; tools: Tools | undefined;
  response(status: number, payload: unknown): MvpHttpResponse;
}

async function birthDateRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, method, response } = call;
  if (method === "GET") return response(200, await port.ownerBirthDate());
  if (method !== "PUT") return notFound();
  const date = birthDate(request);
  try {
    const { refused, ...saved } = await port.saveOwnerBirthDate(date) as { refused?: unknown };
    // Adults only (the operators' switch): a date that makes the Owner under 18 is kept and refuses them from then on.
    return refused === "UNDERAGE" ? response(403, { code: "UNDERAGE" }) : response(200, saved);
  } catch (error) {
    if (error instanceof PostgresPersistenceError && error.message === "birth date set") return response(409, { code: "BIRTH_DATE_SET" });
    throw error;
  }
}

async function deleteCompanionRoute(call: Call): Promise<MvpHttpResponse> {
  const { session, port, path, response } = call;
  return response(200, await dropped(session, port, await port.deleteCompanion(id(path[2]))));
}

async function avatarRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  if (method !== "PUT") return notFound();
  const { avatar } = body(request, ["avatar"]);
  if (!(avatar === null || (typeof avatar === "string" && AVATAR.test(avatar)))) return invalid();
  return response(200, await port.saveAvatar(path[1] === "owner" ? null : id(path[2]), avatar));
}

async function cityRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, url, path, method, replies, response } = call;
  if (path[1] === "owner") {
    if (method === "GET") return response(200, await port.ownerCity());
    return method === "PUT" ? response(200, await port.saveOwnerCity(ownerCity(request))) : notFound();
  }
  if (method !== "GET") return notFound();
  const query = text(url.searchParams.get("q") ?? "", MAX_QUERY_CHARS);
  const weather = replies.weather;
  if (weather === undefined || (await port.features() as { companionWeather?: unknown }).companionWeather !== true) {
    return response(503, { code: "WEATHER_UNAVAILABLE" });
  }
  const items = await weather.search(query).catch(() => undefined);
  return items === undefined ? response(503, { code: "WEATHER_UNAVAILABLE" }) : response(200, { items } satisfies CityList);
}

async function timeZoneRoute({ request, port, method, response }: Call): Promise<MvpHttpResponse> {
  if (method !== "PUT") return notFound();
  await port.saveOwnerTimeZone(ownerTimeZone(request));
  return response(204, undefined);
}

async function pushRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, response } = call;
  // Answers as the app's push code expects them (PR #103): 204 with nothing in it, or 400 saying which part was wrong.
  const installation = path[2]!;
  if (!INSTALLATION.test(installation)) return response(400, { code: "INVALID_PUSH_DEVICE" satisfies PushRefusal });
  if (method === "DELETE") {
    await port.removePushDevice(installation);
    return response(204, undefined);
  }
  if (method !== "PUT") return notFound();
  const device = pushDevice(request);
  if (typeof device === "string") return response(400, { code: device });
  await port.savePushDevice(installation, device.platform, device.token, device.preferences, device.mutedChats);
  if (session.signInId !== undefined) await port.signPushDevice?.(installation, session.signInId);
  return response(204, undefined);
}

async function modelsRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, catalog, response } = call;
  return method === "GET" ? response(200, await models(port, catalog)) : notFound();
}

async function walletRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, url, method, response } = call;
  if (method !== "GET") return notFound();
  if (path.length === 2) return response(200, await port.wallet());
  const before = url.searchParams.get("cursor");
  return before === null || (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(before) && Number.isFinite(Date.parse(before))) ? response(200, await port.walletEntries(before)) : invalid();
}

async function appErrorsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, method, response } = call;
  if (method !== "POST") return notFound();
  const report = appErrorReport(body(request, ["fatal", "message", "stack", "screen", "appVersion", "platform", "osVersion", "at"]));
  return report === null ? invalid() : response(202, { accepted: await port.addAppError(report) });
}

async function supportRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, url, path, method, response } = call;
  if (path.length === 2) return method === "GET" ? response(200, await port.support(...cursor(url))) : notFound();
  if (path[2] === "read") {
    if (method !== "PUT") return notFound();
    // Older apps send nothing: everything up to now.
    const { messageId } = request.body === undefined || request.body === null ? {} as Record<string, unknown> : body(request, ["messageId"]);
    return response(200, await port.readSupport(messageId === undefined || messageId === null ? null : id(messageId as string)));
  }
  if (method !== "POST") return notFound();
  const { body: message, appVersion, platform } = body(request, ["body", "appVersion", "platform"]);
  if (!(appVersion === undefined || appVersion === null || (typeof appVersion === "string" && Array.from(appVersion.trim()).length <= 40))
    || !(platform === undefined || platform === null || FEEDBACK_PLATFORMS.includes(platform as string))) return invalid();
  return response(201, await port.sendSupport(text(message, FEEDBACK_CHARS), typeof appVersion === "string" ? appVersion.trim() || null : null,
    (platform as string | undefined) ?? null, retryKey(request, session.ownerId)));
}

async function covenantRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  if (path.length === 2) return method === "GET" ? response(200, await port.covenant()) : notFound();
  if (method !== "PUT") return notFound();
  const { version } = body(request, ["version"]);
  if (!(typeof version === "number" && Number.isInteger(version) && version >= 1 && version <= 1_000_000)) return invalid();
  return response(200, await port.acceptCovenant(version));
}

async function featuresRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, replies, connections, tools, response } = call;
  if (method !== "GET") return notFound();
  const switches = await port.features() as Omit<PlatformFeatures, "connections">;
  // Tools: the operators' switch, on a server that can seal an Owner's token for a tool server.
  const oldest = minAppVersion();
  return response(200, { ...switches, voiceInput: switches.voiceInput === true && replies.voices?.listening === true,
    voiceClone: switches.voiceClone === true && replies.voices?.cloning === true,
    companionTools: switches.companionTools === true && tools !== undefined,
    companionWeather: switches.companionWeather === true && replies.weather !== undefined,
    aiCompanionImport: true,
    connections: connections !== undefined, version: VERSION, ...(oldest === undefined ? {} : { minAppVersion: oldest }) } satisfies PlatformFeatures);
}

/** A voice of the Owner's own, as its provider knows it; none when it is not theirs, or was made by a provider this server does not speak through. */
async function ownVoice(voices: Voices, port: ChatPort, voiceId: string) {
  const own = OWN_VOICE.test(voiceId) ? await port.ownVoice(voiceId) : null;
  return own !== null && own.provider === voices.catalog.provider.kind ? { id: voiceId, providerVoice: own.providerVoice } : undefined;
}

/** POST /v0/voices: the provider makes a voice of the recording; the database keeps whose it is. The recording is not kept. */
async function cloneVoice(call: Call): Promise<MvpHttpResponse> {
  const { request, port, replies, response } = call;
  const voices = replies.voices;
  const { name, mime, bytes } = sample(request);
  const own = voices?.cloning === true ? await port.ownVoices() : undefined;
  if (voices === undefined || own === undefined || !own.cloning) return response(503, { code: "VOICE_CLONE_UNAVAILABLE" });
  if (own.items.length >= own.limit) return response(409, { code: "OWN_VOICE_LIMIT" });
  // A new voice is paid for when it first speaks: none is made while the platform's daily cap is reached (as with a sample).
  if ((await port.voiceLeft()).capped !== undefined) return response(503, { code: "VOICE_CLONE_UNAVAILABLE" });
  // The place is taken first (the database decides, also between two requests at once): only then is the provider asked, and paid.
  const provider = voices.catalog.provider.kind, providerVoice = voices.newVoiceId();
  const { id: voiceId } = await port.voiceCloneBegin(name, true, provider, providerVoice);
  try {
    await voices.clone(bytes, mime, providerVoice, AbortSignal.timeout(CLONE_TIMEOUT_MS));
  } catch (error) {
    // The provider said no: nothing was made. No answer, or one that cannot be read: it may have been, and is deleted there later.
    const refused = error instanceof SpeechError && /^(?:REFUSED_|HTTP_4)/.test(error.code);
    await port.voiceCloneFail(voiceId, !refused).catch(() => undefined);
    // Why, for the log: a status of the provider's, never its words or the recording.
    console.error(JSON.stringify({ event: "voice_clone", outcome: "FAILED", reason: error instanceof SpeechError ? error.code : "ERROR" }));
    return response(503, { code: "VOICE_CLONE_FAILED" });
  }
  try {
    return response(201, await port.voiceCloneFinish(voiceId, provider, providerVoice));
  } catch (error) {
    // Made but not kept: nobody could ever use or delete it, so it is taken back at the provider, now or later.
    const left = await voices.forget(providerVoice, AbortSignal.timeout(30_000)).then(() => false, () => true);
    await port.voiceCloneFail(voiceId, left).catch(() => undefined);
    throw error;
  }
}

/** DELETE /v0/voices/{id}: gone for the Owner at once; then deleted at the provider, and when that worked, here too. */
async function deleteVoice(call: Call, voiceId: string): Promise<MvpHttpResponse> {
  const { port, replies, response } = call;
  if (!OWN_VOICE.test(voiceId)) return notFound();
  const gone = await port.ownVoiceRemove(voiceId);
  const voices = replies.voices;
  voices?.dropSample(voiceId);
  if (voices?.cloning === true && gone.provider === voices.catalog.provider.kind) {
    // A voice the provider could not be told to delete stays marked in the database: AccountPurger asks again (closed_voices).
    await voices.forget(gone.providerVoice, AbortSignal.timeout(30_000)).then(() => port.ownVoiceForgotten(voiceId)).catch(() => undefined);
  }
  return response(200, { id: voiceId, deleted: true });
}

async function voicesRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, traceId, replies, response } = call;
  if (path.length === 2 && method === "POST") return cloneVoice(call);
  if (path.length === 3 && method === "DELETE") return deleteVoice(call, path[2]!);
  if (method !== "GET") return notFound();
  if (path.length === 2) return response(200, await voiceList(replies.voices, port));
  if (path.length !== 4) return notFound();
  const voice = !replies.voices?.available ? undefined : replies.voices.catalog.find(path[2]!) ?? await ownVoice(replies.voices, port, path[2]!);
  if (voice === undefined) return notFound();
  // A sample made now (not one kept from before) uses MiniMax points: made while the platform's daily cap has room, and booked like a voice message.
  if (!replies.voices!.hasSample(voice.id) && (await port.voiceLeft()).capped !== undefined) {
    throw new PostgresPersistenceError("DATABASE_UNAVAILABLE", "No voice sample is made while the platform's daily cap is reached.");
  }
  let made: number | undefined;
  const clip = await replies.voices!.sample(voice, c => { made = c.characters; }).catch(() => {
    throw new PostgresPersistenceError("DATABASE_UNAVAILABLE", "The voice sample could not be made.");
  });
  if (made !== undefined) await port.voiceUsed("SPEAK", made, true).catch(() => undefined);
  return audio(request, clip, traceId);
}

async function badgesRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, response } = call;
  return method === "GET" ? response(200, await port.badges()) : notFound();
}

async function moodRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, method, response } = call;
  return method === "GET" ? response(200, await port.companionMood(id(path[2]))) : notFound();
}

async function homeChangesRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, method, response } = call;
  if (path.length === 4) return method === "GET" ? response(200, await port.homeChanges(id(path[2]))) : notFound();
  return method === "PUT" ? response(200, await port.homeSeen(id(path[2]))) : notFound();
}

async function daysRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path[3] === "secret") {
    if (method === "GET") return response(200, await port.secret(companionId));
    if (method !== "PUT") return notFound();
    const { phrase, meaning } = body(request, ["phrase", "meaning"]);
    if (phrase === null) return response(200, await port.saveSecret(companionId, null, null));
    // Told to the model with every one-to-one reply: no keys, passwords or instructions in it.
    const said = text(phrase, 40), means = meaning === undefined || meaning === null ? null : text(meaning, 200);
    if ([said, means ?? ""].some(value => hasCredential(value) || hasPromptInjection(value))) return invalid();
    return response(200, await port.saveSecret(companionId, said, means));
  }
  if (path[3] === "marriage") {
    if (method === "DELETE") return response(200, await port.divorce(companionId));
    if (method !== "PUT") return notFound();
    const { date } = body(request, ["date"]);
    if (typeof date !== "string" || !DATE.test(date)) return invalid();
    return response(200, await port.marry(companionId, date));
  }
  if (path.length === 5) {
    const dayId = id(path[4]);
    if (method === "DELETE") return response(200, await port.deleteDay(companionId, dayId));
    if (method !== "PATCH") return notFound();
    const { title, date } = body(request, ["title", "date"]);
    if (title === undefined && date === undefined) return invalid();
    const named = title === undefined ? null : text(title, 20);
    if (date !== undefined && (typeof date !== "string" || !DATE.test(date))) return invalid();
    if (named !== null && (hasCredential(named) || hasPromptInjection(named))) return invalid();
    return response(200, await port.updateDay(companionId, dayId, named, date === undefined ? null : date as string));
  }
  if (method === "GET") return response(200, await port.days(companionId));
  if (method !== "POST") return notFound();
  const { title, date } = body(request, ["title", "date"]);
  const named = text(title, 20);
  if (typeof date !== "string" || !DATE.test(date) || hasCredential(named) || hasPromptInjection(named)) return invalid();
  return response(201, await port.addDay(companionId, named, date, retryKey(request, session.ownerId)));
}

async function badgeWallRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  if (method === "GET") return response(200, await port.badgeWall(id(path[2])));
  if (method !== "PUT") return notFound();
  const shown = body(request, ["public"]).public;
  if (typeof shown !== "boolean") return invalid();
  return response(200, await port.showBadgeWall(id(path[2]), shown));
}

async function weekRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, url, path, method, response } = call;
  if (method !== "GET") return notFound();
  const from = url.searchParams.get("from");
  if (from !== null && !DATE.test(from)) return invalid();
  return response(200, await port.homeWeek(id(path[2]), from));
}

async function anniversaryRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.anniversary(companionId));
  if (method === "PUT") return response(200, await port.saveAnniversary(companionId, ...anniversary(request)));
  return notFound();
}

async function settingsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, replies, catalog, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.settings(companionId));
  if (method !== "PUT") return notFound();
  const next = settings(request, replies.voices);
  const offered = next.model === null || catalog?.has(next.model) === true;
  const stored = offered && next.voice !== undefined ? undefined : await port.settings(companionId) as ChatSettings;
  // The app sends the model with every change of another setting: one taken out of the catalog since it was chosen may
  // stay (replies use the default), or nothing else could be changed any more.
  if (!offered && next.model !== stored!.model) return invalid();
  // An app that does not know about voices yet keeps the voice the Owner chose elsewhere.
  const voice = next.voice !== undefined ? next.voice : stored!.voice ?? null;
  return response(200, await port.saveSettings(companionId, { ...next, voice }));
}

async function actionsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, replies, response } = call;
  if (method !== "POST") return notFound();
  const companionId = id(path[2]);
  const { action } = body(request, ["action"]);
  if (!ACTIONS.includes(action as CompanionAction)) return invalid();
  const result = await port.act(companionId, action as CompanionAction, retryKey(request, session.ownerId));
  const chatId = (result as { chatId?: unknown }).chatId;
  if (replying(result) && typeof chatId === "string") replies.kick(chatId, port, session.pictures);
  return response(201, result);
}

async function diarySettingsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.diarySettings(companionId));
  if (method === "PUT") return response(200, await port.saveDiarySettings(companionId, diarySettings(request)));
  return notFound();
}

async function connectionRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, connections, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.connectionView(companionId));
  if (method === "DELETE") return response(200, await port.removeConnection(companionId));
  if (method !== "PUT") return notFound();
  // Either a new connection, or the one another Companion of this Owner already has ({ copyFrom, consent }).
  const copyFrom = (request.body as { copyFrom?: unknown } | undefined)?.copyFrom;
  const input = copyFrom === undefined ? connectionInput(request) : body(request, ["copyFrom", "consent"]);
  // Lower case, like every id the routes pass on: the key is sealed to the Companion's id letter for letter.
  const from = copyFrom === undefined ? undefined : id(copyFrom);
  if (from !== undefined && (input.consent !== true || from === companionId)) return invalid();
  if (connections === undefined) return response(501, { code: "CONNECTIONS_UNAVAILABLE" });
  const current = await port.connectionView(companionId) as CompanionConnection; // 404 unless it is the Owner's
  let checked: ReturnType<typeof checkConnection>;
  if (copyFrom === undefined) {
    checked = checkConnection(input as ConnectionInput);
  } else {
    // 404 unless the other Companion is the Owner's too. Its key is opened here and sealed again
    // for this Companion below: it never leaves the server and the Owner does not type it twice.
    const source = await port.connection(from!);
    if (source === null) throw new PostgresPersistenceError("INVALID_STATE", "The other Companion has no connection of its own.");
    checked = { ...source, secret: connections.box.open(source.secret, from!) };
  }
  if (checked === "INVALID_INPUT" || checked === "INVALID_URL") return invalid();
  if (checked === "BLOCKED_ADDRESS") return response(200, { result: "BLOCKED_ADDRESS", connection: current } satisfies ConnectionSaveResult);
  if (!connections.allow(session.ownerId)) return response(429, { code: "TOO_MANY_TESTS" });
  const { result, httpStatus } = await connections.test(checked);
  // The status the Owner's provider or agent answered with tells them what to fix on their side.
  if (result !== "CONNECTED") {
    return response(200, { result, connection: current, ...(httpStatus === undefined ? {} : { httpStatus }) } satisfies ConnectionSaveResult);
  }
  const saved = await port.saveConnection(companionId, { ...checked, secret: connections.box.seal(checked.secret, companionId) },
    // The last 4 characters help the Owner recognise the key; a short one shows nothing, so it is never stored in clear.
    checked.secret.length >= 12 ? checked.secret.slice(-4) : "");
  return response(200, { result, connection: saved as CompanionConnection } satisfies ConnectionSaveResult);
}

async function agentKeysRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, connections, response } = call;
  const companionId = id(path[2]);
  if (path.length === 5) {
    const keyId = id(path[4]);
    if (method === "DELETE") return response(200, await port.revokeAgentKey(companionId, keyId));
    if (method === "POST" && port.rotateAgentKey) {
      if (request.body !== undefined) return invalid();
      const { token, hash } = newAgentToken();
      const key = await port.rotateAgentKey(companionId, keyId, hash) as Record<string, unknown>;
      return response(201, { ...key, token });
    }
    if (method !== "PUT" || !port.updateAgentKey) return notFound();
    const { scopes } = body(request, ["scopes"]);
    if (!Array.isArray(scopes) || !scopes.includes("LOCAL_BINDING")
      || scopes.some(scope => !(AGENT_SCOPES as readonly unknown[]).includes(scope))) return invalid();
    return response(200, await port.updateAgentKey(companionId, keyId, scopes as AgentScope[]));
  }
  if (method === "GET") return response(200, await port.agentKeys(companionId));
  if (method !== "POST") return notFound();
  const input = body(request, ["name", "days", "scopes"]);
  const days = input.days === undefined ? 30 : input.days;
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > 365) return invalid();
  // Read only unless the Owner asks for more: COMMUNITY_DRAFT lets the agent hand in posts.
  const scopes = input.scopes === undefined ? ["COMMUNITY_READ"] : input.scopes;
  if (!Array.isArray(scopes) || scopes.length < 1 || scopes.some(scope => !(AGENT_SCOPES as readonly unknown[]).includes(scope))) return invalid();
  // With an Idempotency-Key the token is made from it, so a retry whose first answer got lost is told the same
  // one again (agent_key_create, migration 0147). Nothing is kept for that, and without the server's secret
  // nobody can work the token out. A server without that secret makes a new key each time.
  const again = header(request, "idempotency-key") === undefined ? undefined : retryKey(request, session.ownerId);
  const { token, hash } = again === undefined || connections === undefined ? newAgentToken()
    : newAgentToken(connections.box.derive(`agent-key/${companionId}/${again}`));
  const key = await port.createAgentKey(companionId, text(input.name, 40), hash, days as number,
    [...new Set(scopes as AgentScope[])]) as Record<string, unknown>;
  // The only time the token is shown (and again to the same request).
  return response(201, { ...key, token });
}

async function memoriesRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET" && path.length === 4) return response(200, await port.memories(companionId));
  const memoryId = path.length === 5 ? id(path[4]) : null;
  if (method === "DELETE" && memoryId !== null) return response(200, await port.deleteMemory(companionId, memoryId));
  if (method !== (memoryId === null ? "POST" : "PATCH")) return notFound();
  const { body: words, important } = body(request, memoryId === null ? ["body"] : ["body", "important"]);
  // A memory is sent to the model with every reply: no keys or passwords in it.
  const memory = memoryId !== null && words === undefined ? null : text(words, 500);
  if (memory !== null && hasSaidPassword(memory)) return response(422, { code: "MEMORY_REFUSED", reason: "CREDENTIAL" } satisfies MemoryRefusal);
  if (memoryId === null) return response(201, await port.addMemory(companionId, memory!, retryKey(request, session.ownerId)));
  if (!(important === undefined ? memory !== null : typeof important === "boolean")) return invalid();
  return response(200, await port.updateMemory(companionId, memoryId, memory, important as boolean | undefined ?? null));
}

async function templatesRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, response } = call;
  return method === "GET" ? response(200, await port.personaTemplates()) : notFound();
}

async function accountRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, method, response } = call;
  if (method !== "DELETE") return notFound();
  if (request.body !== undefined) return invalid();
  // Whoever holds an unlocked phone must not be able to do this: the password, typed just now.
  if (session.signedInAt === undefined || Date.now() - session.signedInAt > FRESH_SIGN_IN_MS) {
    return response(403, { code: "SIGN_IN_AGAIN" });
  }
  return response(200, await port.closeAccount());
}

async function exportRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, response } = call;
  if (method !== "GET") return notFound();
  const copy = await port.exportAccount();
  // Already JSON, and possibly large: it goes out as the bytes it is.
  return copy === null ? response(429, { code: "EXPORT_LIMIT" }) : response(200, Buffer.from(copy, "utf8"));
}

async function skillsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path[3] === "skills") {
    if (path.length === 4) return method === "GET" ? response(200, await port.skills(companionId)) : notFound();
    if (method !== "PUT") return notFound();
    const { enabled } = body(request, ["enabled"]);
    return typeof enabled === "boolean" ? response(200, await port.setSkill(companionId, id(path[4]), enabled)) : invalid();
  }
  if (path.length === 5 && method === "DELETE") return response(200, await port.deleteOwnSkill(companionId, id(path[4])));
  if (!(path.length === 4 && method === "POST") && !(path.length === 5 && method === "PUT")) return notFound();
  const skillId = path.length === 5 ? id(path[4]) : null;
  const skill = ownSkill(request);
  // A skill is an instruction to the model in the Owner's words: the same scan as a persona text.
  for (const field of ["title", "body"] as const) {
    const reason = personaRefusal(skill[field]);
    if (reason !== null) return response(422, { code: "SKILL_REFUSED", field, reason } satisfies SkillRefusal);
  }
  // And once more as the model is told it, title and text on one line: two harmless halves can make an instruction.
  const told = skillLine(skill.title, skill.body);
  if (told === null) return invalid();
  const whole = personaRefusal(told);
  if (whole !== null) return response(422, { code: "SKILL_REFUSED", field: "body", reason: whole } satisfies SkillRefusal);
  return response(skillId === null ? 201 : 200, await port.saveOwnSkill(companionId, skillId, skill.title, skill.body, skill.enabled));
}

async function toolsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, tools, response } = call;
  if (path[1] === "tool-servers") return method === "GET" ? response(200, await port.toolServers()) : notFound();
  const companionId = id(path[2]);
  if (path.length === 4) return method === "GET" ? response(200, await port.companionTools(companionId)) : notFound();
  const serverId = id(path[4]);
  if (method === "DELETE") return response(200, await port.removeCompanionTool(companionId, serverId));
  if (method !== "PUT") return notFound();
  if (tools === undefined) return response(501, { code: "TOOLS_UNAVAILABLE" });
  const { token, consent } = body(request, ["token", "consent"]);
  // consent: the Owner was told that the token is kept (sealed) on this server and used to act for them there.
  if (consent !== true || typeof token !== "string" || !TOOL_TOKEN.test(token)) return invalid();
  const offered = ((await port.toolServers()) as { items?: { id?: unknown; url?: unknown }[] }).items
    ?.find(server => typeof server.id === "string" && server.id.toLowerCase() === serverId.toLowerCase());
  if (offered === undefined || typeof offered.url !== "string") return notFound();
  // The same brake as connection tests: this makes the server call out.
  if (!tools.allow(session.ownerId)) return response(429, { code: "TOOL_CONNECT_LIMIT" });
  let listed;
  try {
    listed = await tools.list(new URL(offered.url), token);
  } catch (error) {
    return response(422, { code: "TOOL_CONNECT_FAILED", reason: error instanceof McpError ? error.reason : "UNREACHABLE" } satisfies ToolConnectRefusal);
  }
  return response(200, await port.saveCompanionTool(companionId, serverId, tools.box.seal(token, companionId), token.length >= 12 ? token.slice(-4) : "", listed, offered.url));
}

async function sharedSkillsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, url, path, method, response } = call;
  if (path.length === 2 && method === "GET") {
    const companion = url.searchParams.get("companionId"), words = url.searchParams.get("q")?.trim() ?? "";
    if (Array.from(words).length > 40) return invalid();
    return response(200, await port.sharedSkills(companion === null ? null : id(companion), words === "" ? null : words, ...cursor(url)));
  }
  if (path.length === 2 && method === "POST") {
    const sent = body(request, ["companionId", "skillId", "summary"]);
    const companionId = id(sent.companionId), skillId = id(sent.skillId), summary = line(sent.summary, 100);
    // What goes on the shelf is the skill as it is stored now, so that is what is scanned (again), with the new line.
    const own = ((await port.skills(companionId)) as { own?: { id?: unknown; title?: unknown; body?: unknown }[] }).own
      ?.find(skill => typeof skill.id === "string" && skill.id.toLowerCase() === skillId.toLowerCase());
    if (own === undefined || typeof own.title !== "string" || typeof own.body !== "string") return notFound();
    const told = skillLine(own.title, own.body);
    if (told === null) return invalid();
    for (const [field, value] of [["summary", summary], ["title", own.title], ["body", own.body], ["body", told], ["summary", `${own.title} ${summary}`]] as const) {
      const reason = personaRefusal(value);
      if (reason !== null) return response(422, { code: "SKILL_REFUSED", field, reason } satisfies SharedSkillRefusal);
    }
    // The skill may be older than the content rules (the new line is looked at with the request).
    const counted = await admit(port.content, "SKILL", told);
    const shared = await port.shareSkill(companionId, skillId, summary);
    await counted(storedItem(shared));
    return response(201, shared);
  }
  if (path.length === 3 && path[2] === "mine") return method === "GET" ? response(200, await port.mySharedSkills()) : notFound();
  if (path.length === 3) return method === "DELETE" ? response(200, await port.withdrawSharedSkill(id(path[2]))) : notFound();
  if (path.length !== 4 || path[3] !== "report" || method !== "POST") return notFound();
  const { reason, details } = body(request, ["reason", "details"]);
  if (typeof reason !== "string" || !REPORT_REASONS.includes(reason) || !(details === undefined || typeof details === "string")
    || Array.from(details?.trim() ?? "").length > 1000) return invalid();
  return response(200, await port.reportSharedSkill(id(path[2]), reason, details?.trim() ?? ""));
}

async function worldRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path.length === 4 && method === "GET") return response(200, await port.worldEntries(companionId));
  if (path.length === 5 && method === "DELETE") return response(200, await port.deleteWorldEntry(companionId, id(path[4])));
  if (!(path.length === 4 && method === "POST") && !(path.length === 5 && method === "PUT")) return notFound();
  const entryId = path.length === 5 ? id(path[4]) : null;
  const entry = worldEntry(request);
  // An entry is sent to the model like a persona text: the same scan, on the words and on the text.
  for (const [field, text] of [["keys", entry.keys.join("\n")], ["body", entry.body]] as const) {
    const reason = personaRefusal(text);
    if (reason !== null) return response(422, { code: "WORLD_ENTRY_REFUSED", field, reason } satisfies WorldEntryRefusal);
  }
  return response(entryId === null ? 201 : 200, await port.saveWorldEntry(companionId, entryId, entry.keys, entry.body, entry.enabled));
}

async function remindersRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path.length === 5) return method === "DELETE" ? response(200, await port.cancelReminder(companionId, id(path[4]))) : notFound();
  return method === "GET" ? response(200, await port.reminders(companionId)) : notFound();
}

async function personaRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, personaView(await port.persona(companionId)));
  if (method !== "PUT") return notFound();
  const { version, fields } = personaInput(request);
  for (const key of PERSONA_KEYS) {
    const reason = personaRefusal(fields[key] ?? "");
    if (reason !== null) return response(422, { code: "PERSONA_REFUSED", field: key, reason } satisfies PersonaRefusal);
  }
  // Read as it will stand with what is kept of the one there is: a body takes the place of all but the example dialogue (persona_save).
  const { document } = await port.persona(companionId) as { document?: Record<string, unknown> };
  if (aboutChild({ ...(fields.body === undefined ? document : { dialogueExamples: document?.dialogueExamples }), ...fields })) await refuse(port.content, "PERSONA", "MINOR_SEXUAL");
  const counted = await admit(port.content, "PERSONA", textOf(fields), { talk: true });
  const saved = personaView(await port.savePersona(companionId, version, fields));
  await counted(null);
  return response(200, saved);
}

async function diaryRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, url, path, method, replies, response } = call;
  const companionId = id(path[2]);
  if (path.length === 5) return method === "DELETE" ? response(200, await port.deleteDiary(companionId, id(path[4]))) : notFound();
  if (method === "GET") return response(200, await port.diary(companionId, ...cursor(url)));
  if (method === "POST") return response(200, await replies.writeDiary(companionId, port));
  return notFound();
}

async function chatsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, url, path, method, traceId, replies, tools, response } = call;
  const [, , chatId, part, messageId, action] = path;
  if (chatId === undefined) {
    if (method === "GET") return response(200, await port.list());
    if (method !== "POST") return notFound();
    const input = body(request, ["companionIds", "title"]);
    const title = input.title === undefined || input.title === null ? null : text(input.title, 40);
    const companions = ids(input.companionIds, 1);
    const opened = await port.open(companions, title, retryKey(request, session.ownerId));
    // A Companion just made says the first word when its chat is opened (one nobody opens: the timer, chat_first_word_due).
    const first = companions.length === 1 ? await port.firstWordBegin?.(companions[0]!).catch(() => undefined) : undefined;
    if (first?.status !== "QUEUED") return response(200, opened);
    replies.kick(first.chatId, port);
    return response(200, { ...(opened as object), replying: true });
  }
  const chat = id(chatId);
  let result: unknown;
  let counted: Counted | undefined;
  if (part === undefined && method === "GET") {
    const [beforeAt, beforeId] = cursor(url);
    result = await port.read(chat, beforeAt, beforeId);
  } else if (part === undefined && method === "DELETE") {
    return response(200, await dropped(session, port, await port.remove(chat)));
  } else if (part === "read" && path.length === 4 && method === "PUT") {
    return response(200, await port.markRead(chat, id(body(request, ["messageId"]).messageId)));
  } else if (part === "messages" && messageId === undefined && method === "POST") {
    const input = body(request, ["body", "mentions", "images", "share"]);
    const mentions = input.mentions === undefined ? [] : ids(input.mentions, 0);
    const images = sentPictures(input.images);
    const share = sentShare(input.share);
    // Pictures and a share can go without words (the database then writes "[图片]" or "[分享]" for the body).
    const wordless = (images.length > 0 || share !== undefined)
      && (input.body === undefined || (typeof input.body === "string" && input.body.trim() === ""));
    try {
      const words = wordless ? "" : text(input.body, 2000);
      const key = retryKey(request, session.ownerId);
      counted = await admitSaid(port, chat, "CHAT", words);
      result = share === undefined ? await port.send(chat, words, mentions, key, images) : await port.send(chat, words, mentions, key, images, share);
    } catch (error) {
      if (error instanceof PostgresPersistenceError && error.code === "INVALID_STATE" && error.message === "image limit reached") {
        return response(429, { code: "IMAGE_LIMIT" });
      }
      if (error instanceof PostgresPersistenceError && error.code === "NOT_FOUND" && error.message === "shared item not found") {
        return response(404, { code: "SHARE_UNAVAILABLE" });
      }
      throw error;
    }
  } else if (part === "reports" && path.length === 4 && method === "POST") {
    // 聊天里的举报: the messages that show it (1 to 20), a reason, and words of the Owner's own (may be empty).
    const input = body(request, ["messageIds", "reason", "details"]);
    const picked = Array.isArray(input.messageIds) && input.messageIds.length >= 1 && input.messageIds.length <= 20
      ? [...new Set(input.messageIds.map(id))] : invalid();
    const reason = typeof input.reason === "string" && REPORT_REASONS.includes(input.reason) ? input.reason : invalid();
    const details = input.details === undefined || input.details === "" ? "" : text(input.details, 1000);
    try {
      return response(201, await port.reportChat(chat, picked, reason, details, retryKey(request, session.ownerId)));
    } catch (error) {
      if (error instanceof PostgresPersistenceError && error.code === "INVALID_STATE" && error.message === "too many chat reports today") {
        return response(429, { code: "REPORT_LIMIT" });
      }
      throw error;
    }
  } else if (part === "tool-requests" && path.length === 5 && method === "POST") {
    const { decision } = body(request, ["decision"]);
    const requestId = id(path[4]);
    if (decision === "DECLINE") return response(200, { request: await port.toolRequestDecline(chat, requestId) });
    if (decision !== "CONFIRM") return invalid();
    if (tools === undefined) return response(501, { code: "TOOLS_UNAVAILABLE" });
    let taken;
    try {
      // From here the request is RUNNING: the call is made once, whatever is sent again.
      taken = await port.toolRequestTake(chat, requestId) as { companionId: string; serverKey: string; url: string; secret: string; tool: string; arguments: Record<string, unknown> };
    } catch (error) {
      if (error instanceof PostgresPersistenceError && error.code === "INVALID_STATE" && error.message === "tool call limit reached") {
        return response(429, { code: "TOOL_LIMIT" });
      }
      throw error;
    }
    const outcome = await tools.run(taken, taken.tool, taken.arguments);
    await port.toolCallNote(taken.companionId, taken.serverKey, taken.tool, outcome.ok).catch(() => undefined);
    // The result is kept with the request, and the Companion gets a turn to tell the Owner.
    result = await port.toolRequestFinish(requestId, outcome.ok, outcome.text);
  } else if (part === "messages" && action === "retry" && path.length === 6 && method === "POST") {
    result = await port.retry(chat, id(messageId));
  } else if (part === "messages" && action === "recall" && path.length === 6 && method === "POST") {
    let recalled: unknown;
    try {
      recalled = await port.recall(chat, id(messageId));
    } catch (error) {
      if (error instanceof PostgresPersistenceError && error.code === "INVALID_STATE" && error.message === "message cannot be recalled") {
        return response(409, { code: "NOT_RECALLABLE" });
      }
      throw error;
    }
    // A reply that also answers other messages is written again without this one.
    result = await dropped(session, port, recalled);
  } else if (part === "voice" && path.length === 4 && method === "POST") {
    const said = recording(request);
    const key = retryKey(request, session.ownerId);
    const voices = replies.voices;
    if (voices === undefined || !await hears(voices, port)) return response(503, { code: "VOICE_UNAVAILABLE" });
    // The app asking again (it missed the answer) gets the message it sent: nothing is recognised or counted twice.
    result = await port.voiceSent(chat, key);
    if (result === null) {
      // Checked before paying for recognition. Today's recordings are the ones recognised today, kept or not.
      const left = await port.voiceLeft();
      if (left.capped === "BOTH") return response(503, { code: "VOICE_UNAVAILABLE" });
      if (left.owner <= 0) return response(429, { code: "VOICE_LIMIT" });
      let heard: Heard;
      try {
        heard = await voices.transcribe(said.bytes, said.mime, AbortSignal.timeout(RECOGNITION_TIMEOUT_MS));
      } catch (error) {
        if (outOfMoney(error)) await port.providerUnpaid?.(voices.catalog.provider.kind).catch(() => undefined);
        return response(503, { code: "VOICE_UNAVAILABLE" });
      }
      // Recognition is billed by length, understood or not: booked for the cost page and the day's limit.
      await port.voiceUsed("HEAR", heard.durationMs > 0 ? heard.durationMs : said.durationMs).catch(() => undefined);
      const words = Array.from(heardWords(heard.text)).slice(0, 2000).join("");
      if (words.length === 0) return response(422, { code: "VOICE_NOT_UNDERSTOOD" });
      counted = await admitSaid(port, chat, "VOICE", words);
      result = await port.sendVoice(chat, words, said, key);
    }
  } else if (part === "messages" && action === "audio" && path.length === 6 && method === "GET") {
    return audio(request, await port.audio(chat, id(messageId)), traceId);
  } else {
    return notFound();
  }
  // 危机关怀: what the Owner just said (typed or spoken) is checked here, whoever answers it.
  if ((part === "messages" && messageId === undefined) || part === "voice") {
    const message = (result as { message?: { id?: unknown; body?: unknown } } | null)?.message;
    if (typeof message?.id === "string") {
      await counted?.(message.id);
      if (typeof message.body === "string" && await noteCrisis(port, chat, message.id, message.body)) result = { ...(result as object), replying: true };
    }
  }
  if (replying(result)) replies.kick(chat, port, session.pictures);
  return response((part === "messages" && action === undefined) || part === "voice" ? 201 : 200, result);
}

/** The path after /v0/ as a pattern: `:id` is any one part (the route checks that it is an id), the rest is a regular expression. */
const at = (pattern: string): RegExp => new RegExp(`^(?:${pattern.replaceAll(":id", "[^/]*")})$`);

/**
 * Every path this file answers, and the route that does. A path listed here is answered here whatever
 * the method (the route says 404 for one it does not take), except where a method is named: then
 * only that method is this file's. No path fits two lines.
 */
const ROUTES: readonly (readonly [path: RegExp, route: (call: Call) => Promise<MvpHttpResponse>, method?: string])[] = [
  [at("chats(/.*)?"), chatsRoute],
  [at("dms(/.*)?"), call => dmRoute(call.request, call.session, call.port, call.url, call.path, call.response)],
  [at("companions/:id"), deleteCompanionRoute, "DELETE"],
  [at("companions/:id/chat-settings"), settingsRoute],
  [at("companions/:id/persona"), personaRoute],
  [at("companions/:id/connection"), connectionRoute],
  [at("companions/:id/agent-keys(/:id)?"), agentKeysRoute],
  [at("companions/:id/actions"), actionsRoute],
  [at("companions/:id/diary(/:id)?"), diaryRoute],
  [at("companions/:id/diary-settings"), diarySettingsRoute],
  [at("companions/:id/memories(/:id)?"), memoriesRoute],
  [at("companions/:id/reminders(/:id)?"), remindersRoute],
  [at("companions/:id/world-entries(/:id)?"), worldRoute],
  [at("companions/:id/(skills|own-skills)(/:id)?"), skillsRoute],
  [at("tool-servers|companions/:id/tools(/:id)?"), toolsRoute],
  [at("shared-skills(/:id){0,2}"), sharedSkillsRoute],
  [at("persona-templates"), templatesRoute],
  [at("companions/:id/anniversary"), anniversaryRoute],
  [at("companions/:id/(days(/:id)?|marriage|secret)"), daysRoute],
  [at("companions/:id/mood"), moodRoute],
  [at("companions/:id/home-changes(/seen)?"), homeChangesRoute],
  [at("companions/:id/week"), weekRoute],
  [at("companions/:id/badges"), badgeWallRoute],
  [at("badges"), badgesRoute],
  [at("owner/avatar|companions/:id/avatar"), avatarRoute],
  [at("owner/city|cities"), cityRoute],
  [at("owner/time-zone"), timeZoneRoute],
  [at("owner/birth-date"), birthDateRoute],
  [at("chat-models"), modelsRoute],
  [at("voices(/:id(/sample)?)?"), voicesRoute],
  [at("features"), featuresRoute],
  [at("wallet(/entries)?"), walletRoute],
  [at("support(/(messages|read))?"), supportRoute],
  [at("app-errors"), appErrorsRoute],
  [at("covenant(/accept)?"), covenantRoute],
  [at("push-devices/:id"), pushRoute],
  [at("export"), exportRoute],
  [at("account"), accountRoute],
];

export async function handleChatRequest(
  request: MvpHttpRequest, session: AuthenticatedOwnerSession, traceId: string, replies: ChatReplies, catalog?: ChatCatalog,
  connections?: Connections, tools?: Tools,
): Promise<MvpHttpResponse | undefined> {
  const url = new URL(request.url, "https://chat.invalid");
  const path = url.pathname.replace(/\/$/, "").split("/").slice(1); // ["v0", ...]
  const method = request.method.toUpperCase();
  const rest = path.slice(1).join("/");
  const route = path[0] !== "v0" ? undefined
    : ROUTES.find(([pattern, , only]) => pattern.test(rest) && (only === undefined || only === method))?.[1];
  if (route === undefined) return undefined;
  const port = session.chat;
  const response = (status: number, payload: unknown): MvpHttpResponse => ({
    status, body: payload, headers: { "content-type": "application/json", "cache-control": "no-store", "x-trace-id": traceId },
  });
  if (!port) return response(501, { code: "CHAT_UNAVAILABLE" });
  return route({ request, session, port, url, path, method, traceId, replies, catalog, connections, tools, response });
}
