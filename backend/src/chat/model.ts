/** What a model that speaks for a Companion is asked for, and what it may answer. */
import type { ChatActivity } from "./activities.ts";
import type { ChatClaim, ChatPort, DiaryJob, FollowUpNote, LifeJob, MemoryJob, MemoryNote, Picture, PostJob } from "./port.ts";
import type { Toolbox } from "../tools/box.ts";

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
