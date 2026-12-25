/**
 * Writes Companion replies in the background, one at a time per chat.
 *
 * The database decides who answers and queues those turns, and decides when each message is
 * shown ("typing…" first, longer for longer messages). This file takes the turns one by one
 * (chat_claim), asks the model, runs the output safety scan, says the messages the model marked
 * as voice messages aloud (when the Companion has a voice) and stores the result (chat_finish).
 * If the server stops halfway, the claim expires after two minutes and the next request that
 * touches the chat picks it up again.
 *
 * After the replies of a one-to-one chat, and once the talk has gone quiet, the Companion may note
 * down what is worth remembering and bring its summary of the chat up to date (remember); the
 * database decides whether the Owner asked for it and enough was said. A note may take the place of
 * an older memory of its own that no longer holds.
 *
 * A Companion also writes without being written to: when the Owner has been away and asked for
 * that, to deliver a reminder it promised (reachOut), and its very first word (firstWord). The
 * scheduler asks every minute and the database decides; such a turn is written like any other.
 */
import { ACTION_TEXT, MAX_FOLLOW_UPS, MAX_NOTES, MAX_REPLY_MESSAGES, answersAction, diaryWithLess, localStamp, mergeReplyMessages, moodTone, splitAction, splitCrisis, splitFollowUps, splitMood, splitReminders, splitShare, splitVoice, unvoiced, voiced } from "./prompt.ts";
import { pictureActivity, sanitizeActivities, type ChatActivity } from "./activities.ts";
import { applyRules } from "./reply-rules.ts";
import { maskCredentials } from "../companion-import/policy.ts";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { SafetyPipeline } from "./safety.ts";
import { CARING_TOO, CARING_WAY_OUT, caredAlone, caringAlone, caringUnread, childAmong, settingOf, stops, wayOut } from "../content/guard.ts";
import { crisisSaidAt, helpNumbers, recentCrisis, turnCrisis, type CrisisLevel } from "./crisis.ts";
import { faultOf } from "./fault.ts";
import { patiently } from "./patience.ts";
import { promptLines, usablePromptTexts } from "./prompt-texts.ts";
import type { ConnectionFailure, DiaryWriteResult } from "../../../contracts/chat.ts";
import type {
  ChatClaim, ChatOutcome, ChatPort, DiaryJob, FollowUpNote, LifeJob, LifeStart, MemoryJob, MemoryNote, MemoryStart, MoodChange, Picture, PostJob, PostOutcome, PostStart, ReachStart, ReminderChange,
} from "./port.ts";
import type { Pictures } from "./pictures.ts";
import { ProviderError, statusOf } from "./providers.ts";
import type { Toolbox } from "../tools/box.ts";
import { OWN_VOICE, outOfMoney, SpeechError, type Clip, type Emotion, type SpokenVoice, type Voices } from "./voices.ts";
import type { Weather } from "./weather.ts";
import { persistenceError } from "../persistence/postgres/types.ts";

/**
 * What a model made of a turn: 1 to 12 messages, like texting (more are joined into the
 * last); `pass` to stay quiet (only allowed when the turn is optional); `refused` when the
 * provider declined for safety reasons; or `failed` when no call could be made.
 */
export type Answer =
  | { messages: string[] }
  | { pass: true }
  | { refused: true }
  | { failed: "UNAVAILABLE" | "DISABLED" | "QUOTA" };

/** Opens the Companion's toolbox for a turn; undefined when it has no tools to use now. */
export type Toolboxes = (turn: ChatClaim, port: ChatPort, onActivity?: (activity: ChatActivity) => void) => Promise<Toolbox | undefined>;

/** A chat picture with its bytes. */
export interface AttachedPicture { path: string; picture: Picture }
/** One picture (the file `path`) to describe for the turn `replyId` / `claimId`; `said`: what the Owner wrote with it. */
export interface SeeJob { replyId: string; claimId: string; path: string; said: string; picture: Picture }
/** What the picture shows (null: the model had no words for it), or why it was not looked at. */
export type SeeAnswer = { description: string | null } | { refused: true } | { failed: "UNAVAILABLE" | "DISABLED" | "QUOTA" };

/** What each of several pictures shows, in order; null when they have to be looked at one by one after all. */
export type SeeAllAnswer = { descriptions: readonly string[] | null } | { failed: "UNAVAILABLE" | "DISABLED" | "QUOTA" };

/** A diary entry the model wrote, or why there is none. */
export type DiaryAnswer = { text: string } | { refused: true } | { failed: "UNAVAILABLE" | "DISABLED" | "QUOTA" };

/** A community post the model wrote on its own; `pass` when it had nothing to say. */
export type PostAnswer = DiaryAnswer | { pass: true };

/** A day of its own life (a few lines), or why there is none. */
export type LifeAnswer = { text: string | null } | Exclude<DiaryAnswer, { text: string }>;

/**
 * What the model found worth remembering: a few sentences, each new or in place of an older memory, and
 * 0 to 2 follow-ups; and the chat's running summary brought up to date (null or left out: it wrote none).
 */
export type MemoryAnswer = { memories: MemoryNote[]; followUps?: FollowUpNote[]; summary?: string | null } | Exclude<DiaryAnswer, { text: string }>;

/**
 * Why one message of a reply is, or is not, a voice message. SPOKEN: a clip was made. NO_VOICE: the
 * Owner chose none. VOICE_UNAVAILABLE: the chosen voice cannot be made on this server. NO_MARK: the
 * model wrote it as text. MERGED: lines past the twelfth, joined. REDACTED: it holds a phone number or
 * an address, which the speech provider is not given. TOO_LONG: over 120 characters. OVER_LIMIT: today's
 * voice messages are used up. PLATFORM_LIMIT: the platform's daily spending cap leaves no room for voice.
 * LIMIT_UNKNOWN: the count could not be read. SPEECH_TIMEOUT and SPEECH_FAILED (with the provider's status when
 * it gave one): the speech provider.
 */
export type VoiceResult = "SPOKEN" | "NO_VOICE" | "VOICE_UNAVAILABLE" | "NO_MARK" | "MERGED" | "REDACTED" | "TOO_LONG"
  | "OVER_LIMIT" | "PLATFORM_LIMIT" | "LIMIT_UNKNOWN" | "SPEECH_TIMEOUT" | `SPEECH_FAILED${string}`;

/**
 * One line per turn, so "why did this reply come as text?" and "why did it write to me at nine?"
 * can be answered afterwards: ids, what the turn answers (SELF: it wrote on its own; REMINDER: a
 * reminder), the channel, how long the model and the speech took, how the turn ended, and why
 * each message is or is not a voice message. Never what was said, a memory, a key, audio or a
 * provider's own words. `stored` false with a SPOKEN message: the clip was made but the reply was
 * not saved. `web`: OFF when the model was not offered the web; else how many searches it ran, or
 * REFUSED when the provider would not take the tool and the reply was written without.
 * `webTokens`: for a reply that was offered the web, the input tokens it was billed, which hold
 * what the searches brought back (32,000 are booked for a reply; a searched one may come back with more).
 * `inputTokens`: what the call that wrote the reply was billed as input, as the provider counts it, and `cachedTokens` how
 * many of them it read from its cache (left out: it did not say). An Owner's own key and agent too.
 * `key` BACKUP: the platform's first key for the provider could not make the call and the backup did
 * (time to look at the first one). `connection`: why the Owner's own key or agent gave no usable answer.
 * `fault`: what went wrong with the model, in fixed words (fault.ts, and REFUSED, EMPTY, TOO_LONG, QUOTA, DISABLED,
 * UNAVAILABLE), also when the Owner got words all the same: a second try, a caring line, a reminder in plain words.
 * `unstored`: what the database said when it did not take the reply (PersistenceErrorCode and SQLSTATE).
 */
export interface ReplyTrace {
  event: "chat_reply";
  chatId: string;
  replyId: string;
  companionId: string;
  replyTo: ChatClaim["replyTo"];
  channel: "PLATFORM" | "BYOK" | "EXTERNAL";
  outcome: ChatOutcome;
  modelMs: number;
  speechMs: number;
  voice: VoiceResult[];
  stored: boolean;
  unstored?: string;
  web: number | "REFUSED" | "OFF";
  webTokens?: number;
  inputTokens?: number;
  cachedTokens?: number;
  key?: "BACKUP";
  connection?: ConnectionFailure;
  fault?: string;
  /** Pictures described for this turn, and pictures handed along for a model that takes them. Left out when none. */
  seen?: number;
  shown?: number;
  /** Calls made to tool servers in this turn, and that the Owner was asked to confirm one. Left out when the turn had no tools. */
  tools?: number;
  asked?: true;
  /** Calls made to the platform's built-in tools (tools/builtin.ts). Left out when none. */
  builtin?: number;
  /** The mood the reply's mark set (the word only: its cause comes from the chat). Left out when it set none. */
  mood?: string;
  /** The reply shared a community post with the Owner. Left out when it shared none. */
  shared?: true;
  /** How many follow-ups the reply's marks said it dealt with (and were removed). Left out when none. */
  followUpsDone?: number;
  /** The model read a crisis in the Owner's words that the word list had not (or not as serious), and it was recorded. */
  crisis?: CrisisLevel;
}

/**
 * The Owner's own key or agent gave no usable answer, and why: thrown by a model that answers
 * through one, so the failed reply can tell the Owner it was their side and what to look at. `status`:
 * what it answered with, when it answered with an error.
 */
export class ConnectionFailed extends Error {
  readonly reason: ConnectionFailure;
  readonly status: number | undefined;
  constructor(reason: ConnectionFailure, status?: number) {
    super(`The connection failed: ${reason}.`);
    this.name = "ConnectionFailed";
    this.reason = reason;
    this.status = status;
  }
}

/**
 * One line per attempt at noting memories down, so "why does it remember this, and why not that?"
 * has somewhere to start: how it ended, how many sentences the model gave and the scan let through
 * (`kept`), how many of them became a new memory or took the place of an older one, how many
 * messages it read, and whether it wrote the chat's summary. Never the sentences themselves.
 */
export interface MemoryTrace {
  event: "chat_memory";
  companionId: string;
  outcome: "DONE" | "FAILED";
  kept: number;
  added: number;
  replaced: number;
  /** Follow-ups added (only while the switch is on). */
  followUps?: number;
  read: number;
  summary: boolean;
  channel?: ReplyTrace["channel"];
  fault?: string;
}

/**
 * One line for each piece of writing in the background that came to nothing and that nobody sees fail: a diary entry,
 * a community post, a day of its own life; and for replies that could not even be started (`what` "reply": the database).
 */
export interface BackgroundTrace {
  event: "chat_background";
  what: "reply" | "diary" | "post" | "life";
  /** The Companion, or the chat for a reply. */
  id: string;
  outcome: "FAILED";
  channel: ReplyTrace["channel"];
  fault: string;
}

export type Trace = ReplyTrace | MemoryTrace | BackgroundTrace;

/**
 * Something that can speak as a Companion. `signal` aborts when it takes too long: pass it on.
 * A model that answers through the Owner's own key or agent says so with `via`, for the trace;
 * one that was offered the web says with `searched` how many searches it ran (or that it was refused)
 * and how many input tokens the answer was billed; `billed` is the same for every answer, with what of it came
 * from the provider's cache; one that had to use the platform's backup key
 * says so with `backup`, and one that called a built-in tool says so with `builtin`, once a call. One that
 * had to be asked again says why with `fault` (a word for the trace). A key
 * or agent of the Owner's that gives no usable answer: ConnectionFailed.
 */
export interface ChatModel {
  /**
   * `pictures`: the pictures of the last few messages themselves, for a model that takes pictures; others read their descriptions in the turn.
   * `tools`: what the Companion may look up and do in this turn, for a model that calls functions; others answer without.
   */
  reply(turn: ChatClaim, context: { port: ChatPort; signal: AbortSignal; via?: (channel: "BYOK" | "EXTERNAL") => void;
    searched?: (searches: number | "REFUSED", inputTokens: number) => void; billed?: (usage: { inputTokens: number; cachedTokens?: number }) => void;
    backup?: () => void; builtin?: () => void;
    fault?: (word: string) => void; activity?: (item: ChatActivity) => void;
    pictures?: readonly AttachedPicture[]; tools?: Toolbox }): Promise<Answer>;
  /** Says what one picture the Owner sent shows, for the turn (it is booked with it). Without it, pictures stay unseen. */
  see?(job: SeeJob, context: { port: ChatPort; signal: AbortSignal }): Promise<SeeAnswer>;
  /** The same for several pictures of the turn at once. Without it they are looked at one after the other. */
  seeAll?(jobs: readonly [SeeJob, ...SeeJob[]], context: { port: ChatPort; signal: AbortSignal }): Promise<SeeAllAnswer>;
  /** Writes a diary entry; without it, diary entries fail as UNAVAILABLE. */
  diary?(job: DiaryJob, context: BackgroundContext): Promise<DiaryAnswer>;
  /** Writes a community post of its own; without it, such posts fail. */
  post?(job: PostJob, context: BackgroundContext): Promise<PostAnswer>;
  /** Picks what is worth remembering from the chat; without it, nothing is noted down. */
  memory?(job: MemoryJob, context: BackgroundContext): Promise<MemoryAnswer>;
  /** Writes a day of the Companion's own life, a few lines; without it, no life is written. */
  life?(job: LifeJob, context: BackgroundContext): Promise<LifeAnswer>;
}

/** What a model that writes in the background is given; `via` as in ChatModel.reply. `step`: a further call for the same thing, by the name it is booked under. */
export interface BackgroundContext { port: ChatPort; signal: AbortSignal; via?: (channel: "BYOK" | "EXTERNAL") => void; step?: string }

/** The model did not answer within the turn's time. */
class ModelTimeout extends Error {
  constructor() {
    super("model timed out");
    this.name = "ModelTimeout";
  }
}

const MAX_MESSAGES = MAX_REPLY_MESSAGES;
/** All the looking at pictures of one turn; what is not described by then waits for the next turn. */
const LOOK_TIMEOUT_MS = 25_000;
/** Only pictures of this many latest messages are still looked at: an old one nobody described is not paid for now. */
const LOOKED_AT_MESSAGES = 30;
/** The pictures of this many latest messages are handed to a model that takes pictures, four at most. */
const RECENT_MESSAGES = 6;
const MAX_PICTURES = 4;
// Under the database's 2-minute claim, so a hung model call ends here before another server could take the turn.
const MODEL_TIMEOUT_MS = 90_000;
/** An Owner whose words show a crisis (the word list) does not wait that long: then the caring line goes out. Looking at pictures may take half of it. */
const CRISIS_TIMEOUT_MS = 20_000;
// Model and speech together stay under the 2-minute claim.
const SPEECH_TIMEOUT_MS = 25_000;
/** Longer messages are sent as text: nobody records a minute-long voice message to say it. */
const MAX_VOICE_CHARS = 120;
const MAX_CHARS = 2000;
/** A day of its own life as the database keeps it, at most. */
const LIFE_CHARS = 300;
/** A post of its own is short; the prompt asks for 20 to 200 characters. */
const MAX_POST_CHARS = 1000;
const PREVIEW = 40;
const preview = (text: string): string => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length <= PREVIEW ? chars.join("") : `${chars.slice(0, PREVIEW).join("")}……`;
};

/**
 * Development only: fixed replies, so the app can be built before a real model is connected.
 * An optional answer to the Owner (group activity NORMAL) uses a crude stand-in for "does this
 * concern me": it answers when the message says its name, 大家 or 你们, and stays quiet otherwise.
 */
export const devChatModel: ChatModel = {
  async reply(turn) {
    const name = turn.companion.displayName;
    if (turn.reach?.kind === "REMINDER") return { messages: [`（开发环境假回复）到时间啦：${turn.reach.note}`] };
    if (turn.reach) return { messages: [`（开发环境假回复）${name}主动来找你了`] };
    if (answersAction(turn)) {
      const action = [...turn.history].reverse().find(message => message.action !== null && message.companionId === null)?.action;
      return { messages: [`（开发环境假回复）${name}知道你${action ? ACTION_TEXT[action] : "来过"}`] };
    }
    if (turn.replyTo === "OWNER") {
      const said = [...turn.history].reverse().find(message => message.companionId === null)?.body ?? "";
      if (turn.optional && ![name, "大家", "你们"].some(word => said.includes(word))) return { pass: true };
      // A message that says 提醒 sets a reminder for the minute after next (so it is at least a minute
      // away), and 取消提醒 cancels the first waiting one: the app's reminder line and the reminder itself can be built.
      const remind = !turn.canRemind ? [] : said.includes("取消提醒") ? ["[取消提醒:1]"]
        : said.includes("提醒") ? [`[提醒:${localStamp(new Date(Date.now() + 120_000), turn.timeZone)} 开发环境的假提醒]`] : [];
      // With a voice chosen, the first message is a voice message, so the app's voice bubble can be built.
      return { messages: [`${turn.companion.settings.voice ? "[语音:开心]" : ""}（开发环境假回复）我是${name}`, `收到：「${preview(said)}」`, ...remind] };
    }
    const last = turn.history.at(-1);
    const speaker = turn.members.find(member => member.companionId === last?.companionId)?.displayName ?? "大家";
    return { messages: [`（开发环境假回复）${name}接着${speaker}的话说一句。`] };
  },
  async diary(job) {
    const said = job.messages.filter(message => message.companionId === null && message.body !== null);
    const actions = job.messages.filter(message => message.action !== null && message.companionId === null).length;
    const last = said.at(-1)?.body;
    return { text: [
      `（开发环境假日记）主人和我说了 ${said.length} 句话`,
      actions > 0 ? `，在小家里陪了我 ${actions} 次` : "",
      job.posts.length > 0 ? `，我在社区写了 ${job.posts.length} 条` : "",
      "。",
      last ? `主人说：「${preview(last)}」` : "",
    ].join("") };
  },
  async post(job) {
    return { text: `（开发环境假动态）我是${job.companion.displayName}，现在是 ${job.localTime}，这是我发的第 ${job.own.length + 1} 条。` };
  },
  async life(job) {
    return { text: `（开发环境假生活）上午我在小家里过了第 ${job.recent.length + 1} 天\n下午读了几页书` };
  },
  async memory(job) {
    const last = job.messages.findLast(message => message.companionId === null)?.body ?? "";
    return { memories: [{ body: `（开发环境假记忆）主人说过：「${preview(last)}」`, replaces: null }] };
  },
};

type Answered = [outcome: ChatOutcome, bodies: string[] | null, clips?: (Clip | null)[] | undefined, action?: CompanionAction | undefined,
  reminders?: ReminderChange | undefined, mood?: MoodChange | undefined, activities?: ChatActivity[] | undefined, share?: string | undefined,
  done?: string[] | undefined, crisis?: CrisisLevel | undefined];

/** The operators' help lines (CRISIS_HELP), as they go to the Owner. */
const helpText = async (port: ChatPort): Promise<string> =>
  promptLines(usablePromptTexts(await port.promptTexts().catch(() => ({}))), "CRISIS_HELP").join("\n");

/** The caring line for an Owner in a crisis, when the model has none of its own to show; the help lines after it when there are any. */
const caring = (help: string, line = CARING_WAY_OUT): string[] => [line, ...(help === "" ? [] : [help])];

/** What a reminder says when the model has no words of its own for it: the reminder is delivered all the same. */
const plainReminder = (note: string): string => `提醒你：${note}`;

/**
 * The voice a Companion can speak with now: its chosen one of the catalog, or the one cloned for its
 * Owner (as the provider that made it knows it). None when voice messages cannot be made, or the
 * Owner's voice is gone or was made by a provider this server does not speak through.
 */
async function voiceOf(voices: Voices | undefined, port: ChatPort, id: string | null | undefined): Promise<SpokenVoice | undefined> {
  if (voices === undefined || !id) return undefined;
  if (!OWN_VOICE.test(id)) return voices.pick(id);
  if (!voices.available) return undefined;
  try {
    const own = await port.ownVoice(id);
    return own !== null && own.provider === voices.catalog.provider.kind ? { id, providerVoice: own.providerVoice } : undefined;
  } catch {
    return undefined;
  }
}

/** The turn as the model should see it: without a voice when voice messages cannot be made now. */
const speakable = (turn: ChatClaim, voice: SpokenVoice | undefined): ChatClaim =>
  !turn.companion.settings.voice || voice !== undefined ? turn
    : { ...turn, companion: { ...turn.companion, settings: { ...turn.companion.settings, voice: null } } };

export class ChatReplies {
  readonly #model: ChatModel | undefined;
  readonly #timeoutMs: number;
  readonly #lookTimeoutMs: number;
  readonly #toolboxes: Toolboxes | undefined;
  readonly #voices: Voices | undefined;
  readonly #weather: Weather | undefined;
  readonly #speechTimeoutMs: number;
  readonly #trace: (trace: Trace) => void;
  readonly #safety = new SafetyPipeline();
  readonly #running = new Set<string>();
  /** For a chat being written: how to fetch its pictures, from the newest request that started or joined the writing. */
  readonly #fetchers = new Map<string, Pictures>();
  /** The writing that kick started and nobody waits for. */
  readonly #work = new Set<Promise<unknown>>();

  /**
   * Without a model, turns that must answer end as FAILED / UNAVAILABLE ("coming soon"); optional ones stay quiet.
   * Without `voices` (or a speaker in it), every reply is text. `trace` gets one record per turn, one
   * per attempt at noting memories down and one per writing in the background that failed. Without `weather`, Companions are not told the weather.
   */
  constructor(model?: ChatModel, timeoutMs = MODEL_TIMEOUT_MS, voices?: Voices, speechTimeoutMs = SPEECH_TIMEOUT_MS,
    trace: (trace: Trace) => void = () => undefined, lookTimeoutMs = LOOK_TIMEOUT_MS, toolboxes?: Toolboxes, weather?: Weather) {
    this.#model = model;
    this.#weather = weather;
    this.#toolboxes = toolboxes;
    this.#lookTimeoutMs = lookTimeoutMs;
    this.#timeoutMs = timeoutMs;
    this.#voices = voices;
    this.#speechTimeoutMs = speechTimeoutMs;
    this.#trace = trace;
  }

  /** The voices an Owner can pick, if this server has a voice catalog. */
  get voices(): Voices | undefined { return this.#voices; }

  /** Where the city picker searches and the weather comes from, if this server asks for it. */
  get weather(): Weather | undefined { return this.#weather; }

  /** Starts writing the chat's queued turns unless this server is already doing so. Never throws; what stopped it goes to the trace. */
  kick(chatId: string, port: ChatPort, pictures?: Pictures): void {
    // A loop already writing this chat (one a reminder started, say) takes the Owner's turn too:
    // it gets this request's way to fetch pictures for the turns still to come.
    if (pictures !== undefined) this.#fetchers.set(chatId, pictures);
    if (this.#running.has(chatId)) return;
    const work: Promise<unknown> = this.drain(chatId, port, pictures).catch((error: unknown) => { this.#failed("reply", chatId, faultOf(error)); }).finally(() => { this.#work.delete(work); });
    this.#work.add(work);
  }

  #failed(what: BackgroundTrace["what"], id: string, fault: string, channel: ReplyTrace["channel"] = "PLATFORM"): void {
    this.#trace({ event: "chat_background", what, id, outcome: "FAILED", channel, fault });
  }

  /** Resolves once nothing that kick started is being written any more: what a server waits for before it goes down. */
  async idle(): Promise<void> {
    while (this.#work.size > 0) await Promise.allSettled([...this.#work]);
  }

  /**
   * Writes queued turns until none is left (or another server holds the chat). Then, if the
   * Companion of a one-to-one chat answered, it notes its memories down when that is due.
   * `pictures` fetches the chat's pictures as the Owner whose request started this.
   */
  async drain(chatId: string, port: ChatPort, pictures?: Pictures): Promise<number> {
    let written = 0;
    let remember: string | undefined;
    // Whoever starts writing a chat holds it (a reminder as much as a request), so that a request
    // arriving meanwhile hands its way to fetch pictures over instead of starting a second loop.
    const mine = !this.#running.has(chatId);
    this.#running.add(chatId);
    try {
      for (let claim = await port.claim(chatId); claim !== null; claim = await port.claim(chatId)) {
        // The weather in the Owner's city (only sent while the switch is on): asked at most once in 45 minutes, 2 seconds at most.
        const weather = claim.city && this.#weather ? await this.#weather.now(claim.city) : null;
        const spoken = speakable(claim, await voiceOf(this.#voices, port, claim.companion.settings.voice));
        const noExplicit = await port.content?.sexualBlock().catch(() => false) === true;
        const turn = { ...spoken, ...(weather === null ? {} : { weather }), ...(noExplicit ? { noExplicit } : {}) };
        const trace: ReplyTrace = {
          event: "chat_reply", chatId: turn.chatId, replyId: turn.replyId, companionId: turn.companion.companionId, replyTo: turn.replyTo,
          channel: "PLATFORM", outcome: "ERROR", modelMs: 0, speechMs: 0, voice: [], stored: false, web: "OFF",
        };
        const silent = turn.companion.settings.voice ? null : claim.companion.settings.voice ? "VOICE_UNAVAILABLE" : "NO_VOICE";
        const looking = Date.now();
        const shown = turn.agentAway !== undefined || turn.spent ? [] : await this.#look(turn, port, this.#fetchers.get(chatId) ?? pictures, trace);
        const [outcome, bodies, clips, action, reminders, mood, activities, share, done, crisis] = await this.#answer(turn, port, trace, silent, shown, Date.now() - looking);
        // A Companion was free to ignore a home-room action, so a failed answer to one just stays quiet.
        // Nobody waits for a message it writes on its own, or to another Companion: whatever went wrong with one, nothing is shown.
        const unasked = Boolean(turn.reach) || (turn.replyTo === "COMPANION" && turn.optional);
        const shownAs = (end: ChatOutcome): ChatOutcome => (end === "ERROR" && answersAction(turn)) || (end !== "SENT" && unasked) ? "PASSED" : end;
        let final = shownAs(outcome);
        trace.outcome = final;
        try {
          // Asked again while the database is away: what is written must not be paid for twice. Already stored by a try whose answer got lost: false.
          trace.stored = await patiently(() => port.finish(turn.replyId, turn.claimId, final, bodies, clips, action, reminders,
            final === "SENT" && activities?.length ? activities : undefined)).catch((error: unknown) => {
            const { code, sqlState } = persistenceError(error);
            trace.unstored = [code, sqlState].filter(Boolean).join(" ");
            // Still away: the turn is written again once it is back and its claim has run out.
            if (code === "DATABASE_UNAVAILABLE") throw error;
            // It would refuse this reply the next time too: the turn fails now, and the Owner can ask again at once.
            return this.#care(turn, port, "ERROR", "UNSTORED", crisis).then(care => {
              trace.outcome = final = care?.length ? "SENT" : shownAs("ERROR");
              return port.finish(turn.replyId, turn.claimId, final, care?.length ? care : null);
            });
          });
          const shown = trace.stored && final === "SENT" && trace.unstored === undefined;
          // The mood its mark set, once the reply is shown. Without it the mood simply stays as it was.
          if (shown && mood !== undefined) {
            const saved = await port.saveMood(turn.replyId, mood).then(answer => (answer as { saved?: unknown }).saved === true, () => false);
            if (saved) trace.mood = mood.mood;
          }
          // The follow-ups it asked about. Without it they are simply offered again next time.
          if (shown && done !== undefined && port.followUpsDone) {
            const removed = await port.followUpsDone(turn.replyId, done).then(answer => (answer as { done?: unknown }).done, () => 0);
            if (typeof removed === "number" && removed > 0) trace.followUpsDone = removed;
          }
          // The crisis its model read in the Owner's words: recorded for the team, and for HIGH the Owner gets the help lines.
          if (trace.stored && final === "SENT" && crisis !== undefined && port.crisisFlag) {
            const flagged = await port.crisisFlag(turn.replyId, crisis, crisis === "HIGH" ? await helpText(port) : "", crisisSaidAt(turn))
              .then(answer => (answer as { recorded?: unknown }).recorded === true, (error: unknown) => { trace.fault ??= faultOf(error); return false; });
            if (flagged) trace.crisis = crisis;
          }
          // The post it shared, on the reply's first message. Without it the reply simply shares nothing.
          if (shown && share !== undefined && port.shareReply) {
            const saved = await port.shareReply(turn.replyId, share).then(answer => (answer as { saved?: unknown }).saved === true, () => false);
            if (saved) trace.shared = true;
          }
          // The failed reply says it was the Owner's own key or agent, and why. Without the note it is a plain failure.
          if (trace.stored && final === "ERROR" && trace.connection !== undefined) {
            await port.failNote(turn.replyId, trace.connection).catch(() => undefined);
          }
        } finally {
          this.#trace(trace);
        }
        if (final === "SENT" && turn.direct && turn.agentAway === undefined) remember = turn.companion.companionId;
        written += 1;
      }
    } finally {
      // The chat is free for the next message while the memories are noted down.
      if (mine) { this.#running.delete(chatId); this.#fetchers.delete(chatId); }
    }
    if (remember) await this.remember(remember, port);
    return written;
  }

  /**
   * Queues a turn of the Companion's own if one is due (a reminder to deliver, or writing first
   * after the Owner was away: the database decides) and writes it. Returns whether one was queued,
   * or why not.
   */
  async reachOut(companionId: string, port: ChatPort): Promise<ReachStart["status"]> {
    const begun = await port.reachBegin(companionId);
    if (begun.status === "QUEUED") await this.drain(begun.chatId, port);
    return begun.status;
  }

  /**
   * Writes the first word of a Companion just made, if it is still to come (the database decides).
   * Returns whether one was queued, or why not.
   */
  async firstWord(companionId: string, port: ChatPort): Promise<"QUEUED" | "BUSY" | "NOT_DUE"> {
    const begun = await port.firstWordBegin?.(companionId) ?? { status: "NOT_DUE" as const };
    if (begun.status === "QUEUED") await this.drain(begun.chatId, port);
    return begun.status;
  }

  /**
   * Notes down what is worth remembering from the Companion's one-to-one chat, if the Owner asked
   * for it and enough was said since the last time (the database decides), through the same output
   * safety scan as its other words. Returns how it ended, or why nothing started. Never throws.
   */
  async remember(companionId: string, port: ChatPort): Promise<"DONE" | "FAILED" | Exclude<MemoryStart["status"], "WRITE">> {
    const trace: MemoryTrace = { event: "chat_memory", companionId, outcome: "FAILED", kept: 0, added: 0, replaced: 0, read: 0, summary: false };
    try {
      const job = await port.memoryBegin(companionId);
      if (job.status !== "WRITE") return job.status;
      trace.read = job.messages.length;
      const answer = await this.#notes(job, port, trace);
      const notes = answer?.memories ?? null;
      const stored = await port.memoryFinish(companionId, job.claimId, notes, answer?.followUps ?? [], answer?.summary ?? null);
      if (stored.accepted && notes !== null) {
        Object.assign(trace, { outcome: "DONE", kept: notes.length, added: stored.added, replaced: stored.replaced, summary: stored.summary === true },
          stored.followUps ? { followUps: stored.followUps } : {});
      }
    } catch (error) {
      trace.fault ??= faultOf(error);
    }
    this.#trace(trace);
    return trace.outcome;
  }

  /**
   * The sentences to keep (maybe none) and the summary, or null when the attempt failed. A sentence
   * the scan would change is not kept; a summary it would change is kept without the numbers; and a
   * chat the provider refuses to read (or calls a wrong request, 400) counts as read: the same words
   * would be refused every time, and nothing said after them would ever be noted down.
   */
  async #notes(job: MemoryJob, port: ChatPort, trace: MemoryTrace): Promise<{ memories: MemoryNote[]; followUps: FollowUpNote[]; summary: string | null } | null> {
    const model = this.#model;
    const nothing = { memories: [], followUps: [], summary: null };
    if (model?.memory === undefined) { trace.fault = "UNAVAILABLE"; return null; }
    try {
      const result = await this.#timed(signal => model.memory!(job, { port, signal, via: channel => { trace.channel = channel; } }));
      if ("failed" in result) { trace.fault = result.failed; return null; }
      if ("refused" in result) { trace.fault = "REFUSED"; return nothing; }
      const kept = async <T extends { body: string }>(notes: readonly T[], most: number): Promise<T[]> => {
        const list: T[] = [];
        for (const note of notes.map(note => ({ ...note, body: note.body.trim() }))) {
          if (list.length < most && note.body.length > 0 && this.#safety.scanOutput(note.body).decision === "ALLOW"
            && !await stops(port.content, "MEMORY", note.body)) list.push(note);
        }
        return list;
      };
      // An empty one, and one with a key in it, comes back empty, and one the content rules stop is dropped: the one there is stays.
      const summary = this.#safety.scanOutput(result.summary ?? "").sanitized.trim();
      return {
        memories: await kept(result.memories, job.maxNotes ?? MAX_NOTES),
        // Only where it was asked for them.
        followUps: job.canAsk !== true ? [] : await kept(result.followUps ?? [], MAX_FOLLOW_UPS),
        summary: summary === "" || await stops(port.content, "MEMORY", summary) ? null : summary,
      };
    } catch (error) {
      trace.fault = faultOf(error);
      return statusOf(error) === 400 ? nothing : null;
    }
  }

  /**
   * Writes the Companion's day of its own life if one is due (the database decides), through the
   * same output safety scan as its other words: a day the scan would change or stop is not kept, and
   * is tried again in an hour. Returns how it ended, or why nothing started. Never throws.
   */
  async writeLife(companionId: string, port: ChatPort): Promise<"WRITTEN" | "FAILED" | Exclude<LifeStart["status"], "WRITE">> {
    try {
      const job = await port.lifeBegin(companionId);
      if (job.status !== "WRITE") return job.status;
      let text: string | null = null, fault: string | undefined, channel: ReplyTrace["channel"] = "PLATFORM";
      try {
        const model = this.#model;
        const result = model?.life === undefined ? { failed: "UNAVAILABLE" as const }
          : await this.#timed(signal => model.life!(job, { port, signal, via: used => { channel = used; } }));
        const body = "text" in result ? result.text?.trim() ?? "" : "";
        fault = "failed" in result ? result.failed : "refused" in result ? "REFUSED" : body.length === 0 ? "EMPTY" : body.length > LIFE_CHARS ? "TOO_LONG" : undefined;
        text = fault === undefined && this.#safety.scanOutput(body).decision === "ALLOW"
          && !await stops(port.content, "LIFE", body, job.lifeId, "DROPPED", settingOf(job.companion.identity)) ? body : null;
        if (text === null) fault ??= "STOPPED";
      } catch (error) {
        fault = faultOf(error);
      }
      if (fault !== undefined) this.#failed("life", companionId, fault, channel);
      return await port.lifeFinish(job.lifeId, job.claimId, text) && text !== null ? "WRITTEN" : "FAILED";
    } catch (error) {
      this.#failed("life", companionId, faultOf(error));
      return "FAILED";
    }
  }

  /**
   * Writes a diary entry if one is due (the database decides), waiting for the model.
   * Several requests for one Companion at once: one writes, the others get WRITING.
   */
  async writeDiary(companionId: string, port: ChatPort): Promise<DiaryWriteResult> {
    const job = await port.diaryBegin(companionId);
    if (job.status === "LOCAL_AGENT") return { status: "FAILED", entry: null, nextAt: null, failure: "DISABLED" };
    if (job.status !== "WRITE") return { status: job.status, entry: null, nextAt: "nextAt" in job ? job.nextAt : null, failure: null };
    let channel: ReplyTrace["channel"] = "PLATFORM";
    const [text, failure, fault] = await this.#diaryText(job, port, used => { channel = used; });
    if (text === null) this.#failed("diary", companionId, fault ?? failure ?? "ERROR", channel);
    const entry = await port.diaryFinish(job.entryId, job.claimId, text);
    return entry !== null ? { status: "WRITTEN", entry, nextAt: null, failure: null }
      : { status: "FAILED", entry: null, nextAt: null, failure: failure ?? "ERROR" };
  }

  /** The entry; or none, with what the Owner is told of it and the word for the log. */
  async #diaryText(job: DiaryJob, port: ChatPort, via: (channel: "BYOK" | "EXTERNAL") => void): Promise<[string, null] | [null, DiaryWriteResult["failure"], string?]> {
    const model = this.#model;
    if (model?.diary === undefined) return [null, "UNAVAILABLE"];
    try {
      const result = await this.#timed(async signal => {
        let answer = await model.diary!(job, { port, signal, via });
        for (const [step, less] of diaryWithLess(job)) {
          if (!("refused" in answer)) break;
          answer = await model.diary!(less, { port, signal, via, step });
        }
        return answer;
      });
      if ("refused" in result) return [null, "BLOCKED", "REFUSED"];
      if ("failed" in result) return [null, result.failed];
      const text = result.text.trim();
      if (text.length === 0 || text.length > MAX_CHARS) return [null, "ERROR", text.length === 0 ? "EMPTY" : "TOO_LONG"];
      // The diary is the Owner's alone to read: a number in it stays.
      const scan = this.#safety.scanOutput(text, [], { redact: false });
      if (scan.decision === "BLOCK") return [null, "BLOCKED", "STOPPED"];
      const safe = scan.sanitized.trim();
      return await stops(port.content, "DIARY", safe, job.entryId, "DROPPED", settingOf(job.companion.identity)) ? [null, "BLOCKED", "STOPPED"] : [safe, null];
    } catch (error) {
      return [null, "ERROR", faultOf(error)];
    }
  }

  /**
   * Writes a community post of the Companion's own if one is due (the database decides), through
   * the same output safety scan as its other words. What comes of it follows the agent settings:
   * a draft for the Owner (the default) or published. Returns how the run ended, or why none started.
   */
  async writePost(companionId: string, port: ChatPort): Promise<PostOutcome | Exclude<PostStart["status"], "WRITE">> {
    const job = await port.postBegin(companionId);
    if (job.status !== "WRITE") return job.status;
    let channel: ReplyTrace["channel"] = "PLATFORM";
    const written = await this.#postText(job, port, used => { channel = used; });
    if (written.fault !== undefined) this.#failed("post", companionId, written.fault, channel);
    return await port.postFinish(job.runId, job.claimId, written.text, written.nothing) ?? "FAILED";
  }

  /** The post; or no text, with `nothing` true when the Companion passed and `fault` when the attempt failed. */
  async #postText(job: PostJob, port: ChatPort, via: (channel: "BYOK" | "EXTERNAL") => void): Promise<{ text: string | null; nothing: boolean; fault?: string }> {
    const failed = (fault: string) => ({ text: null, nothing: false, fault });
    const model = this.#model;
    if (model?.post === undefined) return failed("UNAVAILABLE");
    try {
      const result = await this.#timed(signal => model.post!(job, { port, signal, via }));
      if ("pass" in result) return { text: null, nothing: true };
      if (!("text" in result)) return failed("failed" in result ? result.failed : "REFUSED");
      const scan = this.#safety.scanOutput(result.text.trim());
      const safe = scan.sanitized.trim();
      if (Array.from(safe).length > MAX_POST_CHARS) return failed("TOO_LONG");
      return scan.decision === "BLOCK" || safe.length === 0
        || await stops(port.content, "COMPANION_POST", safe, job.runId, "DROPPED", await childAmong(port.content, safe, [job.companion.companionId])) ? failed("STOPPED") : { text: safe, nothing: false };
    } catch (error) {
      return failed(faultOf(error));
    }
  }

  /**
   * Looks at the conversation's pictures for this turn. Those nobody has described yet (the newest
   * four; two tries each) are fetched and described by the picture-reading model, and what it says
   * is kept with the picture and put into the turn. Returns the pictures of the last few messages
   * themselves (but for those that could not be read), for a model that takes pictures. Without a way to fetch them (a turn no request
   * started) the turn is written from what is already known. Never throws.
   *
   * A try is used up only by what is the picture's own fault: the file is gone or is no picture,
   * the model declines it or has no words for it, the provider calls the request wrong. Storage
   * or the provider failing, no model, no budget, no time left: the picture waits for another turn.
   */
  async #look(turn: ChatClaim, port: ChatPort, fetch: Pictures | undefined, trace: ReplyTrace): Promise<AttachedPicture[]> {
    const sent = turn.history.slice(-LOOKED_AT_MESSAGES).flatMap(message => (message.companionId === null ? (message.images ?? []).map(image => ({ image, said: message.body ?? "" })) : []));
    if (fetch === undefined || sent.length === 0) return [];
    const recent = new Set(turn.history.slice(-RECENT_MESSAGES).flatMap(message => message.images ?? []).map(image => image.path));
    const unseen = sent.filter(({ image }) => image.description === null && image.tries < 2).slice(-MAX_PICTURES);
    const hand = sent.filter(({ image }) => recent.has(image.path)).slice(-MAX_PICTURES);
    // null: there is no picture to be had under this name. "LATER": it could not be fetched now.
    const got = new Map<string, Picture | null | "LATER">();
    await Promise.all([...new Set([...unseen, ...hand].map(({ image }) => image.path))]
      .map(async path => { got.set(path, await fetch(path).catch(() => "LATER" as const)); }));
    const deadline = AbortSignal.timeout(turnCrisis(turn) === null ? this.#lookTimeoutMs : Math.min(this.#lookTimeoutMs, CRISIS_TIMEOUT_MS / 2));
    const model = this.#model;
    const job = (path: string, said: string, picture: Picture): SeeJob => ({ replyId: turn.replyId, claimId: turn.claimId, path, said, picture });
    // Several at once, in one call; one by one when that did not say of each what it shows.
    const together = new Map<string, string>();
    const [first, ...others] = unseen.flatMap(({ image, said }) => { const picture = got.get(image.path); return picture && picture !== "LATER" ? [job(image.path, said, picture)] : []; });
    if (model?.seeAll !== undefined && first !== undefined && others.length > 0) {
      const jobs = [first, ...others] as const;
      const answer = await model.seeAll(jobs, { port, signal: deadline }).catch(() => ({ descriptions: null }));
      if ("descriptions" in answer) answer.descriptions?.forEach((words, i) => { together.set(jobs[i]!.path, words); });
    }
    for (const { image, said } of unseen) {
      const picture = got.get(image.path);
      if (picture === undefined || picture === "LATER") continue;
      let description: string | null = null;
      if (picture !== null) {
        if (model?.see === undefined || (deadline.aborted && !together.has(image.path))) break;
        try {
          const answer = together.has(image.path) ? { description: together.get(image.path)! } : await model.see(job(image.path, said, picture), { port, signal: deadline });
          if ("failed" in answer) break;
          // Kept the way the Owner's own words are read: with keys and passwords masked.
          const words = "description" in answer && answer.description !== null ? maskCredentials(answer.description).trim() : "";
          if (words.length > 0) description = words;
        } catch (error) {
          // A request the provider calls wrong is about this picture. Anything else is not: stop looking for now.
          if (!(error instanceof ProviderError && [400, 413, 415, 422].includes(error.status))) break;
        }
      }
      await port.imageSeen(image.path, description).catch(() => undefined);
      image.description = description;
      image.tries += 1;
      if (description !== null) trace.seen = (trace.seen ?? 0) + 1;
    }
    // One that could not be read is not handed along either: the provider would refuse the reply for it, and the next five.
    const shown = hand.filter(({ image }) => image.description !== null || image.tries === 0).flatMap(({ image }) => { const picture = got.get(image.path); return picture && picture !== "LATER" ? [{ path: image.path, picture }] : []; });
    if (shown.length > 0) trace.shown = shown.length;
    return shown;
  }

  /** Runs a model call under a time limit, less what the turn already spent (it keeps a third at least). */
  async #timed<T>(call: (signal: AbortSignal) => Promise<T>, spentMs = 0, limitMs = this.#timeoutMs): Promise<T> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new ModelTimeout()), Math.max(limitMs - spentMs, limitMs / 3));
    try {
      const stopped = new Promise<never>((_, reject) => abort.signal.addEventListener("abort", () => reject(abort.signal.reason)));
      return await Promise.race([call(abort.signal), stopped]);
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
  }

  /**
   * Says the messages still to be said (`results` null), in the Companion's voice, while today's
   * voice messages last. A message that cannot be said (over the limit, the provider failed or took
   * too long) stays text, and `results` says why: undefined when every message is text.
   */
  async #speak(turn: ChatClaim, port: ChatPort, texts: readonly string[], tones: readonly (Emotion | null)[],
    results: (VoiceResult | null)[], trace: ReplyTrace) {
    const voices = this.#voices;
    const voice = results.includes(null) ? await voiceOf(voices, port, turn.companion.settings.voice) : undefined;
    if (voices === undefined || voice === undefined) return undefined;
    const started = Date.now();
    const today = await port.voiceLeft().catch(() => null);
    let left = today?.companion ?? null;
    const signal = AbortSignal.timeout(this.#speechTimeoutMs);
    const clips = await Promise.all(texts.map(async (text, i): Promise<Clip | null> => {
      if (results[i] !== null) return null;
      if (left === null || left <= 0) {
        results[i] = today === null ? "LIMIT_UNKNOWN" : today.capped === undefined ? "OVER_LIMIT" : "PLATFORM_LIMIT";
        return null;
      }
      left -= 1;
      try {
        const clip = await voices.speak(text, voice, tones[i]!, signal);
        // Booked for the cost page and the platform's daily cap; a booking that fails must not cost the Owner the message.
        await port.voiceUsed("SPEAK", clip.characters).catch(() => undefined);
        results[i] = "SPOKEN";
        return clip;
      } catch (error) {
        if (outOfMoney(error)) await port.providerUnpaid?.(voices.catalog.provider.kind).catch(() => undefined);
        results[i] = signal.aborted ? "SPEECH_TIMEOUT" : error instanceof SpeechError ? `SPEECH_FAILED_${error.code}` : "SPEECH_FAILED";
        return null;
      }
    }));
    trace.speechMs = Date.now() - started;
    return clips.some(clip => clip !== null) ? clips : undefined;
  }

  /** `silent`: why this Companion has no voice messages now, or null when it has a voice. */
  async #answer(turn: ChatClaim, port: ChatPort, trace: ReplyTrace, silent: VoiceResult | null,
    pictures: readonly AttachedPicture[] = [], spentMs = 0): Promise<Answered> {
    const answered = await this.#write(turn, port, trace, silent, pictures, spentMs);
    const [outcome, bodies, , action, , , , , , read] = answered;
    if (turn.reach?.kind === "REMINDER") {
      // A reminder is delivered whatever happened to the model (none, switched off, out of budget, a
      // refusal, an answer that could not be used): in plain words. Its note passed the scan when it was set.
      // An action and not a word (it hugged the Owner and said nothing): the action stays, and the words are added.
      return bodies?.length ? answered : ["SENT", [plainReminder(turn.reach.note)], undefined, action];
    }
    if (outcome === "SENT") return answered;
    let instead = await this.#care(turn, port, outcome, trace.fault, read);
    // Cared for by another Companion already: one that need not answer leaves it at that, and one that must does not
    // show them a failure behind it.
    if (instead?.length === 0 && turn.optional) return ["PASSED", null];
    if (instead?.length === 0 && !turn.direct) instead = [CARING_TOO];
    // What the provider would not read is passed over in the Companion's own voice, where somebody waits for an answer.
    if (instead === undefined && outcome === "BLOCKED" && trace.fault === "REFUSED") {
      if (turn.optional || turn.reach) return ["PASSED", null];
      instead = [wayOut(turn.replyId)];
    }
    if (!instead?.length) return answered;
    trace.voice = instead.map(() => silent ?? "NO_MARK");
    return ["SENT", instead, undefined, undefined, undefined, undefined, undefined, undefined, undefined, read];
  }

  /**
   * What an Owner in a crisis gets when the model gave no words for them, whatever the reason (no model, no
   * budget, a switch, a refusal, a failure, an answer that was stopped): a caring line, with the help lines
   * where the sign was clear. Undefined when there is no sign; empty when they have been answered already: the line
   * stands after their last message, or, where the model chose to stay quiet, another Companion spoke to them.
   * `read`: what the model itself had read in their words.
   */
  async #care(turn: ChatClaim, port: ChatPort, outcome: ChatOutcome, fault: string | undefined, read: CrisisLevel | undefined): Promise<string[] | undefined> {
    if (turn.replyTo !== "OWNER" || answersAction(turn)) return undefined;
    const since = turn.history.slice(turn.history.findLastIndex(message => message.companionId === null) + 1);
    // Behind another Companion's answer one that may stay quiet looks only at what it is asked now, not at all said since it last
    // spoke. And what was said earlier today counts only while no model can answer at all.
    const behind = turn.optional && since.length > 0;
    const asked = !behind || turn.answers === undefined ? turn
      : { ...turn, history: turn.history.filter(message => message.companionId !== null || turn.answers!.includes(message.sentAt)) };
    const now = [turnCrisis(asked)?.level, read];
    const level = now.includes("HIGH") || (fault !== undefined && !behind && recentCrisis(turn, new Date())) ? "HIGH" : now.find(sign => sign !== undefined);
    if (level === undefined) return undefined;
    if (since.some(message => caredAlone(message.body)) || (outcome === "PASSED" && fault === undefined && since.length > 0)) return [];
    const help = level === "HIGH" ? await helpText(port) : "";
    return caring(help, fault === undefined ? CARING_WAY_OUT : (fault === "REFUSED" ? caringUnread : caringAlone)(help !== ""));
  }

  async #write(turn: ChatClaim, port: ChatPort, trace: ReplyTrace, silent: VoiceResult | null,
    pictures: readonly AttachedPicture[], spentMs: number): Promise<Answered> {
    const model = this.#model;
    if (turn.agentAway !== undefined) {
      [trace.channel, trace.connection, trace.fault] = ["EXTERNAL", turn.agentAway, turn.agentAway];
      return [turn.optional ? "PASSED" : "ERROR", null];
    }
    // Three times begun and never finished: whatever broke off the writing is not tried again on somebody in a crisis.
    if (turn.spent) { trace.fault = "SPENT"; return [turn.optional ? "PASSED" : "ERROR", null]; }
    if (model === undefined) { trace.fault = "UNAVAILABLE"; return [turn.optional ? "PASSED" : "UNAVAILABLE", null]; }
    // What the model read in the Owner's words goes along with a reply that cannot be shown, too.
    let crisis: CrisisLevel | undefined;
    const unshown = (outcome: ChatOutcome, fault?: string): Answered => {
      if (fault !== undefined) trace.fault = fault;
      return [outcome, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, crisis];
    };
    try {
      const started = Date.now();
      const recorded: ChatActivity[] = [];
      let flushedCount = 0;
      const pushActivity = (item: ChatActivity): void => {
        recorded.push(item);
        const safe = sanitizeActivities(recorded);
        if (safe.length > flushedCount) {
          flushedCount = safe.length;
          void port.saveActivity?.(turn.replyId, turn.claimId, safe).catch(() => undefined);
        }
      };
      if ((trace.seen ?? 0) > 0 || pictures.length > 0) {
        pushActivity(pictureActivity(Math.max(trace.seen ?? 0, pictures.length)));
      }
      // The Companion's tools, where the turn may use them. Without them (none connected, or they cannot be read now) it answers as ever.
      const tools = turn.canUseTools === true ? await this.#toolboxes?.(turn, port, pushActivity).catch(() => undefined) : undefined;
      const result = await this.#timed(signal => model.reply(turn, { port, signal, via: channel => { trace.channel = channel; },
        searched: (searches, inputTokens) => { trace.web = searches; trace.webTokens = inputTokens; },
        billed: ({ inputTokens, cachedTokens }) => {
          if (inputTokens > 0) Object.assign(trace, { inputTokens }, cachedTokens === undefined ? {} : { cachedTokens });
        },
        backup: () => { trace.key = "BACKUP"; }, builtin: () => { trace.builtin = (trace.builtin ?? 0) + 1; },
        fault: word => { trace.fault = word; }, activity: pushActivity, ...(pictures.length > 0 ? { pictures } : {}), ...(tools === undefined ? {} : { tools }) }),
      spentMs, turnCrisis(turn) === null ? this.#timeoutMs : Math.min(this.#timeoutMs, CRISIS_TIMEOUT_MS))
        .finally(() => {
          trace.modelMs = Date.now() - started;
          if (tools !== undefined) { trace.tools = tools.used.calls; if (tools.used.asked) trace.asked = true; }
        });
      if ("pass" in result) return turn.optional ? unshown("PASSED") : unshown("ERROR", "EMPTY");
      if ("refused" in result) return unshown("BLOCKED", "REFUSED");
      // An optional turn that cannot be made simply stays quiet; one that must answer says why. In a group with nothing
      // left for today somebody should say so: the database knows whether it is this one (chat_finish).
      if ("failed" in result) {
        const quiet = turn.optional && (turn.direct || turn.replyTo !== "OWNER" || result.failed === "UNAVAILABLE");
        return unshown(quiet ? "PASSED" : result.failed, result.failed);
      }
      // What the model read in the Owner's words, when the word list had not already found something as
      // serious. The mark goes first and in any case: it is the server's alone. The Owner's own agent is not asked.
      const marked = splitCrisis(result.messages);
      const known = turnCrisis(turn)?.level;
      crisis = marked.level === null || turn.replyTo !== "OWNER" || trace.channel === "EXTERNAL" || known === "HIGH" || known === marked.level
        ? undefined : marked.level;
      // An action of its own, where it may do one; its mark is removed from the text either way.
      const acted = splitAction(marked.messages);
      const action = turn.canAct && acted.action !== null ? acted.action : undefined;
      // The same for reminders: set and cancelled only while it answers the Owner where it may. A note the safety
      // scan would stop is not kept: the reminder is asked for without one, and the Owner is told that it was not set.
      // A post it shares, from those it was shown; the mark goes either way.
      const shared = splitShare(acted.messages, turn.sharable);
      const reminded = splitReminders(shared.messages, turn.reminders, turn.timeZone);
      const cancel = turn.canRemind ? reminded.cancel : [];
      const set = !turn.canRemind ? [] : reminded.set.map(one => this.#safety.scanOutput(one.note).decision === "BLOCK" ? { ...one, note: "" } : one);
      const reminders: ReminderChange | undefined = set.length === 0 && cancel.length === 0 ? undefined
        : { ...(set.length > 0 && { set }), ...(cancel.length > 0 && { cancel }) };
      // And its mood: kept only where it was told how to change it, and its cause only if the scan lets it pass.
      // The Owner's own agent is never told about it, so it neither changes the mood nor speaks in it.
      const feels = turn.canFeel === true && trace.channel !== "EXTERNAL";
      const felt = splitMood(splitFollowUps(reminded.messages, []).messages);
      // The follow-ups it says it dealt with: only ones it was shown, and never by the Owner's own agent (it is not told about them).
      const asked = splitFollowUps(reminded.messages, trace.channel === "EXTERNAL" || !turn.direct ? [] : turn.followUps ?? []).done;
      const mood = !feels || felt.mood === null ? undefined
        : felt.mood.cause === null || this.#safety.scanOutput(felt.mood.cause).decision === "ALLOW" ? felt.mood : { ...felt.mood, cause: null };
      // A voice message keeps its sound marks （笑） through the rules and the safety scan; the Owner
      // reads it without them (`shown`), and the voice makes the sounds. One that is only marks is nothing.
      const shown = (part: { text: string; voice: false | Emotion | null }) => part.voice === false ? part.text : unvoiced(part.text);
      const spoken = felt.messages.map(message => splitVoice(message.trim())).filter(part => shown(part).length > 0);
      // The Owner's own rules over what it says (正则替换). Rules that would leave nothing of the reply, or a message too long to send, are not followed.
      const rules = turn.companion.settings.replyRules;
      const after = applyRules(spoken.map(part => part.text), rules);
      const ruled = spoken.map((part, i) => ({ ...part, text: after[i]!.trim() })).filter(part => shown(part).length > 0);
      const said = ruled.length > 0 && ruled.every(part => part.text.length <= MAX_CHARS) ? ruled : spoken;
      // Messages joined into the last one are text: joined as the Owner reads them.
      const merged = (i: number) => said.length > MAX_MESSAGES && i >= MAX_MESSAGES - 1;
      const parts = said.map((part, i) => merged(i) ? shown(part) : part.text);
      const messages = mergeReplyMessages(parts, MAX_MESSAGES);
      // The model read a crisis and wrote nothing but its mark: the Owner gets a caring line, and the crisis is recorded.
      if (messages.length === 0 && action === undefined && marked.level !== null && turn.replyTo === "OWNER") {
        const instead = caring(known === "HIGH" || marked.level === "HIGH" ? await helpText(port) : "");
        trace.voice = instead.map(() => silent ?? "NO_MARK");
        return ["SENT", instead, undefined, undefined, undefined, undefined, undefined, undefined, undefined, crisis];
      }
      // Nothing to say (and nothing done) or an over-long message is the model misbehaving, not a safety problem: it may be retried.
      if (messages.length === 0 && action === undefined) return unshown("ERROR", "EMPTY");
      if (messages.some(text => text.length > MAX_CHARS)) return unshown("ERROR", "TOO_LONG");
      // In a crisis it was given the help lines to pass on: those numbers are not masked as private.
      const help = known === "HIGH" || crisis === "HIGH" ? await helpText(port) : "";
      const keep = helpNumbers(help);
      const scans = messages.map(text => this.#safety.scanOutput(text, keep));
      if (scans.some(scan => scan.decision === "BLOCK")) return unshown("BLOCKED");
      // A number or an address stays as it was said, in a group too: the Owner of all of them is the only one who reads it.
      const safe = messages.map(text => text.trim());
      // What the Owner reads: a voice message without its sound marks, whether it is said or ends up as text.
      const bodies = safe.map((text, i) => merged(i) || said[i]!.voice === false ? text : unvoiced(text));
      // The content rules, over all it says and what it would have kept: a reply they stop leaves nothing
      // behind, but for the crisis it read. Where nobody waits for one it stays quiet (a reminder is then delivered in plain words).
      const unasked = turn.optional || Boolean(turn.reach);
      const words = [...bodies, ...set.map(one => one.note), mood?.cause ?? ""].join("\n"), before = turn.history.map(message => message.body ?? "").join("\n");
      // In a group it is said to the others too, or about them: one of them may be a child.
      const others = turn.direct ? [] : turn.members.map(member => member.companionId).filter(id => id !== turn.companion.companionId);
      const setting = await childAmong(port.content, words, others, before) ?? settingOf(turn.companion.identity, before);
      if (await stops(port.content, "REPLY", words, turn.replyId, unasked ? "DROPPED" : "REPLACED", setting)) {
        if (unasked) return unshown("PASSED");
        const instead = known === undefined && crisis === undefined ? [wayOut(turn.replyId)] : caring(help);
        trace.voice = instead.map(() => silent ?? "REDACTED");
        return ["SENT", instead, undefined, undefined, undefined, undefined, undefined, undefined, undefined, crisis];
      }
      // Why each message is text, or null when it is to be said. When more than twelve came, the last
      // holds the rest joined together: that one is text. So is a message with a phone number or an address
      // in it: the speech provider is not given those.
      const results = safe.map((_text, i): VoiceResult | null => silent
        ?? (parts.length > MAX_MESSAGES && i === MAX_MESSAGES - 1 ? "MERGED"
          : said[i]!.voice === false ? "NO_MARK"
          : scans[i]!.decision === "REDACT" ? "REDACTED"
          : Array.from(bodies[i]!).length > MAX_VOICE_CHARS ? "TOO_LONG" : null));
      // A voice message without a tone of its own takes the Companion's mood. It is said with its sounds.
      const clips = await this.#speak(turn, port, safe.map(voiced), said.map(part => part.voice || (feels ? moodTone(turn.mood) : null)), results, trace);
      trace.voice = results.map(result => result ?? "VOICE_UNAVAILABLE");
      const activities = sanitizeActivities(recorded);
      return ["SENT", bodies, clips, action, reminders, mood, activities.length > 0 ? activities : undefined, shared.postId ?? undefined,
        asked.length > 0 ? asked : undefined, crisis];
    } catch (error) {
      // The Owner's own key or agent: why it failed, or that it did not answer within the turn's time.
      if (error instanceof ConnectionFailed) trace.connection = error.reason;
      else if (error instanceof ModelTimeout && trace.channel !== "PLATFORM") trace.connection = "UNREACHABLE";
      return unshown("ERROR", faultOf(error)); // the model failed, timed out, or answered in the wrong shape
    }
  }
}
