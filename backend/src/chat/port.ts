/**
 * What the server asks of the database for the Owner (`ChatPort`; postgres.ts does it), and the shapes of what it hands a turn.
 * More than the chat: 小家, 私信, the account and notifications are asked for through it too (docs/design/ARCHITECTURE.md, 边界不清的地方).
 */
import type { ChatActivity, ChatImageInput, ChatSettings, ChatShareInput, CompanionMood, ConnectionFailure, DiaryEntry, DiarySettings, MoodWord, OwnerCity } from "../../../contracts/chat.ts";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import type { Connection } from "../connections/model.ts";
import type { Clip } from "./voices.ts";
import type { ContentPort } from "../content/guard.ts";
import type { AppErrorReport } from "../errors/report.ts";

/** What the server needs to write one Companion reply (from chat_claim). */
export interface ChatClaim {
  chatId: string;
  replyId: string;
  claimId: string;
  /**
   * What this turn answers: the Owner's message, another Companion, or nobody (SELF: it writes on
   * its own; REMINDER: it delivers a reminder). For the last two, `reach` says more.
   */
  replyTo: "OWNER" | "COMPANION" | "SELF" | "REMINDER";
  /**
   * For a turn that answers the Owner: when each of the messages it is to answer was sent (their `sentAt` in the history).
   * Several, when they wrote several in a row. Left out by an older database.
   */
  answers?: string[];
  /** true: a call the Owner said yes to has come back since, and this turn is to tell them (tool_request_finish). */
  resultIn?: boolean;
  /** true: it may stay quiet (answer { pass: true }) if the message does not concern it. */
  optional: boolean;
  /** A one-to-one chat (otherwise a group). */
  direct: boolean;
  companion: { companionId: string; displayName: string; identity: unknown; settings: ChatSettings };
  members: { companionId: string; displayName: string; avatar?: string | null }[];
  /**
   * The newest shown messages that fit the operators' numbers (chat_quota.history_chars, history_messages), oldest
   * first; companionId null is the Owner. An action has no body. They start at the same message turn after turn until
   * they no longer fit (chat_window), so a provider can cache them.
   */
  history: {
    companionId: string | null; body: string | null; action: CompanionAction | null; mentions: string[]; sentAt: string;
    /** A voice message (the body is what was said). */
    voice?: boolean;
    /** The pictures the Owner sent with it; null or left out: none. */
    images?: HistoryImage[] | null;
    /** A call the Companion asked the Owner to confirm with this reply, and what became of it; null or left out: none. */
    toolRequest?: { server: string; tool: string; status: "PENDING" | "EXPIRED" | "RUNNING" | "DONE" | "FAILED" | "DECLINED"; result: string | null;
      /** When the Owner answered; null or left out while it waits. */
      decidedAt?: string | null } | null;
    /** A community post or comment shared with it, as the Companion's own community identity sees it; null or left out: none. */
    share?: HistoryShare | null;
  }[];
  /** How many characters of the conversation may be told; left out by an older database. */
  historyChars?: number;
  /** The running summary of the one-to-one chat (up to `until`), once older talk is no longer in `history`; null or left out: none. */
  summary?: ChatSummary | null;
  /**
   * Posts it may share with this reply ([分享:n]), newest first: only while the operators' switch
   * COMPANION_SHARE is on and it answers its Owner (or writes first) one-to-one. Left out or []: none.
   */
  sharable?: SharablePost[];
  /**
   * The Owner's own community posts of the last 7 days that the Companion's community identity can
   * see, newest first (at most 3), leaving out ones it commented on or that were shared in this chat:
   * only when it answers its Owner, writes first or delivers a reminder one-to-one. Left out or []: none.
   */
  ownerPosts?: OwnerPost[];
  /** The Companion may use the tools its Owner connected in this turn (the operators' switch, a one-to-one chat, answering the Owner). */
  canUseTools?: boolean;
  /** The Owner's time zone (an IANA name); left out by an older database: Asia/Shanghai. */
  timeZone?: string;
  /** The title the Owner set for this Companion (settings.preferredUserTitle), else the name they go by in the app; null or left out: no name. */
  ownerName?: string | null;
  /** true: in this reply it may do one home-room action to the Owner (one-to-one chats, when switched on). */
  canAct?: boolean;
  /** Why it writes without being written to; null or left out for an ordinary turn. */
  reach?: Reach | null;
  /** true: in this reply it may set a reminder for the Owner and cancel ones it set (answering the Owner one-to-one, when switched on). */
  canRemind?: boolean;
  /** The reminders it still has to deliver, soonest first (at most 20). */
  reminders?: { id: string; dueAt: string; note: string }[];
  /** true: the operators let Companions search the web and this turn answers the Owner. Whether this reply can depends on the model that writes it. */
  canBrowse?: boolean;
  /** Its mood now (already faded); null or left out: none, or the switch is off. */
  mood?: CompanionMood | null;
  /** true: the operators' switch COMPANION_MOOD is on, so it is told how to change its mood with a mark. */
  canFeel?: boolean;
  /** The days the Owner keeps with it (dates YYYY-MM-DD); left out by an older database. */
  days?: ClaimDays | null;
  /** The phrase only the two of them share; told in a one-to-one chat only. Null or left out: none. */
  secret?: { phrase: string; meaning: string | null } | null;
  /** The Owner's city (所在城市), sent only while the operators' switch COMPANION_WEATHER is on. Null or left out: none. */
  city?: OwnerCity | null;
  /**
   * The Owner's own agent is to answer this and is not there; the turn is handed over because the Owner is in a crisis.
   * No model is asked. Left out: any other turn.
   */
  agentAway?: "AGENT_OFFLINE" | "AGENT_KEY_EXPIRED";
  /**
   * true: it was begun three times and never finished, and the Owner has been in a crisis today. No model is asked:
   * they get the caring line, or the turn ends as a failure. Left out by an older database.
   */
  spent?: boolean;
  /** Server only, set before the prompt is written: the weather in `city` now, like "小雨，8°C". */
  weather?: string | null;
  /**
   * What it means to ask the Owner about, whose day has come (at most 3, the earliest first): only
   * while the operators' switch COMPANION_FOLLOW_UP is on. Left out or []: none.
   */
  followUps?: FollowUp[];
  /** Its own life of today and yesterday, newest first: only while the switch COMPANION_LIFE is on. Left out or []: none. */
  life?: LifeDay[];
  /** Server only, set before the prompt is written: the operators' switch CONTENT_SEXUAL_BLOCK is on. */
  noExplicit?: boolean;
  /** Server only: the Owner said something very serious in the last day that `history` no longer holds (lately in prompt/context.ts). */
  grave?: boolean;
}

/** What the two of them talked about up to `until`, as the notes last summed it up (MemoryJob). */
export interface ChatSummary { body: string; until: string }

/** A day of the Companion's own life (YYYY-MM-DD) and what it did, a few lines. */
export interface LifeDay { day: string; body: string }

/** A day of its own life to write (life_begin said WRITE). */
export interface LifeJob {
  status: "WRITE";
  lifeId: string;
  claimId: string;
  /** The Owner's today (YYYY-MM-DD). */
  day: string;
  companion: ChatClaim["companion"];
  /** The days before (at most 3), oldest first. */
  recent: LifeDay[];
  timeZone?: ChatClaim["timeZone"];
  ownerName?: ChatClaim["ownerName"];
  mood?: ChatClaim["mood"];
}

/** life_begin: a job, or why nothing is written now. OWN_MODEL: the Companion is on the Owner's own key or agent, also one on their computer. */
export type LifeStart = LifeJob | { status: "OFF" | "OWN_MODEL" | "NOT_DUE" | "WRITING" | "DONE" };

/** Something the Owner said was coming, to ask about from `askOn` (YYYY-MM-DD) on. */
export interface FollowUp { id: string; body: string; askOn: string }

/** A follow-up the notes add: what to ask about, and from which day (YYYY-MM-DD). */
export interface FollowUpNote { body: string; askOn: string }

/** 在一起, the running marriage, the last divorce (when not married again), and the Owner's own days. */
export interface ClaimDays {
  /** The Owner's today in the anniversary's time zone, as the days list counts it. */
  today?: string;
  together?: string | null;
  married?: string | null;
  divorced?: string | null;
  own?: { title: string; date: string }[];
}

/** The mood a reply sets: a word (平静: none any more), 1 有点 to 3 很, and why. */
export interface MoodChange { mood: MoodWord | "平静"; strength: 1 | 2 | 3; cause: string | null }

/** GREETING: the Owner has been away and it may write first. REMINDER: it promised to say `note` at `dueAt`. */
export type Reach = { kind: "GREETING" } | { kind: "REMINDER"; note: string; dueAt: string };

/**
 * What a reply changes about the Companion's reminders: those to set (`at` is the Owner's local time, "2026-11-27 08:00",
 * null when the mark could not be read; `note` what to remind of) and the ids of ones to cancel. The database sets
 * them, and tells the Owner of each that could not be set.
 */
export interface ReminderChange { set?: { at: string | null; note: string }[]; cancel?: string[] }

/**
 * A picture in the conversation as a turn gets it. `description`: what the picture-reading model
 * made of it, null while nobody has looked (after `tries` attempts: 2 and still null, it cannot be
 * seen). `attached`: set by the API server for a model that takes pictures: this one is handed to
 * it as picture number n.
 */
export interface HistoryImage { path: string; description: string | null; tries: number; attached?: number }

/**
 * A shared post or comment as the Companion is told about it. Not available (deleted, or its own
 * community identity cannot see it): nothing else. `body` is up to 1000 characters; for a comment,
 * `post` is the post it is under (its body up to 500).
 */
export interface HistoryShare {
  kind: "POST" | "COMMENT";
  available: boolean;
  /** Everyone may read the post (and so a comment under it); left out by an older database. */
  public?: boolean;
  author?: string;
  body?: string;
  post?: { author: string; body: string } | null;
}

/** A post the Companion saw (by an identity it follows) and may share: who wrote it and up to 200 characters of it. */
export interface SharablePost { postId: string; author: string; body: string }

/** One of the Owner's recent posts: up to 200 characters of it, how many pictures it shows, likes and comments it can see. */
export interface OwnerPost { postId: string; postedAt: string; body: string; images: number; likes: number; comments: number }

/** A picture's bytes, as a model request carries them. */
export interface Picture { mime: "image/jpeg" | "image/png" | "image/webp"; base64: string }

/** chat_reach_begin: a turn was queued in `chatId`, or why none was. */
export type ReachStart = { status: "QUEUED"; chatId: string } | { status: "OFF" | "BUSY" | "NOT_DUE" };

export type ChatOutcome = "SENT" | "PASSED" | "BLOCKED" | "ERROR" | "UNAVAILABLE" | "DISABLED" | "QUOTA";

/** One model call to book in the compute ledger before it starts (chat_reserve). */
export interface ChatReservation {
  replyId: string;
  claimId: string;
  /** REPLY: writing the answer. DECIDE: the cheap "should it speak?" check. */
  purpose: "REPLY" | "DECIDE";
  provider: string;
  model: string;
  pricingVersion: string;
  inputTokens: number;
  outputTokens: number;
  costMinor: number;
  traceId: string;
  /**
   * Which of the turn's calls of this purpose it is, when there is more than one: left out for the
   * reply itself, "see:<file uuid>" for the description of a picture. Each step is booked once.
   */
  step?: string;
}

/** RESERVED: go ahead. STALE: the turn moved on. DISABLED: switched off. QUOTA: today's budget is used up. */
export type ReservationDecision = { decision: "RESERVED"; transactionId: string } | { decision: "STALE" | "DISABLED" | "QUOTA" };

/** A diary entry to write (diary_begin said WRITE): the Companion and what happened since its last entry. */
export interface DiaryJob {
  status: "WRITE";
  entryId: string;
  claimId: string;
  companion: ChatClaim["companion"];
  /** The one-to-one chat, oldest first; companionId null is the Owner. An action has no body. `images`: the pictures sent with it. */
  messages: { companionId: string | null; body: string | null; action: CompanionAction | null; sentAt: string; images?: HistoryImage[] | null }[];
  /** Its own community posts and comments, oldest first. */
  posts: { kind: "POST" | "COMMENT"; body: string; at: string }[];
  /** How its last entry began (up to 200 characters), so that this one does not begin the same; null or left out: none. */
  lastEntry?: string | null;
  days?: ChatClaim["days"];
  timeZone?: ChatClaim["timeZone"];
  ownerName?: ChatClaim["ownerName"];
  mood?: ChatClaim["mood"];
  /** Server only: some of the talk, or all of it, is left out because the provider would not read it (diaryWithLess). `grave`: something very serious among it. */
  unread?: { all: boolean; grave: boolean };
}

/** A community post to write on its own (agent_auto_begin said WRITE). */
export interface PostJob {
  status: "WRITE";
  runId: string;
  claimId: string;
  companion: ChatClaim["companion"];
  /** The Owner's local time, "M/D HH:MM". */
  localTime: string;
  /** Its own latest posts, oldest first, so it does not repeat itself. */
  own: { body: string; at: string }[];
  /** A few recent public posts by others, oldest first. */
  others: { author: string; body: string; at: string }[];
}

/** A skill that is switched on, as a prompt takes it. `tool`: the built-in tool an official skill carries (tools/builtin.ts). */
export interface SkillNote { title: string; body: string; tool?: string }

/** A world book entry as a prompt takes it: told to the model while one of its `keys` is in the conversation. */
export interface WorldNote { keys: readonly string[]; body: string; enabled?: boolean | undefined }

/**
 * One long-term memory as a prompt takes it. `createdAt` (when it was noted down) dates its line.
 * `important`: a lasting fact, or one the Owner wrote; told before the others when not all fit.
 * `source` OWNER: the Owner's own words, whose 我 is the Owner and not the Companion.
 */
export interface Remembered { body: string; createdAt?: string | undefined; important?: boolean | undefined; source?: string | undefined }

/** A memory the notes can name. Only one the Companion noted down itself (source AUTO) may be replaced. */
export interface KnownMemory extends Remembered { id: string; source: string }

/**
 * One sentence to remember; `replaces` is the id of the memory it takes the place of, or null for a
 * new one. `importance`: 3 a lasting fact, 1 soon out of date, 2 (or left out) the rest; what
 * matters least makes room first when 200 are full.
 */
export interface MemoryNote { body: string; replaces: string | null; importance?: 1 | 2 | 3 }

/** Memories to note down from the one-to-one chat (memory_auto_begin said WRITE). */
export interface MemoryJob {
  status: "WRITE";
  claimId: string;
  companion: Pick<ChatClaim["companion"], "companionId" | "displayName">;
  /**
   * The chat since the last time, oldest first; companionId null is the Owner. The database hands over what one
   * look reads (chat_quota.memory_batch_chars) and counts all of it as read, so none of it may be left out.
   */
  messages: { companionId: string | null; body: string; action: null; sentAt: string }[];
  /** Every memory it has (at most 200), newest first. */
  known: KnownMemory[];
  timeZone?: ChatClaim["timeZone"];
  /** The running summary so far, which the notes bring up to date; null or left out: none yet. */
  summary?: string | null;
  /** How many sentences this look may keep (chat_quota.memory_notes). */
  maxNotes?: number;
  /** true: the switch COMPANION_FOLLOW_UP is on, so the notes may add follow-ups. */
  canAsk?: boolean;
  /** The follow-ups it already waits on, the earliest first. */
  followUps?: FollowUp[];
}

/** memory_auto_begin: a job, or why nothing is noted down now. */
export type MemoryStart = MemoryJob | { status: "OFF" | "WRITING" | "NOT_DUE" };

/** agent_auto_begin: a job, or why nothing is written now. */
export type PostStart = PostJob | { status: "OFF" | "WRITING" } | { status: "NOT_DUE"; nextAt: string }
  | { status: "REFUSED"; reason: string };

/** How a run ended: a draft for the Owner, published, nothing to say, refused by the settings, or failed. */
export type PostOutcome = "DRAFT" | "PUBLISHED" | "NOTHING" | "REFUSED" | "FAILED";

/** diary_begin: a job, or why nothing is written now. LOCAL_AGENT: the chat is with an agent on the Owner's own computer, so no platform model may read it. */
export type DiaryStart = DiaryJob | { status: "OFF" | "WRITING" | "NOTHING_NEW" | "LOCAL_AGENT" } | { status: "NOT_DUE"; nextAt: string };

/** What a model call costs, before it starts; the caller adds which turn or entry it is for. */
export type Booking = Pick<ChatReservation, "provider" | "model" | "pricingVersion" | "inputTokens" | "outputTokens" | "costMinor">;

/** What an agent key may do. Without LOCAL_BINDING only the first two and COMMUNITY_COMMENT (migration 0142). */
export type AgentScope = "COMMUNITY_READ" | "COMMUNITY_DRAFT" | "CHAT_RECEIVE" | "CHAT_REPLY" | "LOCAL_BINDING" | "COMMUNITY_POST" | "COMMUNITY_COMMENT" | "COMMUNITY_LIKE" | "COMMUNITY_FOLLOW";
export const AGENT_SCOPES: readonly AgentScope[] = ["COMMUNITY_READ", "COMMUNITY_DRAFT", "CHAT_RECEIVE", "CHAT_REPLY", "LOCAL_BINDING",
  "COMMUNITY_POST", "COMMUNITY_COMMENT", "COMMUNITY_LIKE", "COMMUNITY_FOLLOW"];

/** Every call runs as the signed-in Owner; the database checks ownership. */
export interface ChatPort {
  /** The content rules' switch and records (content/guard.ts). Left out by test stand-ins. */
  readonly content?: ContentPort;
  open(companionIds: string[], title: string | null, keyHash: string): Promise<unknown>;
  list(): Promise<unknown>;
  read(chatId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** `images`: pictures the Owner uploaded, to go with the message; `share`: a community post or comment (with either, `body` may be empty). */
  send(chatId: string, body: string, mentions: string[], keyHash: string, images?: readonly ChatImageInput[], share?: ChatShareInput): Promise<unknown>;
  /** Server only: what the picture-reading model made of a chat picture, or null when it could not be read this time. */
  imageSeen(path: string, description: string | null): Promise<unknown>;
  retry(chatId: string, messageId: string): Promise<unknown>;
  /**
   * Recalls one of the Owner's own messages (within 24 hours): { message, droppedImages, typing,
   * replying }; droppedImages: the paths of its pictures, now on no message, for the server to delete.
   */
  recall(chatId: string, messageId: string): Promise<unknown>;
  /** A home-room action, recorded in the one-to-one chat with the Companion. */
  act(companionId: string, action: CompanionAction, keyHash: string): Promise<unknown>;
  remove(chatId: string): Promise<unknown>;
  /** A built-in avatar ("preset:<id>"), an uploaded one ("upload:<file>") or null, for the Owner (companionId null) or one of their Companions. */
  saveAvatar(companionId: string | null, avatar: string | null): Promise<unknown>;
  /** Deletes the Owner's Companion and what was private to it (chats, diary, memories, keys). */
  deleteCompanion(companionId: string): Promise<unknown>;
  /** The Owner has read up to this message (only moves forward); returns the chat. */
  markRead(chatId: string, messageId: string): Promise<unknown>;
  /** The switches the operators control (groupChatCreate, groupChatSend). */
  features(): Promise<unknown>;
  /** The Owner's wallet (GET /v0/wallet). */
  wallet(): Promise<unknown>;
  /** What the credits came from and went for, 30 from the newest before `before` (GET /v0/wallet/entries). */
  walletEntries(before: string | null): Promise<unknown>;
  /** Reports 1 to 20 messages of one of the Owner's chats ({ id, status, createdAt }); the same key answers the first. */
  reportChat(chatId: string, messageIds: readonly string[], reason: string, details: string, keyHash: string): Promise<unknown>;
  /** 私信 (contracts/dms.ts, migration 0120): a page of the signed-in person's conversations in one box. */
  dmList(box: "INBOX" | "REQUESTS", beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** Writes to a person (their community identity); { conversation, message }. */
  dmStart(recipientId: string, body: string | null, share: ChatShareInput | null, keyHash: string): Promise<unknown>;
  /** Writes in one of the person's conversations; { conversation, message }. */
  dmSend(conversationId: string, body: string | null, share: ChatShareInput | null, keyHash: string): Promise<unknown>;
  /** The conversation and a page of its messages, newest first. */
  dmMessages(conversationId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** Read up to that message (null: everything); the conversation. */
  dmRead(conversationId: string, messageId: string | null): Promise<unknown>;
  /** Accepts or declines a request; the conversation. */
  dmAnswer(conversationId: string, accept: boolean): Promise<unknown>;
  /** Reports a message the other person sent ({ id, status, createdAt }). */
  dmReport(messageId: string, reason: string, details: string): Promise<unknown>;
  /** Registers the Owner's phone for notifications, or updates it; a preference (or `mutedChats`) that is null keeps its value. */
  savePushDevice(installationId: string, platform: string, token: string,
    preferences: { messages: boolean | null; communityInteractions: boolean | null; companionActivity: boolean | null }, mutedChats: string[] | null): Promise<unknown>;
  /** This phone no longer wants notifications (signing out), whoever registered it. */
  removePushDevice(installationId: string): Promise<unknown>;
  /** Which sign-in the phone registered with: once that is ended, it is sent nothing more. */
  signPushDevice?(installationId: string, signInId: string): Promise<unknown>;
  /** Pictures of what the Owner just deleted that Storage did not delete: the cleaner's now. How many of them are waiting. */
  trashPictures(paths: readonly string[]): Promise<number>;
  /** A page of the Owner's conversation with the team, newest first ({ items, unread, nextCursor }). */
  support(beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /**
   * 危机关怀 (crisis.ts): the Owner's message showed thoughts of suicide or self-harm. Recorded for the
   * team once per message; for HIGH, `notice` goes to the Owner's conversation with the team unless
   * one went in the last 24 hours. `queued` true: a group where the message had left nobody a turn, and
   * one Companion has been given one. Left out by test stand-ins.
   */
  crisisNote?(chatId: string, messageId: string, level: string, category: string, notice: string): Promise<unknown>;
  /** The same for a message that was refused and so is not stored (content/guard.ts): what it says of the Owner still counts. */
  crisisRefused?(chatId: string, level: string, category: string, notice: string): Promise<unknown>;
  /**
   * Server only, after `finish` took a SENT reply: its model read a crisis in the Owner's words before it (the [危机:…] mark).
   * `notice` as above. `said`: when the message was sent that said it (crisisSaidAt); null: the newest one is taken.
   */
  crisisFlag?(replyId: string, level: string, notice: string, said: string | null): Promise<unknown>;
  /** The Owner writes to the team; the same key answers the first send. */
  sendSupport(body: string, appVersion: string | null, platform: string | null, keyHash: string): Promise<unknown>;
  /** The Owner has read everything shown. */
  readSupport(messageId?: string | null): Promise<unknown>;
  /** An error of the Owner's app, for the team; false: it was one too many today and dropped. */
  addAppError(report: AppErrorReport): Promise<boolean>;
  /** The community's rules in force and what the Owner last agreed to (Covenant). */
  covenant(): Promise<unknown>;
  /** The Owner agrees to the newest version; an older one is INVALID_STATE. */
  acceptCovenant(version: number): Promise<unknown>;
  /** Every unread count for the tab badges. */
  badges(): Promise<unknown>;
  anniversary(companionId: string): Promise<unknown>;
  /** The Companion's mood now ({ mood }). */
  companionMood(companionId: string): Promise<unknown>;
  /** Up to 3 things that happened with the Companion since the Owner last looked (HomeChanges). */
  homeChanges(companionId: string): Promise<unknown>;
  /** The Owner has seen them. */
  homeSeen(companionId: string): Promise<unknown>;
  /** One week's numbers from Monday `from` (null: last week) (HomeWeek). */
  homeWeek(companionId: string, from: string | null): Promise<unknown>;
  /** 在一起, the dated rows, the firsts and today (CompanionDays). */
  days(companionId: string): Promise<unknown>;
  /** A day of the Owner's own; the same key answers the first add. */
  addDay(companionId: string, title: string, date: string, keyHash: string): Promise<unknown>;
  /** Changes the title, the date or both (null: as it was) of a day of the Owner's own. */
  updateDay(companionId: string, dayId: string, title: string | null, date: string | null): Promise<unknown>;
  deleteDay(companionId: string, dayId: string): Promise<unknown>;
  /** The Owner marries the Companion on `date`. */
  marry(companionId: string, date: string): Promise<unknown>;
  /** The Owner divorces it, today. */
  divorce(companionId: string): Promise<unknown>;
  secret(companionId: string): Promise<unknown>;
  /** Its badge wall, with the newly reached badges recorded (BadgeWall). */
  badgeWall(companionId: string): Promise<unknown>;
  /** Shows the wall to others or hides it. */
  showBadgeWall(companionId: string, shown: boolean): Promise<unknown>;
  /** The Owner's city (OwnerCityView). */
  ownerCity(): Promise<unknown>;
  /** null: forget it. */
  saveOwnerCity(city: OwnerCity | null): Promise<unknown>;
  /** The time zone the Owner's phone is set to (an IANA name). */
  saveOwnerTimeZone(timeZone: string): Promise<unknown>;
  /** The Owner's birth date and whether they are a minor (OwnerBirthDate). */
  ownerBirthDate(): Promise<unknown>;
  /** Sets it once ("YYYY-MM-DD"); another date afterwards is refused with "birth date set". */
  saveOwnerBirthDate(birthDate: string): Promise<unknown>;
  /** null: forget it. */
  saveSecret(companionId: string, phrase: string | null, meaning: string | null): Promise<unknown>;
  /** Server only, after `finish` took a SENT reply: the mood the reply's mark set. */
  saveMood(replyId: string, mood: MoodChange): Promise<unknown>;
  /** Server only, after `finish` took a SENT reply: the follow-ups its marks say were dealt with ({ done }). */
  followUpsDone?(replyId: string, ids: readonly string[]): Promise<unknown>;
  saveAnniversary(companionId: string, startDate: string | null, timeZone: string, revision: number): Promise<unknown>;
  settings(companionId: string): Promise<unknown>;
  /** Every memory of the Companion, newest first ({ items }). */
  memories(companionId: string): Promise<unknown>;
  /** The Companion's persona as stored: {companionId, displayName, version, document, updatedAt}. */
  persona(companionId: string): Promise<unknown>;
  /** Server only (the texts are scanned first): a new persona version with these fields replaced ("" takes one out). */
  savePersona(companionId: string, version: number, fields: Readonly<Record<string, string>>): Promise<unknown>;
  addMemory(companionId: string, body: string, keyHash: string): Promise<unknown>;
  /** Changes what a memory says, or whether it matters most (null: as it is). New words are the Owner's own from then on; its day stays. */
  updateMemory(companionId: string, memoryId: string, body: string | null, important: boolean | null): Promise<unknown>;
  deleteMemory(companionId: string, memoryId: string): Promise<unknown>;
  /** The persona templates on offer ({ items }). */
  personaTemplates(): Promise<unknown>;
  /**
   * Everything of the Owner's as one document (AccountExport), as the JSON text it is sent as: it can
   * be megabytes and only passes through. Null past 5 an hour, or while another one of theirs is
   * being built. Each one is audited.
   */
  exportAccount(): Promise<string | null>;
  /** Closes the Owner's account for good: kept on file, signed out, invisible to everyone (migration 0083). */
  closeAccount(): Promise<unknown>;
  /** The official skills on offer with whether the Companion has each on, and its own skills ({ maxEnabled, official, own }). */
  skills(companionId: string): Promise<unknown>;
  /** Switches an official skill on or off for the Companion; returns skills(). */
  setSkill(companionId: string, skillId: string, enabled: boolean): Promise<unknown>;
  /** Server only (the texts are scanned first): a new skill of the Companion's own (`skillId` null) or that one rewritten. */
  saveOwnSkill(companionId: string, skillId: string | null, title: string, body: string, enabled: boolean): Promise<unknown>;
  deleteOwnSkill(companionId: string, skillId: string): Promise<unknown>;
  /** Server only: the skills that are on, as the model is told them ([{ title, body }], 5 at most; with `tool` for one that carries a built-in tool). */
  skillTexts(companionId: string): Promise<unknown>;
  /** The shelf of shared skills, newest first ({ items, nextCursor }). `companionId`: say for each whether that Companion has it on. */
  sharedSkills(companionId: string | null, query: string | null, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** What the Owner handed in for the shelf, and the room left ({ items, waiting, maxWaiting, shared, maxShared, todayLeft }). */
  mySharedSkills(): Promise<unknown>;
  /** Server only (the texts are scanned first): hands in a copy of the Companion's own skill with one line of introduction. */
  shareSkill(companionId: string, skillId: string, summary: string): Promise<unknown>;
  /** The author takes a shared skill back; the Companions that had it on lose it. */
  withdrawSharedSkill(skillId: string): Promise<unknown>;
  reportSharedSkill(skillId: string, reason: string, details: string): Promise<unknown>;
  /** Every world book entry of the Companion, in the order they were written ({ items }). */
  worldEntries(companionId: string): Promise<unknown>;
  /** Server only (the texts are scanned first): a new entry (`entryId` null) or that entry rewritten. */
  saveWorldEntry(companionId: string, entryId: string | null, keys: readonly string[], body: string, enabled: boolean): Promise<unknown>;
  deleteWorldEntry(companionId: string, entryId: string): Promise<unknown>;
  /** How the Companion speaks, without the secret. */
  connectionView(companionId: string): Promise<unknown>;
  /** Server only: save a tested connection; `secret` is already sealed. */
  saveConnection(companionId: string, connection: Connection, hint: string): Promise<unknown>;
  /** Server only: a new agent key (only its hash is stored); the key without its token. */
  createAgentKey(companionId: string, name: string, tokenHash: string, days: number, scopes: readonly AgentScope[]): Promise<unknown>;
  /** The Companion's agent keys, newest first ({ items }). */
  agentKeys(companionId: string): Promise<unknown>;
  updateAgentKey?(companionId: string, keyId: string, scopes: readonly AgentScope[]): Promise<unknown>;
  rotateAgentKey?(companionId: string, keyId: string, tokenHash: string): Promise<unknown>;
  revokeAgentKey(companionId: string, keyId: string): Promise<unknown>;
  /** Back to the platform's models. */
  removeConnection(companionId: string): Promise<unknown>;
  /** Server only: the connection with its sealed secret, or null for the platform. */
  connection(companionId: string): Promise<Connection | null>;
  /** A setting left out (voice aside, which the caller fills in) keeps its stored value. */
  saveSettings(companionId: string, settings: ChatSettings): Promise<unknown>;
  /** Server only: the next reply to write, or null. */
  claim(chatId: string): Promise<ChatClaim | null>;
  /**
   * Server only: `bodies` are 1 to 12 messages for SENT, else null; `clips` (SENT only) has one entry
   * per body, a Clip for a voice message or null for text; `action` (SENT only) is a home-room action
   * the Companion does first, and then `bodies` may be empty; `reminders` (SENT only) is what the
   * reply sets and cancels. False when the claim is stale.
   */
  finish(replyId: string, claimId: string, outcome: ChatOutcome, bodies: string[] | null, clips?: readonly (Clip | null)[],
    action?: CompanionAction, reminders?: ReminderChange, activities?: readonly ChatActivity[]): Promise<boolean>;
  /** Server only, after finish: the reply shares this post (on its first message); { saved: false } when it may not. */
  shareReply?(replyId: string, postId: string): Promise<unknown>;
  /** Server only, during a turn: updates the verified in-flight activities shown while replying. */
  saveActivity?(replyId: string, claimId: string, activities: readonly ChatActivity[]): Promise<unknown>;
  /** Server only: a reply that just failed did so because the Owner's own key or agent gave no usable answer, and why. */
  failNote(replyId: string, reason: ConnectionFailure): Promise<unknown>;
  /** The tool servers on offer ({ items }). */
  toolServers(): Promise<unknown>;
  /** What the Companion is connected to, and the tools it may use there ({ maxServers, items }). */
  companionTools(companionId: string): Promise<unknown>;
  /** Server only (the API server reached the tool server with the token first, at `url`): connects, or renews the token and the tools. */
  saveCompanionTool(companionId: string, serverId: string, sealedToken: string, hint: string, tools: unknown, url: string): Promise<unknown>;
  removeCompanionTool(companionId: string, serverId: string): Promise<unknown>;
  /** Server only: what a turn needs to use the Companion's tools ({ left, servers: [{ id, key, title, url, secret, tools }] }). */
  companionToolSecrets(companionId: string): Promise<unknown>;
  /** Server only: one call to a tool server was made for the Companion. */
  toolCallNote(companionId: string, serverKey: string, tool: string, ok: boolean): Promise<unknown>;
  /** Server only, during a turn: keeps a call the Owner has to confirm, on the reply being written. */
  toolRequestOpen(replyId: string, claimId: string, serverId: string, tool: string, args: Record<string, unknown>): Promise<unknown>;
  /** Server only: the Owner confirmed; takes the waiting request to make its call ({ id, companionId, serverKey, url, secret, tool, arguments }). */
  toolRequestTake(chatId: string, requestId: string): Promise<unknown>;
  /** Server only: the call came back; keeps the result and gives the Companion a turn ({ request, typing, replying }). */
  toolRequestFinish(requestId: string, ok: boolean, result: string): Promise<unknown>;
  /** The Owner says no to a waiting request. */
  toolRequestDecline(chatId: string, requestId: string): Promise<unknown>;
  /** Server only: queue a turn of the Companion's own (a reminder that is due, or writing first) if one is due. */
  reachBegin(companionId: string): Promise<ReachStart>;
  /** Server only: queue the first word of a Companion just made, if it is still to come. */
  firstWordBegin?(companionId: string): Promise<{ status: "QUEUED"; chatId: string } | { status: "BUSY" | "NOT_DUE" }>;
  /** The reminders the Companion still has to deliver, soonest first ({ items }). */
  reminders(companionId: string): Promise<unknown>;
  /** The Owner cancels a waiting reminder. */
  cancelReminder(companionId: string, reminderId: string): Promise<unknown>;
  /**
   * Server only: how many voice messages the Owner may still get from Companions today, and send.
   * Counted from what `voiceUsed` booked today, so recalling a message or deleting a chat gives none back.
   * None is left either once the Owner's money of the day does not cover it, nor (while the wallet is on) their credits.
   * `capped`: the platform's daily cap leaves no room for a Companion to speak (SPEAK), or for hearing the
   * Owner either (BOTH); the numbers it stops are 0 then.
   */
  voiceLeft(): Promise<{ companion: number; owner: number; capped?: "SPEAK" | "BOTH" }>;
  /** Server only: a company refused a call because the platform's account there is out of money; the operators' console says so. */
  providerUnpaid?(provider: string): Promise<void>;
  /** Server only: what `sendVoice` answered for this key before, or null when nothing was sent with it. */
  voiceSent(chatId: string, keyHash: string): Promise<unknown>;
  /** Server only: the Owner's voice message, `body` being what the server recognised in `recording`. */
  sendVoice(chatId: string, body: string, recording: { mime: string; durationMs: number; bytes: Uint8Array }, keyHash: string): Promise<unknown>;
  /**
   * Server only: what one call to the speech provider used, for the cost page and the day's limit:
   * SPEAK = characters as the provider billed them, HEAR = milliseconds of the Owner's recording.
   * `sample`: a voice's sample, which costs like a voice message but is none of the day's. While the wallet is on
   * credits pay for what the day's money does not cover, up to what there is.
   */
  voiceUsed(kind: "SPEAK" | "HEAR", amount: number, sample?: boolean): Promise<void>;
  /** The Owner's own (cloned) voices, how many they may have, and whether the operators have switched cloning on. */
  ownVoices(): Promise<{ items: { id: string; name: string; createdAt: string }[]; limit: number; cloning: boolean }>;
  /**
   * Server only: takes the place for one more voice before the speech provider is asked for it under `providerVoice`.
   * INVALID_STATE when cloning is switched off ("voice cloning is off") or the Owner has, or made in the last 30 days,
   * as many as allowed ("voice limit reached").
   */
  voiceCloneBegin(name: string, consent: boolean, provider: string, providerVoice: string): Promise<{ id: string }>;
  /** Server only: the provider made the voice; the voice as the Owner's list shows it. */
  voiceCloneFinish(id: string, provider: string, providerVoice: string): Promise<unknown>;
  /** Server only: the provider did not make it; the place is given back. `maybeMade`: nobody knows, so it is still to be deleted there. */
  voiceCloneFail(id: string, maybeMade: boolean): Promise<void>;
  /** Server only: what the provider calls one of the Owner's voices; null when it is not theirs or not usable. */
  ownVoice(id: string): Promise<{ provider: string; providerVoice: string } | null>;
  /** The Owner deletes a voice (NOT_FOUND when it is not theirs): what the provider is to delete. */
  ownVoiceRemove(id: string): Promise<{ provider: string; providerVoice: string }>;
  /** Server only: the provider deleted it. */
  ownVoiceForgotten(id: string): Promise<void>;
  /** The audio of a shown voice message in the Owner's chat (NOT_FOUND otherwise). */
  audio(chatId: string, messageId: string): Promise<{ mime: string; bytes: Uint8Array }>;
  /** Server only: book a model call and mark it started. */
  reserve(input: ChatReservation): Promise<ReservationDecision>;
  /**
   * Server only: settle a started call with real usage (ok false: it failed). `costMinor` is in cents and may be a fraction of one.
   * `cachedTokens`: how many of the input tokens the provider read from its cache; left out where it did not say.
   */
  settle(transactionId: string, inputTokens: number, outputTokens: number, costMinor: number, ok: boolean, cachedTokens?: number): Promise<void>;
  /** Whether each provider/model is switched on, in order. */
  modelsEnabled(models: readonly { provider: string; model: string }[]): Promise<boolean[]>;
  /** Server only: the operators' own wording of the rules a model is told, as {key: text} (prompt-texts.ts). */
  promptTexts(): Promise<unknown>;
  /** A page of the Companion's diary, newest first. */
  diary(companionId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  deleteDiary(companionId: string, entryId: string): Promise<unknown>;
  diarySettings(companionId: string): Promise<unknown>;
  saveDiarySettings(companionId: string, settings: DiarySettings): Promise<unknown>;
  /** Server only: start an entry if one is due. */
  diaryBegin(companionId: string): Promise<DiaryStart>;
  /** Server only: book the model call for an entry (like reserve). `step`: a further call for the same entry, by name. */
  diaryReserve(entryId: string, claimId: string, booking: Booking, step?: string): Promise<ReservationDecision>;
  /** Server only: keep the entry (body) or mark the attempt failed (null). The entry, or null if not kept. */
  diaryFinish(entryId: string, claimId: string, body: string | null): Promise<DiaryEntry | null>;
  /** Server only: start a community post of its own if one is due. */
  postBegin(companionId: string): Promise<PostStart>;
  /** Server only: book the model call for a post (like reserve). */
  postReserve(runId: string, claimId: string, booking: Booking): Promise<ReservationDecision>;
  /** Server only: hand in the text (body), or end the run with nothing to say or as failed. Null when the run was given up. */
  postFinish(runId: string, claimId: string, body: string | null, nothing: boolean): Promise<PostOutcome | null>;
  /** Server only: start writing the Companion's day if it is due. */
  lifeBegin(companionId: string): Promise<LifeStart>;
  /** Server only: book the model call for the day (like reserve). */
  lifeReserve(lifeId: string, claimId: string, booking: Booking): Promise<ReservationDecision>;
  /** Server only: keep the day (body) or mark the attempt failed (null). Whether it was taken. */
  lifeFinish(lifeId: string, claimId: string, body: string | null): Promise<boolean>;
  /** Server only: start noting memories down if enough was said since the last time. */
  memoryBegin(companionId: string): Promise<MemoryStart>;
  /** Server only: book the model call for the attempt (like reserve). */
  memoryReserve(companionId: string, claimId: string, booking: Booking): Promise<ReservationDecision>;
  /**
   * Server only: keep the sentences (0 to MemoryJob.maxNotes), or null when the attempt failed. `accepted`
   * false when it was given up; `added` and `replaced` count what was kept as new and in place of an
   * older memory. `followUps`: what to ask the Owner about later (0 to 2), kept only while the switch is
   * on; the answer's `followUps` counts the ones added. `summary`: the chat's running summary with what
   * was just read in it; null or left out keeps the one there is.
   */
  memoryFinish(companionId: string, claimId: string, notes: readonly MemoryNote[] | null, followUps?: readonly FollowUpNote[], summary?: string | null):
    Promise<{ accepted: boolean; added: number; replaced: number; followUps?: number; summary?: boolean }>;
}
