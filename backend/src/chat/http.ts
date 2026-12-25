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
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { ChatImageInput, ChatPage } from "../../../contracts/chat.ts";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { heardWords } from "./prompt/answer.ts";
import type { ChatPort } from "./port.ts";
import { RECORDING_TYPES, outOfMoney, type Heard, type RecordingType } from "./voices.ts";
import { crisisSignal } from "./crisis.ts";
import { admit, childAmong, ContentNotAllowed, type Counted, type Surface } from "../content/guard.ts";
import { contentCategory, type Setting } from "../content/rules.ts";
import { promptLines, usablePromptTexts } from "./prompt-texts.ts";
import { BASE64, audio, hears } from "./voices-http.ts";
import { invalid, notFound, id, ids, dropped, body, sentShare, REPORT_REASONS, retryKey, text, cursor, type Call } from "../base/route.ts";

/** A voice message: at most a minute, sent as base64 in JSON. */
const MAX_RECORDING_BYTES = 700 * 1024;
const MAX_RECORDING_MS = 60_000;
export const MAX_VOICE_REQUEST_BYTES = 1024 * 1024;

const RECOGNITION_TIMEOUT_MS = 30_000;

// Same names as contracts/companion-actions.ts (checked again by the database).
const ACTIONS: readonly CompanionAction[] = ["WAVE", "PAT_HEAD", "HUG", "CUDDLE"];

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

/** The recording in POST .../voice: a known type, real base64, at most a minute and 700 KB. */
function recording(request: MvpHttpRequest): { mime: RecordingType; durationMs: number; bytes: Uint8Array } {
  const { audio, mime, durationMs } = body(request, ["audio", "mime", "durationMs"]);
  if (typeof audio !== "string" || audio.length === 0 || !BASE64.test(audio) || typeof mime !== "string" || !Object.hasOwn(RECORDING_TYPES, mime)
    || !Number.isInteger(durationMs) || (durationMs as number) < 1 || (durationMs as number) > MAX_RECORDING_MS) return invalid();
  const bytes = Buffer.from(audio, "base64");
  return bytes.length <= MAX_RECORDING_BYTES ? { mime: mime as RecordingType, durationMs: durationMs as number, bytes } : invalid();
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

export async function badgesRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, response } = call;
  return method === "GET" ? response(200, await port.badges()) : notFound();
}

export async function actionsRoute(call: Call): Promise<MvpHttpResponse> {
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

export async function chatsRoute(call: Call): Promise<MvpHttpResponse> {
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
