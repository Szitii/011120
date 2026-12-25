/**
 * Chats and what is said in them: messages, pictures, voice messages, home-room actions, and the
 * unread counts. The paths are in http/routes.ts.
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
import { invalid, isObject, notFound, id, ids, body, retryKey, text, cursor } from "../base/fields.ts";
import { dropped, sentShare, REPORT_REASONS, type Call } from "../base/route.ts";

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
    if (!isObject(item) || Object.keys(item).some(key => !["path", "width", "height"].includes(key))) return invalid();
    const { path, width, height } = item;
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
  const result = await port.act(companionId, action as CompanionAction, retryKey(request, "chat", session.ownerId));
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
    const opened = await port.open(companions, title, retryKey(request, "chat", session.ownerId));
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
      const key = retryKey(request, "chat", session.ownerId);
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
      return response(201, await port.reportChat(chat, picked, reason, details, retryKey(request, "chat", session.ownerId)));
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
    const key = retryKey(request, "chat", session.ownerId);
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
