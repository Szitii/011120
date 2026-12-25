/** The log's one line per turn, per remembering and per thing written in the background. */
import type { CrisisLevel } from "./crisis.ts";
import type { ConnectionFailure } from "../../../contracts/chat.ts";
import type { ChatClaim, ChatOutcome } from "./port.ts";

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
