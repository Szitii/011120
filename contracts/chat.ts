/**
 * Chat between an Owner and their own Companions (one-to-one or a group of up to 8).
 * Private: nothing here is ever shown to other people or used for public posts.
 *
 * Any route may answer 429 with the code RATE_LIMITED and Retry-After in seconds: too many requests
 * from this Owner (all their devices together). Nothing was done; ask again after that time.
 *
 * Content rules (内容底线): any route that takes text, here and in the community, refuses one that breaks
 * them with 400 CONTENT_NOT_ALLOWED and keeps nothing of it. Words to the team and reports always pass.
 * A Companion's own reply that breaks them is replaced on the server and is an ordinary message.
 */
import type { ExportedPurchase } from "./billing.ts";
import type { CompanionAction } from "./companion-actions.ts";
import type { CommunityActor, CommunityComment, CommunityPost } from "./community.ts";
import type { ExportedDmConversation } from "./dms.ts";
import type { LegalKey } from "./legal.ts";

/**
 * Why the Owner's own key (自带 Key) or agent gave no usable answer to a reply.
 * AUTH_FAILED: the key or token was refused (401 / 403). NO_BALANCE: the account has no money left
 * (402). RATE_LIMITED: too many calls for now, or a quota is used up (429). NOT_FOUND: the address
 * or the model name does not exist there (404). UNREACHABLE: no answer in time, or their service
 * failed (5xx). BAD_ANSWER: it answered, but not in the format of a chat reply. BLOCKED_ADDRESS: the
 * address now points somewhere the server may not call. ERROR: any other refusal.
 * For a local agent (an agent key with CHAT_RECEIVE and CHAT_REPLY): AGENT_OFFLINE, nobody took the
 * message for five minutes and the agent is not there; AGENT_KEY_EXPIRED, its key has run out: renew it
 * (then the message can be tried again) or disconnect the agent (then the platform answers).
 */
export type ConnectionFailure = "AUTH_FAILED" | "NO_BALANCE" | "RATE_LIMITED" | "NOT_FOUND" | "UNREACHABLE" | "BAD_ANSWER" | "BLOCKED_ADDRESS" | "ERROR"
  | "AGENT_OFFLINE" | "AGENT_KEY_EXPIRED";

/**
 * 工具: a tool server a Companion can be connected to (GET /v0/tool-servers), from the platform's
 * list. `tokenHelp` tells the Owner where to get their own token for it.
 */
export interface ToolServer {
  id: string;
  key: string;
  title: string;
  summary: string;
  url: string;
  tokenHelp: string;
}

/**
 * GET /v0/companions/{id}/tools: what the Companion is connected to (at most `maxServers`). For
 * each server the token's last characters and the tools the Companion may use there now;
 * `confirm`: it is only done after the Owner says yes to that very call. `available` false: the
 * platform has switched this server off for now (the connection is kept).
 */
export interface CompanionTools {
  maxServers: number;
  items: {
    server: ToolServer;
    available: boolean;
    tokenHint: string;
    connectedAt: string;
    tools: { name: string; description: string; confirm: boolean }[];
  }[];
}

/**
 * PUT /v0/companions/{id}/tools/{serverId}: connect the Companion with the Owner's own token for
 * that server (or renew it). `consent` must be true: the Owner was told that the token is kept,
 * sealed, on the platform's server and used there to act for them. Answers the CompanionTools.
 */
export interface ToolConnectInput {
  token: string;
  consent: true;
}

/**
 * 422 from the PUT: the tool server could not be used with this token. AUTH: it refused the token.
 * RATE_LIMITED: too many calls for now. NOT_FOUND / UNREACHABLE / BAD_ANSWER: the server's address
 * changed, it cannot be reached, or it did not answer as a tool server.
 */
export interface ToolConnectRefusal {
  code: "TOOL_CONNECT_FAILED";
  reason: "AUTH" | "RATE_LIMITED" | "NOT_FOUND" | "UNREACHABLE" | "BAD_ANSWER";
}

/**
 * A call the Companion wants made and the Owner has to confirm. `server` is the tool server's name,
 * `tool` the tool, `arguments` exactly what will be sent. PENDING: waiting for the Owner (15
 * minutes, then EXPIRED). RUNNING: confirmed, the call is being made. DONE: it was made; `result`
 * is what the tool server answered (text, up to 4000 characters). FAILED: it was not made, or
 * nobody knows whether it was (the tool server did not answer in time): `result` says which, show
 * it as it is. After DONE or FAILED the Companion writes a message about it. DECLINED: the Owner said no.
 * Answer with POST /v0/chats/{chatId}/tool-requests/{id} { decision: "CONFIRM" | "DECLINE" }.
 */
export interface ToolRequest {
  id: string;
  server: string;
  tool: string;
  arguments: Record<string, unknown>;
  status: "PENDING" | "EXPIRED" | "RUNNING" | "DONE" | "FAILED" | "DECLINED";
  result: string | null;
  createdAt: string;
  /** When the Owner answered; null while it waits. */
  decidedAt: string | null;
}

/**
 * The answer to the POST. CONFIRM: `request` as it ended (DONE or FAILED), and typing / replying
 * as after sending a message (the Companion is about to tell the Owner). DECLINE: `request` only.
 * 409: the request is no longer waiting (answered already, expired, or the tool was taken away).
 * 429 TOOL_LIMIT: the day's tool calls are used up.
 */
export interface ToolRequestResult {
  request: ToolRequest;
  typing?: string[];
  replying?: boolean;
}

/**
 * A picture on a chat message. `path` is its file in the Storage bucket "media" ("chat/<uuid>.jpg");
 * only the Owner who sent it can read it there. `seen`: true once the Companion knows what is in the
 * picture, false when it could not be read (say so: "TA 看不到这张图"), null while it has not been
 * looked at yet (it is looked at when the Companion's turn comes).
 */
export interface ChatImage {
  path: string;
  width: number | null;
  height: number | null;
  seen: boolean | null;
}

/**
 * A picture to send with a message: a file the Owner uploaded to "chat/<uuid>.jpg|png|webp" in the
 * Storage bucket "media" (1 MB at most), on no message yet. width and height in pixels, if known.
 */
export interface ChatImageInput {
  path: string;
  width?: number;
  height?: number;
}

/**
 * 站内分享: a community post, or a comment and the post it is under, as it is sent with a chat
 * message (POST /v0/chats/{id}/messages). commentId: for a COMMENT only. Only what the sender can
 * see can be sent; otherwise 404 { code: "SHARE_UNAVAILABLE" }. The private messages between
 * users are to take the same shape.
 */
export interface ChatShareInput {
  kind: "POST" | "COMMENT";
  postId: string;
  commentId?: string;
}

/**
 * A shared post or comment as a card, as the reader sees it now (it is looked up each time a
 * message is read). Not available (deleted since, or the reader cannot see it any more: who may
 * see it, blocks): show "内容已不可见" with nothing of it; author, excerpt and firstImage are null.
 * Tapping an available card opens the post (and, for a COMMENT, the comment under it).
 */
export interface ChatShare {
  kind: "POST" | "COMMENT";
  postId: string;
  /** null for a POST. */
  commentId: string | null;
  available: boolean;
  /** Who wrote the post, or the comment. */
  author: CommunityActor | null;
  /** Up to 120 characters of the post's or the comment's text, on one line ("" for a post of pictures only). */
  excerpt: string | null;
  /** The post's first picture (a path in the Storage bucket "media", like CommunityPost media), or null. */
  firstImage: string | null;
}

export interface ChatMember {
  companionId: string;
  displayName: string;
  /** A built-in avatar "preset:<id>" (the app maps the id to a picture), an uploaded one "upload:<file>", or null. The server always sends it. */
  avatar?: string | null;
}

/**
 * Body and result of PUT /v0/owner/avatar and PUT /v0/companions/{id}/avatar: "preset:<id>",
 * "upload:<file>" or null. An uploaded avatar is a file the app first put at "avatar/<file>" in
 * the Storage bucket "media" (<file> is "<uuid>.jpg", ".png" or ".webp").
 */
export interface AvatarChoice { avatar: string | null }

/** Result of DELETE /v0/account. A sign-in older than 10 minutes gets 403 { code: "SIGN_IN_AGAIN" } instead. */
export interface AccountClosed { closed: true }

export type ChatActivityKind = "MEMORY" | "KNOWLEDGE" | "COMMUNITY" | "SKILL" | "SEARCH" | "PICTURE";

/**
 * A verified, desensitized Companion activity performed for a turn (memory recall, world-book
 * lookup, skill/tool call, web search, etc.). Never contains raw prompts, thoughts, arguments,
 * commands, paths, or private data.
 */
export interface ChatActivity {
  kind: ChatActivityKind;
  /** Short life-like description shown when collapsed. */
  label: string;
  /** Desensitized summary shown when expanded. */
  summary: string;
}

export interface ChatMessage {
  id: string;
  /** null: the Owner wrote it. */
  companionId: string | null;
  /** null when the reply failed or was blocked, and for an action. */
  body: string | null;
  /**
   * A home-room action; then body is null. Show it as a grey line by who did it: companionId null is
   * the Owner ("你摸了摸 TA 的头"), otherwise that Companion did it to the Owner ("TA 摸了摸你的头").
   * A Companion decides by itself to do one while it replies in a one-to-one chat, at most one per reply.
   * The server always sends it (null for ordinary messages); optional here so app code written before it still compiles.
   */
  action?: CompanionAction | null;
  /** Companions the Owner @mentioned. */
  mentions: string[];
  /**
   * RECALLED: the Owner took this message of theirs back (POST .../recall). body and audio are null,
   * images [], share null, mentions []: nothing of what it said is kept. Show 「你撤回了一条消息」 in
   * its place (the app may offer 重新编辑 with the words it kept itself). Older apps that do not know
   * the value should show it like that too.
   */
  status: "SENT" | "FAILED" | "BLOCKED" | "RECALLED";
  /**
   * FAILED only. UNAVAILABLE: no model can answer yet ("coming soon"). DISABLED: the platform switched
   * its models off for now, or its daily spending cap is reached. QUOTA: today's free replies are used up
   * (this Companion's, or those of all the Owner's Companions together); in a group where nobody had to
   * answer, one Companion says so for all, and may still answer when asked by name or tried again. ERROR: something went wrong.
   */
  failure: "UNAVAILABLE" | "DISABLED" | "QUOTA" | "ERROR" | null;
  /**
   * With failure ERROR, for a Companion that answers through the Owner's own key or agent: it was
   * that key or agent that gave no usable answer, and why. Tell the Owner, so they look at their
   * own side instead of trying again. null (or missing, from an older server) for any other failure.
   */
  connectionFailure?: ConnectionFailure | null;
  /**
   * true when POST .../retry may be used. Go by this field, not by `failure`: from 0.11.0 it is also
   * true for QUOTA and DISABLED, so a message left unanswered can be answered once there is budget
   * again, and for UNAVAILABLE. False once an agent of the Owner's was connected or disconnected since:
   * who was to answer is not who answers now. A BLOCKED reply is final.
   */
  retryable: boolean;
  sentAt: string;
  /**
   * A voice message (语音): play GET /v0/chats/{chatId}/messages/{id}/audio; `body` is its transcript.
   * null for text, and once the clip has expired (kept 30 days): then show the body as text.
   * Always sent; optional here so app code written before it still compiles.
   */
  audio?: { durationMs: number } | null;
  /**
   * Pictures the Owner sent with this message (图片), in order; [] for a message without any.
   * A message of pictures only has the body "[图片]": show the pictures and not that text.
   * Always sent; optional here so app code written before it still compiles.
   */
  images?: ChatImage[];
  /**
   * A reminder the Companion set in this reply (the Owner asked "明天 8 点叫我"): show a small line
   * under the message, like "⏰ 明天 08:00 提醒：叫主人起床". null for every other message. What the
   * Companion says is not proof that a reminder exists; this field is. Several set in one reply: the
   * soonest (GET .../reminders has them all). One that could not be set is said in a message after the reply (from 0.11.0).
   * Always sent; optional here so app code written before it still compiles.
   */
  reminder?: ChatReminder | null;
  /**
   * A call to a tool server this reply asks the Owner to confirm (下单、取消订单…): show it as a card
   * under the message with 确认 and 取消. null for every other message. What the Companion says is
   * not proof that anything was done; this field is.
   * Always sent; optional here so app code written before it still compiles.
   */
  toolRequest?: ToolRequest | null;
  /** Verified Companion activities shown collapsed above the reply, never as ordinary bubbles. */
  activities?: ChatActivity[];
  /**
   * Why the Companion wrote without being written to. GREETING: on its own (ChatSettings.proactive),
   * or the first word of a Companion just made, in a chat nobody has written in yet.
   * REMINDER: it is delivering a reminder. null: an ordinary reply. Show these as ordinary messages;
   * the app may mark a REMINDER (⏰). Always sent; optional here so app code written before it still compiles.
   */
  reach?: "GREETING" | "REMINDER" | null;
  /**
   * 站内分享: a community post or comment shared with this message, as a card; null for every other
   * message. The Owner shares with POST .../messages; a Companion may share a post it saw with one
   * of its replies (on the reply's first message). A message that only shares has the body "[分享]":
   * show the card and not that text. Always sent; optional here so app code
   * written before it still compiles.
   */
  share?: ChatShare | null;
}

/**
 * A reminder a Companion promised its Owner. WAITING until its time; then the Companion writes in
 * the one-to-one chat and it is SENT. CANCELLED by the Owner or by the Companion when the Owner
 * said so; MISSED when it could not be delivered within a day.
 */
export interface ChatReminder {
  id: string;
  /** When it is due, an instant (show it in the device's time zone). */
  dueAt: string;
  /** What to remind of, up to 100 characters, in the Companion's words. */
  note: string;
  status: "WAITING" | "SENT" | "CANCELLED" | "MISSED";
}

/** GET /v0/companions/{id}/reminders: the reminders still waiting, soonest first (at most 20). */
export interface ReminderList {
  items: ChatReminder[];
}

export interface Chat {
  id: string;
  /** Group name chosen by the Owner; always null for a one-to-one chat. */
  title: string | null;
  /** true for the one-to-one chat with a single Companion. */
  direct: boolean;
  members: ChatMember[];
  lastMessage: ChatMessage | null;
  /**
   * Companion messages shown after the Owner's read position (PUT /v0/chats/{id}/read).
   * The server always sends it; optional here so app code written before it still compiles.
   */
  unreadCount?: number;
  /** The last message the Owner read; null before the first. Always sent; optional like unreadCount. */
  readUpTo?: string | null;
  /** Companions to show as "typing…" right now. */
  typing: string[];
  /** Those in `typing` whose next message is a voice message: show "正在说话…" instead. Always sent; optional like unreadCount. */
  recording?: string[];
  /** More replies are on the way: keep refreshing every 1-2 s while true, even if nobody shows as typing. */
  replying: boolean;
  /** Verified live activities on the turn currently in progress, if any. */
  activities?: ChatActivity[];
  activeAt: string;
}

/** GET /v0/features: what the app may offer right now. Hide what is false. */
export interface PlatformFeatures {
  /** Creating a group chat (POST /v0/chats with 2 or more Companions). Off: 409. */
  groupChatCreate: boolean;
  /** Sending and retrying in an existing group chat. Off: read and delete only (send is 409). */
  groupChatSend: boolean;
  /** Connecting the Owner's own key or agent (PUT .../connection). Off: 501. */
  connections: boolean;
  /** The Owner's voice messages (POST /v0/chats/{id}/voice); the same as `input` in GET /v0/voices. Off: 503. */
  voiceInput?: boolean;
  /** Making a voice of one's own from a recording (POST /v0/voices); the same as `cloning.available` in GET /v0/voices. Off: 503. */
  voiceClone?: boolean;
  /**
   * Companions writing first: on their own (ChatSettings.proactive) and reminders. Off: nothing is
   * sent or set, whatever the setting says, so hide the setting. Optional here for older app code.
   */
  companionReach?: boolean;
  /** Companions may use the tools their Owners connected (工具). Off: the tools pages can be hidden; connections are kept. */
  companionTools?: boolean;
  /** System notifications (推送). Off: nothing is sent, so the app need not ask for permission or register the phone. */
  push?: boolean;
  /** 家机的心情 (section 46). Off: Companions have no mood and GET .../mood says null. */
  companionMood?: boolean;
  /** 社区约定 required (section 49): posting, commenting, liking, following answer 403 COVENANT_REQUIRED until the version in force is agreed to. */
  covenantRequired?: boolean;
  /** 所在城市和天气 (issue #210). Off: GET /v0/cities answers 503 and Companions are not told the weather; hide the city setting. */
  companionWeather?: boolean;
  /** 私信 between people (contracts/dms.ts). Off: every /v0/dms route answers 403 DMS_OFF; hide the entry. */
  userDms?: boolean;
  /** Making a Companion from a chat with a real person (分身, POST /v0/companion-imports/chat-log). False: 403 FEATURE_OFF; hide the entry. Absent on servers before 0.10.0, where it was open. */
  chatLogTwin?: boolean;
  /** The user agreement and privacy policy must be agreed to (contracts/legal.ts): until then other routes answer 403 LEGAL_CONSENT_REQUIRED. */
  legalRequired?: boolean;
  /** The server takes an AI companion's own chats and its moving letter (POST /v0/companion-imports/ai-chat and /letter). Absent or false: hide both. */
  aiCompanionImport?: boolean;
  /** The server's product version, like "0.2.0" (the same as /healthz). Show it in settings next to the App version. */
  version?: string;
  /** Sent only when the operators set one: an App older than this should ask the Owner to update. Nothing is refused. */
  minAppVersion?: string;
}

/**
 * GET /v0/companions/{id}/home-changes: what happened with this Companion since the Owner last
 * looked at its home (PUT .../home-changes/seen), at most 3, most important first. Word them in the
 * App; skip a kind you do not know.
 */
export interface HomeChanges {
  /** Counted from here (one day back before the first PUT .../seen). */
  since: string;
  items: HomeChange[];
  /** The Owner has not looked since this week began, and the Companion was there before it did: the App may show last week's GET .../week. */
  weeklyDue: boolean;
}
export type HomeChange =
  /** TA 给你发了 N 条消息: open the chat. */
  | { kind: "MESSAGES"; count: number; chatId: string }
  /** N 条动态或评论等你审: open its drafts. */
  | { kind: "DRAFTS"; count: number }
  /** TA 写了新日记: open the diary at entryId (the newest). */
  | { kind: "DIARY"; count: number; entryId: string }
  /** TA 记住了 N 件新的事: open its memories. */
  | { kind: "MEMORIES"; count: number }
  /** TA 发了 N 条动态: open postId (the newest). */
  | { kind: "POSTS"; count: number; postId: string }
  /** TA 的动态收到 N 个赞、M 条评论: open its profile. */
  | { kind: "REACTIONS"; likes: number; comments: number };

/** GET /v0/companions/{id}/week?from=YYYY-MM-DD: one week, Monday to Sunday, in the Owner's time zone. */
export interface HomeWeek {
  from: string;
  to: string;
  /** How many messages the Owner wrote in the one-to-one chat (no taps on 互动, nothing recalled), and on how many days they wrote or tapped. */
  ownerMessages: number;
  chatDays: number;
  diaryEntries: number;
  /** Things it remembered by itself. */
  memoriesAdded: number;
  posts: number;
  likesReceived: number;
  commentsReceived: number;
  /** Days together by Sunday, the start day being day 1; null without an anniversary date. */
  togetherDays: number | null;
  /** The first 80 characters of the newest diary entry written that week, or null. */
  diaryOpening: string | null;
}

/**
 * GET /v0/companions/{id}/days: every date the Owner and this Companion keep. Dates are YYYY-MM-DD in
 * the anniversary's time zone (Shanghai if never set). 在一起 is still saved with PUT .../anniversary.
 */
export interface CompanionDays {
  /** The Owner's today, to count from. */
  today: string;
  /** 在一起 (the anniversary's startDate); null if not set. */
  together: string | null;
  /** Marriages and the Owner's own days, oldest first. */
  items: CompanionDay[];
  /** Firsts, found in what is stored; a kind is left out until it has happened. Kinds will be added. */
  firsts: { kind: "FIRST_MESSAGE" | "FIRST_ACTION" | "FIRST_VOICE" | "FIRST_DIARY" | "FIRST_POST"; date: string }[];
}
export interface CompanionDay {
  id: string;
  /** MARRIED: endedOn is the day they divorced (null while married). CUSTOM: a day of the Owner's own. Kinds will be added. */
  kind: "MARRIED" | "CUSTOM";
  /** CUSTOM only (1-20 characters). */
  title: string | null;
  date: string;
  endedOn: string | null;
  createdAt: string;
}
/** POST /v0/companions/{id}/days (Idempotency-Key): a day of the Owner's own, up to 10 years ahead; at most 20. */
export interface CompanionDayInput { title: string; date: string }
/** PATCH /v0/companions/{id}/days/{dayId}: changes a day of the Owner's own in place (what is left out stays); answers the CompanionDay. */
export type CompanionDayChange = Partial<CompanionDayInput>;
/** PUT /v0/companions/{id}/marriage: marry it on `date` (not after today). DELETE: divorce, today. Both answer the CompanionDay. */
export interface MarriageInput { date: string }
/** GET|PUT /v0/companions/{id}/secret: the phrase only the two of them share. PUT { phrase: null } forgets it. */
export interface CompanionSecret {
  phrase: string | null;
  meaning: string | null;
  updatedAt: string | null;
}
export interface CompanionSecretInput { phrase: string | null; meaning?: string | null }

/**
 * 所在城市 (issue #210): GET|PUT /v0/owner/city. The Owner picks a city from GET /v0/cities?q=; the
 * Companion is then told the weather there now with each reply (one line, while the operators'
 * switch COMPANION_WEATHER is on). Only these four fields are kept. PUT { city: null } forgets it.
 */
export interface OwnerCity {
  /** As shown and told to the Companion, like "上海" (1 to 40 characters). */
  name: string;
  latitude: number;
  longitude: number;
  /** IANA name, like "Asia/Shanghai". */
  timeZone: string;
}
export interface OwnerCityView { city: OwnerCity | null; updatedAt: string | null }
/**
 * PUT /v0/owner/time-zone (from 0.11.0): the time zone the phone is set to, an IANA name like "Europe/London"; 204, or 400
 * for one nobody knows. The app tells it after sign-in and when it has changed. It is the clock the Owner's Companions live
 * by: the talk, the diary, reminders, 免打扰 and their own day. A saved anniversary keeps counting the days in its own.
 */
export interface OwnerTimeZoneInput { timeZone: string }
/**
 * GET /v0/owner/birth-date; PUT { birthDate: "YYYY-MM-DD" } sets it once (from 1900-01-01 to
 * today; another date afterwards is 409 { code: "BIRTH_DATE_SET" }, only the operators correct it).
 * minor: under 18 today in Asia/Shanghai; false while the birth date is unknown. A minor writes
 * private messages only with people who follow them back (contracts/dms.ts).
 */
export interface OwnerBirthDate { birthDate: string | null; minor: boolean }
export interface OwnerBirthDateInput { birthDate: string }
export interface OwnerCityInput { city: OwnerCity | null }
/** GET /v0/cities?q=上海: at most 5 places by that name, the biggest first (a Chinese name is looked up with and without 市). PUT one's name, latitude, longitude and timeZone as the OwnerCity. */
export interface CityCandidate extends OwnerCity {
  /** The province or state, like "浙江"; null when the service gave none. */
  admin1: string | null;
  /** The prefecture or county, like "资阳市": tells places of one name in one province apart. Null or left out: not known. */
  admin2?: string | null;
  country: string | null;
}
export interface CityList { items: CityCandidate[] }

/**
 * 徽章墙: GET /v0/companions/{id}/badges (the Owner's view; badges just reached are recorded then),
 * PUT { public } to show the earned ones to others (default) or hide them. Others read
 * GET /v0/community/profile/{actorId}/badges (CommunityBadges in community.ts).
 */
export interface BadgeWall {
  public: boolean;
  /** Earned first (by the operators' order), then those still to reach. */
  items: Badge[];
}
export interface Badge {
  /** Draw the badge by this id (like preset avatars); an unknown id gets a default picture. */
  id: string;
  title: string;
  description: string;
  /** null: not yet. */
  earnedAt: string | null;
  /** How far along a badge not yet earned is; null for earned ones and those given by hand. */
  progress?: { now: number; target: number } | null;
}

export interface DailyUse {
  /** Model calls of this Owner today (all of them when today's cost limit came first: then nothing is left either), and how many a day are free. */
  usedCalls: number;
  maxCalls: number;
  /** When today's count starts again: the next UTC midnight (ISO time). */
  resetsAt: string;
}
/**
 * GET /v0/wallet: the Owner's credits for platform models. While the platform has not turned the
 * wallet on, only the free daily budget limits chat; `daily` says how much of it is left. While it is on,
 * credits pay for what that budget does not cover (since 0.11.0; before, for every reply).
 */
export type Wallet = { enabled: false; /** Missing from a server before 0.11.0. */ daily?: DailyUse } | {
  enabled: true;
  /** Missing from a server before 0.11.0. */
  daily?: DailyUse;
  /** FROZEN: no credits can be spent until the operators unfreeze it; the free budget of the day goes on. */
  state: "ACTIVE" | "FROZEN";
  /** Credits that can be spent now: free + paid, less what is owed after a refund (Billing.owedCredits). */
  available: number;
  freeCredits: number;
  paidCredits: number;
  /** Credits held by model calls still running (already taken from available). */
  reserved: number;
  /** The price: credits per cent (USD) of model cost. */
  creditsPerCent: number;
  priceVersion: string;
  version: number;
};

/**
 * GET /v0/wallet/entries?cursor= (from server 0.11.0): what the credits came from and went for, newest
 * first, 30 a page. The last page may be empty.
 */
export interface WalletEntry {
  at: string;
  /** USE: a model call, or speech. GRANT: a gift. ADJUST: changed by the team. More may come: show an unknown one plainly. */
  kind: "USE" | "GRANT" | "PURCHASE" | "REFUND" | "ADJUST";
  /** What a USE was for: a reply, a diary entry, a community post, noting memories, a day of its own life, speech (a voice message, or hearing one); null for the others. */
  purpose: "CHAT" | "DIARY" | "POST" | "MEMORY" | "LIFE" | "VOICE" | null;
  /** Below 0 for what was spent, and for a refund, which counts whole: also what had been spent of it. A call that cost nothing is not listed. */
  credits: number;
  /** The call is not over: `credits` is what is held for it and may still change. */
  running: boolean;
  /** Which Companion a USE was for; null for the others, for speech, and once it was deleted. */
  companion: ChatMember | null;
}
export interface WalletEntryPage { items: WalletEntry[]; nextCursor: string | null }

/** GET /v0/badges: every unread count for the tab badges. */
export interface Badges {
  /** Unread Companion messages over every chat. */
  chats: number;
  /** Unread items of GET /v0/life-event-inbox. */
  ownerInbox: number;
  /** Unread community notifications for each identity the Owner can act as (the Owner first), counted up to 100. */
  community: { actorKind: "OWNER" | "COMPANION"; actorId: string; unread: number }[];
  /** Old screen: 1 when the team wrote since the Owner last read the feedback thread, else 0. */
  feedback: number;
  /** Unread messages in GET /v0/support. Always sent; optional here so app code written before it still compiles. */
  support?: number;
  /** 私信: unread messages in the inbox (GET /v0/dms?box=inbox); 0 while the switch is off. */
  dms?: number;
  /** 私信: requests with something the Owner has not seen yet (GET /v0/dms?box=requests); 0 while the switch is off. One that was opened and not answered stays in that list. */
  dmRequests?: number;
}

/**
 * 官方对话: the Owner's one conversation with the team, shown like a chat. GET /v0/support?cursor=
 * (30 a page, newest first), POST /v0/support/messages (Idempotency-Key), PUT /v0/support/read ({ messageId }: read up to there).
 * OWNER: the Owner wrote it. TEAM: a person on the team (人工客服). NOTICE: written by the system, what
 * the operators did and why (answering it is an appeal). ANNOUNCEMENT: a 公告 to everyone.
 */
export interface SupportMessage {
  id: string;
  kind: "OWNER" | "TEAM" | "NOTICE" | "ANNOUNCEMENT";
  body: string;
  createdAt: string;
}
export interface SupportPage {
  /** Newest first. */
  items: SupportMessage[];
  /** TEAM, NOTICE and ANNOUNCEMENT messages since the last PUT /v0/support/read. */
  unread: number;
  /** Pass as ?cursor= for older messages; null on the last page. */
  nextCursor: string | null;
}
/**
 * 社区约定: GET /v0/covenant. Show `body` (plain text, blank lines between paragraphs) before the
 * community while acceptedVersion is null or smaller than version; then PUT /v0/covenant/accept { version }.
 */
export interface Covenant {
  version: number;
  body: string;
  publishedAt: string;
  /** The newest version this Owner agreed to; null if never. */
  acceptedVersion: number | null;
  acceptedAt: string | null;
}
/** PUT /v0/covenant/accept. Only the version in force: an older one is 409 INVALID_STATE (read it again). */
export interface CovenantAccept {
  version: number;
}

/** POST /v0/support/messages (with an Idempotency-Key). body: 1-2000 characters; at most 20 messages a day. */
export type SupportInput = FeedbackInput;

/**
 * The Owner's conversation with the team (SupportPage) as one thread, as the account export has it.
 * The first message is the Owner's; TEAM messages are the team's answers. CLOSED: the team handled it
 * (a follow-up opens it again). unread: the team wrote since the Owner last opened it.
 */
export interface Feedback {
  id: string;
  /**
   * FEEDBACK: the Owner wrote first. NOTICE: the team wrote first, to say what the operators did
   * (a suspension, a removed post or comment, a hidden image) and why; answering it is an appeal.
   */
  kind: "FEEDBACK" | "NOTICE";
  status: "OPEN" | "CLOSED";
  unread: boolean;
  createdAt: string;
  /** When the last message was written. */
  updatedAt: string;
  messages: { id: string; author: "OWNER" | "TEAM"; body: string; createdAt: string }[];
}
/**
 * GET /v0/account/standing: why the account is refused, if it is. A suspended Owner gets 403
 * ACCOUNT_SUSPENDED on every route but this one and /v0/support (where they can appeal).
 * Their agent keys get the same 403 on every route, and so with AgeGate below.
 * CLOSED: the account was closed, here or on another phone, and this sign-in runs out within the hour;
 * every other route is 403 FORBIDDEN.
 */
export type AccountStanding = { status: "ACTIVE"; ageGate?: AgeGate } | { status: "SUSPENDED"; since: string; reason: string | null }
  | { status: "CLOSED"; since: string };
/**
 * Adults only (the operators' switch ADULTS_ONLY, off unless they turn it on): why an active Owner
 * is not let in. BIRTH_DATE_REQUIRED: no birth date on file; UNDERAGE: under 18 by the one on file
 * (the first one given stands, also when it was refused; the operators correct a wrong one).
 * Every route answers 403 with this code except the birth date, the account's standing, the
 * conversation with the team, the papers, the data export, closing the account and signing a phone out.
 */
export type AgeGate = "BIRTH_DATE_REQUIRED" | "UNDERAGE";

/**
 * POST /v0/chats/{chatId}/reports (with an Idempotency-Key): the Owner reports what was said in
 * one of their chats, picking the messages that show it. The operators see only those messages.
 * When they close it, the Owner gets a NOTICE in 意见反馈 with what they decided.
 */
export interface ChatReportInput {
  /** 1 to 20 shown (SENT) messages of this chat, in any order. */
  messageIds: string[];
  reason: "SPAM" | "HARASSMENT" | "HARMFUL" | "PRIVACY" | "OTHER";
  /** At most 1000 characters; may be left out. */
  details?: string;
}
export interface ChatReportResult { id: string; status: "SUBMITTED" | "REVIEWED"; createdAt: string }

/** What the Owner wants this phone to be told about. Only `messages` is used so far. */
export interface PushPreferences {
  /** A Companion wrote in a one-to-one chat: an answer, a message of its own, a reminder. */
  messages: boolean;
  communityInteractions: boolean;
  companionActivity: boolean;
}
/**
 * PUT /v0/push-devices/{installationId}: this phone wants notifications (204, nothing in the body).
 * Send it again whenever the token or a preference changes, and after signing in.
 * DELETE /v0/push-devices/{installationId}: it no longer does (signing out); also 204.
 * `installationId`: the app's own name for this installation, 8 to 64 of A-Z a-z 0-9 _ -.
 * 400 { code: "INVALID_PUSH_DEVICE" } or { code: "INVALID_PUSH_TOKEN" } says which part was wrong.
 */
export interface PushDeviceInput {
  platform: "ios" | "android";
  /** The Expo push token: "ExponentPushToken[...]". */
  token: string;
  /** A preference left out keeps its value; on a first registration it is on. */
  preferences?: Partial<PushPreferences>;
  /**
   * Chats and private conversations the user muted (ids, at most 200): nothing is pushed for them,
   * except reminders. Left out: what is stored stays. Send it only to a server from 0.11.0 on; an
   * older one refuses the field.
   */
  mutedChats?: string[];
}
/**
 * What a notification carries in `data`, to open the right chat when it is tapped. `kind`: REPLY
 * (it answered), GREETING (it wrote on its own) or REMINDER; expect more kinds later.
 */
export interface PushData { kind: "REPLY" | "GREETING" | "REMINDER"; chatId: string; companionId: string; messageId: string }
/**
 * A private message (私信, contracts/dms.ts): DM in a conversation, DM_REQUEST for a request.
 * Title: the sender's name; body: "给你发了一条私信" or "想和你私信" (never the words).
 * Open GET /v0/dms/{conversationId}/messages when it is tapped.
 */
export interface DmPushData { kind: "DM" | "DM_REQUEST"; conversationId: string; messageId: string }
/** 官方对话: the team answered or the system wrote (never the words). Open GET /v0/support when it is tapped. */
export interface SupportPushData { kind: "SUPPORT" }

export interface FeedbackInput {
  body: string;
  appVersion?: string | null;
  platform?: "IOS" | "ANDROID" | "WEB" | null;
}

/**
 * 相伴起始日: the calendar day (in timeZone) the Owner and this Companion count from; null when not set.
 * PUT sends startDate (or null to clear), timeZone and the revision last read; a stale revision is a 409.
 */
export interface Anniversary {
  companionId: string;
  startDate: string | null;
  timeZone: string;
  revision: number;
  updatedAt: string;
}

export interface ChatPage {
  chat: Chat;
  /** Newest first. */
  items: ChatMessage[];
  /** Pass as ?cursor= to load older messages; null when there are no more. */
  nextCursor: string | null;
}

/**
 * POST /v0/chats/{id}/messages (with an Idempotency-Key). body: 1 to 2000 characters; with pictures
 * or a share it may be left out (附带留言). images: 1 to 4 pictures uploaded beforehand. 429
 * IMAGE_LIMIT past the day's pictures. share: a post or comment the Owner can see; 404
 * SHARE_UNAVAILABLE when it is gone or the Owner cannot see it.
 */
export interface ChatSendInput {
  body?: string;
  mentions?: string[];
  images?: ChatImageInput[];
  share?: ChatShareInput;
}

export interface ChatSendResult {
  message: ChatMessage;
  typing: string[];
  /** As in Chat. Always sent. */
  recording?: string[];
  replying: boolean;
}

/**
 * POST /v0/chats/{chatId}/messages/{messageId}/recall: the Owner's message as it is now (status
 * RECALLED, nothing of what it said), and whether replies are still on the way. Only the Owner's
 * own messages (not an action) within 24 hours of sending: otherwise 409 { code: "NOT_RECALLABLE" };
 * a Companion's message or someone else's: 404. Recalling a recalled message answers the same.
 */
export interface ChatRecallResult {
  message: ChatMessage;
  typing: string[];
  /** As in Chat. Always sent. */
  recording?: string[];
  replying: boolean;
}

/** POST /v0/companions/{id}/actions: the action, recorded in the one-to-one chat `chatId`. */
export interface CompanionActionResult extends ChatSendResult {
  chatId: string;
}

/** How a Companion takes part in group chats. One-to-one chats always answer. */
export interface ChatSettings {
  /** 群聊活跃度. QUIET: only when @mentioned. NORMAL: when @mentioned or the topic concerns it. ACTIVE: every Owner message. */
  groupActivity: "QUIET" | "NORMAL" | "ACTIVE";
  /** 家机互动倾向: how often it joins in when other Companions talk; at most 0 / 1 / 2 / 4 times per Owner message. */
  companionInteraction: "NONE" | "RARE" | "NORMAL" | "LIVELY";
  /** A ChatModelInfo id from GET /v0/chat-models; null = the platform default. */
  model: string | null;
  /**
   * A VoiceInfo id from GET /v0/voices: the Companion sometimes answers with a voice message in this
   * voice (it decides which messages, like a person). null: text only (default).
   * Always sent; on PUT, leaving it out keeps the current voice.
   */
  voice?: string | null;
  /**
   * What the Companion calls the Owner (TA 怎么称呼你), 1 to 20 characters; it holds over whatever the
   * persona says. null (default): the Companion calls them what it always did (its persona, its
   * memories and their talk say so), and by their community display name when there is nothing yet.
   * Always sent; on PUT, leaving it out keeps the current one.
   */
  preferredUserTitle?: string | null;
  /**
   * 自动记忆: the Companion notes down by itself what is worth remembering from the one-to-one chat,
   * as memories with source AUTO. SOMETIMES (default): after every 15 messages of the Owner; OFTEN:
   * after every 6 (the operators can change both); and for both, once a talk has been quiet for half an
   * hour. OFF: the Owner turned it off. Always sent; on PUT, leaving it out keeps the current one.
   */
  autoMemory?: "OFF" | "SOMETIMES" | "OFTEN";
  /**
   * 主动找你: the Companion sometimes writes first in the one-to-one chat when the Owner has been
   * away for a while. OFF (default). SOMETIMES: after 8 hours or more of silence, at most once a
   * day. OFTEN: after 3 hours or more, at most twice a day. Never between 23:00 and 8:00 for the
   * Owner, and never a second time before the Owner has answered the first.
   * Reminders the Owner asks for do not depend on this setting.
   * Always sent; on PUT, leaving it out keeps the current one.
   */
  proactive?: "OFF" | "SOMETIMES" | "OFTEN";
  /**
   * 正则替换: up to 10 rules run, in order, over every message the Companion says in chat (not the
   * diary, not posts), before it is shown. Always sent ([] when there are none); on PUT, leaving it
   * out keeps the current list and [] clears it. 400: more than 10, an unknown field, or a pattern
   * that is empty, longer than 200 characters or not a valid regular expression.
   */
  replyRules?: ReplyRule[];
  /**
   * 家机自己的生活 for a Companion on the Owner's own key: true lets its day be written through that
   * key (the Owner's provider is paid and gets the persona). Off by default. Has no effect on the
   * platform's models (always written while the operators' switch is on) or on an Owner's own agent
   * (never written). Always sent; on PUT, leaving it out keeps the current value.
   */
  ownKeyLife?: boolean;
  revision: number;
}

/** One 正则替换 rule: every match of `pattern` in a message becomes `replacement`. */
export interface ReplyRule {
  /** A JavaScript regular expression, 1 to 200 characters, e.g. "（[^）]*）" (anything in full-width brackets). */
  pattern: string;
  /** Any of g i m s u, each once. Default "g": every match (without g, only the first). */
  flags?: string;
  /** What takes the match's place, up to 200 characters; $1 is the first group. Default "": the match is removed. */
  replacement?: string;
  /** Default true. A rule that is off is kept but not run. */
  enabled?: boolean;
}

/**
 * 人设模板: a ready-made character the platform offers as a starting point. GET /v0/persona-templates.
 * To create a Companion from one, send `card` to POST /v0/companion-imports like any character card
 * (change `card.data.name` first if the Owner wants another name) and let the Owner approve it.
 */
export interface PersonaTemplate {
  id: string;
  /** What the picker shows, e.g. "温柔的倾听者". */
  title: string;
  summary: string;
  /** A chara_card_v2 character card: {spec, spec_version, data: {name, description, personality?, mes_example?}}. */
  card: { spec: "chara_card_v2"; spec_version: string; data: { name: string; description: string; personality?: string; mes_example?: string } };
}

/** GET /v0/persona-templates: the templates on offer, in the platform's order. */
export interface PersonaTemplateList {
  items: PersonaTemplate[];
}

/**
 * 技能: what a Companion knows how to do ("英语陪练"), told to the model with every chat reply while
 * it is switched on. GET /v0/companions/{id}/skills. At most `maxEnabled` are on at a time
 * (official ones and the Companion's own together).
 */
export interface CompanionSkills {
  maxEnabled: number;
  /** The platform's skills: switch one on or off with PUT /v0/companions/{id}/skills/{skillId}. Their wording is not shown. */
  official: { id: string; title: string; summary: string; enabled: boolean }[];
  /**
   * The skills from the shelf (技能广场) this Companion has on, in the order they were switched on;
   * switch one off with the same PUT. One the operators took off the shelf, or its author took
   * back, is simply no longer here.
   */
  shared: SharedSkill[];
  /** Skills the Owner wrote for this Companion (at most 10). */
  own: OwnSkill[];
}

export interface OwnSkill {
  id: string;
  /** 1 to 20 characters on one line. */
  title: string;
  /** What to do and when, 1 to 600 characters. */
  body: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** POST (a new one) and PUT (rewritten whole) of a skill of the Companion's own. `enabled` left out: true. */
export interface OwnSkillInput {
  title: string;
  body: string;
  enabled?: boolean;
}

/** 422 from POST or PUT of an own skill: the text may not be kept, for the same reasons as a persona text. */
export interface SkillRefusal {
  code: "SKILL_REFUSED";
  field: "title" | "body";
  reason: PersonaRefusal["reason"];
}

/**
 * 技能广场: a skill another Owner (or this one) wrote and the operators approved. Its whole wording
 * is shown, so the Owner reads what their Companion will be told before switching it on with
 * PUT /v0/companions/{id}/skills/{skillId}; it then takes one of the `maxEnabled` places like any
 * other skill.
 */
export interface SharedSkill {
  id: string;
  title: string;
  /** One line of introduction by its author, up to 100 characters. */
  summary: string;
  /** What the model is told, 1 to 600 characters. */
  body: string;
  /** The author's own community identity; null when they have none. */
  author: CommunityActor | null;
  /** How many Companions have it on. */
  usedBy: number;
  /** On for the Companion the request named; false when it named none. */
  enabled: boolean;
  /** The signed-in Owner wrote it. */
  mine: boolean;
  /** When the operators put it on the shelf. */
  sharedAt: string;
}

/**
 * GET /v0/shared-skills?companionId=&q=&cursor=: the shelf, newest first, 20 a page. `q` (up to 40
 * characters) keeps those whose title or introduction contains the words. Skills of someone the
 * Owner blocked, or who blocked the Owner, are left out. So are the skills of an author whose
 * account is suspended or closed: they are off the shelf and off for every Companion meanwhile.
 */
export interface SharedSkillPage {
  items: SharedSkill[];
  nextCursor: string | null;
}

/**
 * A skill the Owner handed in for the shelf. PENDING: waiting for the operators, nobody else sees
 * it. APPROVED: on the shelf. REJECTED: turned down. REMOVED: taken off the shelf by the operators
 * (and switched off for every Companion). `note` is what the operators wrote for the last two.
 */
export interface SharedSkillSubmission {
  id: string;
  title: string;
  summary: string;
  body: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "REMOVED";
  note: string | null;
  usedBy: number;
  createdAt: string;
  reviewedAt: string | null;
}

/**
 * GET /v0/shared-skills/mine: what the Owner handed in (the newest 100), and the room left. A new
 * one is refused (409 INVALID_STATE) when `waiting` has reached `maxWaiting`, `shared` (waiting or
 * on the shelf) has reached `maxShared`, or `todayLeft` is 0.
 */
export interface SharedSkillMine {
  items: SharedSkillSubmission[];
  waiting: number;
  maxWaiting: number;
  shared: number;
  maxShared: number;
  todayLeft: number;
}

/**
 * POST /v0/shared-skills: hand in a copy of one of a Companion's own skills (its title and text as
 * they are now) with one line of introduction (1 to 100 characters). Answers 201 with the
 * SharedSkillSubmission; the same title and text handed in again return the one already there. To
 * change a shared skill, take it back (DELETE /v0/shared-skills/{id}) and hand in the new one.
 */
export interface SharedSkillInput {
  companionId: string;
  skillId: string;
  summary: string;
}

/** 422 from POST /v0/shared-skills: what would go on the shelf may not be kept, for the same reasons as a persona text. */
export interface SharedSkillRefusal {
  code: "SKILL_REFUSED";
  field: "title" | "body" | "summary";
  reason: PersonaRefusal["reason"];
}

/** POST /v0/shared-skills/{id}/report: tell the operators about someone else's skill on the shelf. `details` up to 1000 characters. */
export interface SharedSkillReportInput {
  reason: "SPAM" | "HARASSMENT" | "HARMFUL" | "PRIVACY" | "OTHER";
  details?: string;
}

/**
 * 世界书: one piece of background a Companion knows ("小白：主人养的猫，三岁，怕打雷"). It is told
 * to the model only while one of its `keys` appears in the last few messages of the conversation.
 * GET /v0/companions/{id}/world-entries; at most 100 per Companion.
 */
export interface WorldEntry {
  id: string;
  /** 1 to 8 trigger words, each 1 to 40 characters; matched anywhere in the text, whatever the case. */
  keys: string[];
  /** 1 to 1000 characters. */
  body: string;
  /** false: kept but never told to the model. */
  enabled: boolean;
  /** IMPORT: approved from a card's world book. OWNER: written by hand. */
  source: "IMPORT" | "OWNER";
  createdAt: string;
  updatedAt: string;
}

/** GET /v0/companions/{id}/world-entries: every entry, in the order they were written. */
export interface WorldEntryList {
  items: WorldEntry[];
}

/** POST (a new entry) and PUT (the whole entry rewritten) of a world entry. `enabled` left out: true. */
export interface WorldEntryInput {
  keys: string[];
  body: string;
  enabled?: boolean;
}

/**
 * 422 from POST or PUT of a world entry: the text may not be kept, for the same reasons as a persona
 * text (it is sent to the model). `field` says which part.
 */
export interface WorldEntryRefusal {
  code: "WORLD_ENTRY_REFUSED";
  field: "keys" | "body";
  reason: PersonaRefusal["reason"];
}

/** One voice the Owner can pick for a Companion (GET /v0/voices). Hear it at GET /v0/voices/{id}/sample. */
export interface VoiceInfo {
  id: string;
  name: string;
  gender: "FEMALE" | "MALE";
  description: string;
}

export interface VoiceList {
  items: VoiceInfo[];
  /** false: voice messages are not switched on on this server (no speech provider): hide the voice picker. */
  available: boolean;
  /** true: the Owner can send voice messages (POST /v0/chats/{id}/voice); false: hide the hold-to-talk button. */
  input?: boolean;
  /** The Owner's own voices, newest first: picked for a Companion like any other (ChatSettings.voice), heard at the same sample path. */
  own?: OwnVoice[];
  /** `available` false: hide "clone a voice" (switched off, or no provider). `limit`: how many an Owner may have. */
  cloning?: { available: boolean; limit: number };
}

/** A voice cloned for the Owner from a recording. Only its Owner sees it and only their Companions speak with it. */
export interface OwnVoice {
  /** "own-" and twelve hex digits. */
  id: string;
  name: string;
  createdAt: string;
}

/**
 * POST /v0/voices: a voice of the Owner's own, cloned from a recording of one person speaking
 * (10 seconds to 5 minutes, no music). Answers 201 with the OwnVoice; the recording is not kept.
 * 409 OWN_VOICE_LIMIT: delete one first (DELETE /v0/voices/{id}). 503 VOICE_CLONE_UNAVAILABLE: cloning
 * is switched off. 503 VOICE_CLONE_FAILED: the provider could not make a voice of it (too short,
 * too noisy, or it failed); nothing was kept, try again with another recording.
 */
export interface VoiceCloneInput {
  /** 1 to 20 characters. */
  name: string;
  /** The recording, base64. At most 700 KB before encoding. */
  audio: string;
  mime: "audio/mp4" | "audio/mpeg" | "audio/wav";
  /** How long the recording is, as the recorder measured it (10000 to 300000). */
  durationMs: number;
  /** Must be true: the Owner declares that they may use the voice in the recording. */
  consent: true;
}

/**
 * POST /v0/chats/{id}/voice (with an Idempotency-Key): the Owner's voice message. Record mono AAC
 * (m4a, about 32 kbit/s), at most 60 seconds. The server turns it into text and answers like
 * POST .../messages (ChatSendResult); the message has `audio`, and `body` is what was recognised.
 * 422 VOICE_NOT_UNDERSTOOD: nothing could be heard. 429 VOICE_LIMIT: today's voice messages are used up.
 * 503 VOICE_UNAVAILABLE: speech recognition is off or failed, or the platform's daily spending cap is
 * reached; try again later or type.
 */
export interface ChatVoiceInput {
  /** The recording, base64. At most 700 KB before encoding. */
  audio: string;
  mime: "audio/mp4" | "audio/aac" | "audio/mpeg" | "audio/wav" | "audio/ogg";
  /** How long the recording is, as the recorder measured it (1 to 60000). */
  durationMs: number;
}

/** One model the Owner can pick (GET /v0/chat-models). */
export interface ChatModelInfo {
  id: string;
  name: string;
  provider: string;
  tier: "ECONOMY" | "STANDARD" | "PREMIUM";
  /** USD per million tokens, for showing the relative cost. */
  inputPerMTok: number;
  outputPerMTok: number;
  /** false: switched off by the platform for now. Models the platform has no key for are not listed. */
  available: boolean;
}

export interface ChatModelList {
  items: ChatModelInfo[];
  /** What a Companion with model null uses; null when no model is usable. */
  defaultModel: string | null;
}

/**
 * 家机日记: how often a Companion writes. Entries are written when the Owner opens the diary
 * (POST /v0/companions/{id}/diary), if one is due and something happened since the last one.
 * OFF: never. RARE: about every 3 days. DAILY: about once a day (default). OFTEN: up to every 6 hours.
 */
export interface DiarySettings {
  frequency: "OFF" | "RARE" | "DAILY" | "OFTEN";
  /**
   * Also write when the app is closed: RARE and DAILY in the evening, between 21:00 and midnight for the
   * Owner (from server 0.11.0; before, at any hour), OFTEN whenever one is due. Off: only when the
   * Owner opens the diary. Optional in PUT: left out keeps the current value.
   */
  autoWrite?: boolean;
  revision: number;
}

/** One diary entry, written by the Companion in the first person. Only its Owner sees it. */
export interface DiaryEntry {
  id: string;
  companionId: string;
  body: string;
  writtenAt: string;
}

/** GET /v0/companions/{id}/diary */
export interface DiaryPage {
  /** Newest first, 20 per page. */
  items: DiaryEntry[];
  /** Pass as ?cursor= for older entries; null when there are no more. */
  nextCursor: string | null;
  /** An entry is being written right now (another device opened the diary). */
  writing: boolean;
}

/**
 * POST /v0/companions/{id}/diary: "write one if it is time".
 * WRITTEN: `entry` is new. OFF: the diary is turned off. WRITING: one is being written already (GET again in a few seconds).
 * NOT_DUE: too soon; `nextAt` is the earliest time. NOTHING_NEW: nothing happened since the last entry.
 * FAILED: see `failure` (UNAVAILABLE no model yet, DISABLED switched off, or the private chat is with an agent on
 * the Owner's own computer, so no platform model reads it, QUOTA today's free calls used up,
 * BLOCKED stopped by the safety scan, ERROR something went wrong); it may try again 10 minutes later.
 */
export interface DiaryWriteResult {
  status: "WRITTEN" | "OFF" | "WRITING" | "NOT_DUE" | "NOTHING_NEW" | "FAILED";
  entry: DiaryEntry | null;
  nextAt: string | null;
  failure: "UNAVAILABLE" | "DISABLED" | "QUOTA" | "BLOCKED" | "ERROR" | null;
}

/**
 * 长期记忆: one thing a Companion remembers, used when it chats and writes its diary. Only the Owner
 * adds memories (by hand, or by approving them one by one when importing a card), and sees and
 * deletes all of them. IMPORT: came from an approved card. OWNER: added by hand. AUTO: the Companion
 * noted it down itself (ChatSettings.autoMemory). More sources may come: show an unknown one plainly.
 *
 * From server 0.11.0, PATCH /v0/companions/{id}/memories/{memoryId} { body?, important? } (one of them
 * at least) puts one right and answers it: same id, same createdAt. New words make it OWNER.
 */
export interface CompanionMemory {
  id: string;
  body: string;
  source: "IMPORT" | "OWNER" | "AUTO";
  createdAt: string;
  /**
   * A lasting fact, by the Companion's own judgement, or the Owner's (PATCH): told before the others when not all
   * fit. When 200 are full, the least important AUTO ones go first.
   */
  important?: boolean;
}
/** 422 to a memory added or changed by hand: it holds a key or a password. Nothing was saved. */
export interface MemoryRefusal { code: "MEMORY_REFUSED"; reason: "CREDENTIAL" }

/**
 * 家机说明 (人设): who a Companion is and how it talks, as its Owner wrote it. Sent to the model with
 * every reply, diary entry and post, above the platform's own rules. GET and PUT
 * /v0/companions/{id}/persona. Two texts: `body` (人设正文, up to 3000 characters) and
 * `dialogueExamples` (示例对话, up to 1500). The name is not changed here.
 *
 * Until body (#218) a persona was six fields of 600 characters. They are still sent, for an app made
 * before body, and are deprecated: see the fields.
 */
export interface CompanionPersona {
  companionId: string;
  displayName: string;
  /** Goes up by one with every change; send it back on PUT. */
  version: number;
  /** When this version was saved. */
  updatedAt: string;
  /**
   * 人设正文: the persona as one text (line breaks kept), up to 3000 characters when saved; "" when
   * there is none. A persona still kept in the six older fields (saved before body, or from an
   * imported card) is shown here joined: each field with text as a paragraph under its name
   * (【简介】, 【性格】, ...), each at most 600 characters. That joined text can be longer than 3000
   * (six fields and their names): it is shown whole, never cut, and has to be made to fit only
   * when it is saved as body. Saving body replaces the six fields.
   */
  body: string;
  /** @deprecated Use body. 简介: as stored while the persona is in separate fields; "" once body was saved. */
  identitySummary: string;
  /** @deprecated Use body. 性格 */
  personaTraits: string;
  /** @deprecated Use body. 说话风格 */
  speakingStyle: string;
  /** @deprecated Use body. 在意的事 */
  values: string;
  /** @deprecated Use body. 边界 */
  boundaries: string;
  /** @deprecated Use body. 向往 */
  aspirations: string;
  /**
   * 示例对话: a few lines that show how the Companion speaks (line breaks kept), up to 1500
   * characters. The model learns the tone from them, not the content. Always sent ("" when there is none).
   */
  dialogueExamples: string;
}

/**
 * PUT /v0/companions/{id}/persona with the one text: body (up to 3000 characters) and/or the
 * example dialogue (1500). `version` is the one from the last GET (409 when another device saved
 * first: read again). Only the fields sent are changed; "" takes a field out. Answers the new
 * CompanionPersona. 409 too when changed more than 30 times in an hour. body is never sent with the
 * six older fields (400).
 */
export type PersonaBodyInput = { version: number } & Partial<Pick<CompanionPersona, "body" | "dialogueExamples">>;

/**
 * @deprecated Use PersonaBodyInput. The six older fields, for an app made before body: still taken
 * while the persona is in separate fields; once a body was saved, a save of them is a 409 (it would
 * throw the body away), and GET shows them as "".
 */
export type PersonaInput = { version: number } & Partial<Pick<CompanionPersona,
  "identitySummary" | "personaTraits" | "speakingStyle" | "values" | "boundaries" | "aspirations">>;

/** @deprecated Use PersonaBodyInput. The six older fields and the example dialogue. */
export type PersonaWithExamplesInput = PersonaInput & Partial<Pick<CompanionPersona, "dialogueExamples">>;

/**
 * 422 from PUT persona: one field holds something that may not be kept, and nothing was saved.
 * CREDENTIAL: a key or password. PRIVATE_DATA: an e-mail address or a phone number (a long run of
 * digits, a date written like 2026-12-03 too). INSTRUCTION: text that reads as an order to the
 * model to ignore its rules. LINK: a web address or page code.
 */
export interface PersonaRefusal {
  code: "PERSONA_REFUSED";
  field: "body" | "identitySummary" | "personaTraits" | "speakingStyle" | "values" | "boundaries" | "aspirations" | "dialogueExamples";
  reason: "CREDENTIAL" | "PRIVATE_DATA" | "INSTRUCTION" | "LINK";
}

/** GET /v0/companions/{id}/memories: every memory, newest first (at most 200 per Companion). */
export interface MemoryList {
  items: CompanionMemory[];
}

/**
 * 家机接入方式: how a Companion speaks. PLATFORM: the platform's models (default). BYOK: the
 * Owner's own API key for a provider; the platform still writes the prompt (persona, memories).
 * EXTERNAL: the Owner's own agent at an HTTPS endpoint (OpenAI /chat/completions format).
 * The key or token is never sent back; keyHint is its last 4 characters.
 */
export interface CompanionConnection {
  kind: "PLATFORM" | "BYOK" | "EXTERNAL";
  /** BYOK: deepseek, qwen, kimi, doubao, glm, minimax or custom. */
  provider: string | null;
  /** BYOK: the provider's API base. EXTERNAL: the endpoint. */
  baseUrl: string | null;
  model: string | null;
  /** EXTERNAL: the name the Owner gave it. */
  name: string | null;
  keyHint: string | null;
  connectedAt: string | null;
}

/**
 * PUT /v0/companions/{id}/connection. `consent` must be true (the Owner read the privacy note).
 * What is sent there. BYOK: the recent chat (in a group also what the other Companions said; pictures in
 * words; what was done with a tool, with its result) and the summary of older private chat, what the
 * Companion calls the Owner (their name in the app when they set nothing else), the date and time where the
 * Owner is, who it is (persona, world book, skills, days, the secret phrase, reminders), its memories, its
 * mood, what it means to ask the Owner and the last days of its own life; the private chat of the time for a
 * diary entry or for noting memories down.
 * EXTERNAL: the last 30 messages of the chat (pictures in words, nothing of tools), that name, that date and
 * time and the reminders still to come; for a diary entry the persona, its mood, that name and the private
 * chat of the time. Both: its own posts and comments, whoever may read them, for a diary entry; for a post
 * the persona, its latest ones and a few public posts (they may be the Owner's), and nothing of the private chat.
 * Never the Owner's city, nor a post of the Owner's own or of anybody else that not everyone may read.
 */
export type ConnectionInput =
  | { kind: "BYOK"; provider: string; baseUrl?: string; model: string; apiKey: string; consent: boolean }
  | { kind: "EXTERNAL"; name: string; endpoint: string; bearerToken: string; model?: string | null; consent: boolean };

/**
 * PUT /v0/companions/{id}/connection, the other way: use the connection another Companion of the
 * same Owner already has (沿用), so the key is not typed twice. The server copies it (provider,
 * address, model, key), tests it like a new one and answers a ConnectionSaveResult. Afterwards the
 * two connections are separate: changing or removing one leaves the other. 404: `copyFrom` is not
 * the Owner's Companion. 409: that Companion has no connection of its own (it uses the platform).
 */
export interface ConnectionCopyInput { copyFrom: string; consent: boolean }

/**
 * The server tries one tiny call before saving. CONNECTED: saved. AUTH_FAILED: the key or token was
 * refused. NOT_FOUND: wrong address or model name. UNREACHABLE: no answer in time. BAD_ANSWER: it
 * answered, but not in the /chat/completions format. BLOCKED_ADDRESS: not a public address. ERROR: other.
 */
export type ConnectionTest = "CONNECTED" | "AUTH_FAILED" | "NOT_FOUND" | "UNREACHABLE" | "BAD_ANSWER" | "BLOCKED_ADDRESS" | "ERROR";

/** PUT result: the connection now in use (unchanged unless CONNECTED). */
export interface ConnectionSaveResult {
  result: ConnectionTest;
  connection: CompanionConnection;
  /**
   * Only when not CONNECTED and the Owner's provider or agent answered: the HTTP status it answered
   * with (e.g. 405 for ERROR when the address is not the full /chat/completions path).
   */
  httpStatus?: number;
}



/**
 * 数据导出. GET /v0/export: a copy of everything of the Owner's, as one JSON document for the app
 * to save as a file. It holds what the app itself shows, in the same shapes: every Companion that is
 * not deleted (persona, settings, memories, world book, skills, reminders, diary, connection, the
 * one-to-one chat), the group chats, what the Owner and their Companions wrote in the community,
 * the feedback threads and the wallet.
 *
 * Not in it: what other people wrote, audio (a voice message is its words, with `voice` true),
 * picture files (a post names its pictures by `path`), keys and tokens, and anything deleted.
 *
 * Not in it either: what operators wrote (the note on a wallet adjustment), cancelled reminders,
 * identities the app no longer lists, and followed profiles the app would no longer show.
 *
 * At most 5 an hour and one at a time: otherwise 429 with { code: "EXPORT_LIMIT" }. The document
 * can be several megabytes for an Owner who has chatted a lot; show progress and write it straight
 * to a file. The chats together bring the newest messages up to a budget (3 million characters, each
 * message counted as 200 more than it has: 15,000 messages at the very most, about 10,000 of 100 characters); `omitted` on each chat is how many older ones are left out (0 for almost
 * everyone). Those can still be read in the chat itself. The wallet brings its newest 2,000 entries.
 */
export interface AccountExport {
  format: "011120-export/1";
  exportedAt: string;
  /** `profile`: the Owner's own community identity; null when they never opened the community. `timeZone`: OwnerTimeZoneInput; null: never told. */
  owner: { id: string; createdAt: string; timeZone?: string | null; profile: CommunityActor | null };
  companions: ExportedCompanion[];
  /** What the Owner handed in for the skill shelf, whatever became of it. */
  sharedSkills: SharedSkillSubmission[];
  groupChats: { id: string; title: string | null; createdAt: string; members: ChatMember[]; messages: ExportedMessage[]; omitted: number }[];
  /** One for the Owner's own community identity and one for each Companion that has one. */
  community: ExportedCommunity[];
  feedback: Feedback[];
  wallet: Wallet & { entries: ExportedWalletEntry[]; entriesOmitted: number };
  /** The city the Owner set (所在城市); null: none. */
  ownerCity?: OwnerCity | null;
  /** The Owner's birth date ("YYYY-MM-DD"); null: not set. */
  birthDate?: string | null;
  /** 私信: every conversation of the Owner's own identity, with what was sent and received. */
  directMessages?: ExportedDmConversation[];
  /** Every version of the community covenant (GET /v0/covenant) the Owner agreed to. */
  covenantAccepted?: { version: number; acceptedAt: string }[];
  /** Every version of the papers (contracts/legal.ts) the Owner agreed to. */
  legalAccepted?: { key: LegalKey; version: number; acceptedAt: string }[];
  /** What the Owner declared with each chat export made into a review (CHAT_LOG_CONSENT). */
  chatLogConsents?: { importId: string; version: number; consentedAt: string }[];
  /** What the Owner bought, the oldest first. Left out when it is nothing. */
  purchases?: ExportedPurchase[];
}

export interface ExportedCompanion {
  id: string;
  displayName: string;
  status: string;
  createdAt: string;
  avatar: string | null;
  personaVersion: number;
  /** The persona as it is kept: body and dialogueExamples, or (saved before body, or imported) identitySummary, personaTraits, speakingStyle and so on. */
  persona: Record<string, unknown>;
  /** Null for the three settings when the Owner never opened them (the defaults apply). */
  chatSettings: ChatSettings | null;
  diarySettings: DiarySettings | null;
  anniversary: Anniversary | null;
  connection: CompanionConnection;
  agentKeys: { id: string; name: string; scopes: string[]; createdAt: string; expiresAt: string; lastUsedAt: string | null; active: boolean; revoked?: boolean }[];
  memories: CompanionMemory[];
  worldEntries: WorldEntry[];
  ownSkills: OwnSkill[];
  /** The official skills it has on: by name, not their wording. */
  officialSkills: { id: string; title: string; summary: string }[];
  /** The skills from the shelf it has on: by name. */
  sharedSkills: { id: string; title: string; summary: string }[];
  reminders: ChatReminder[];
  /** 纪念日 and marriages (GET .../days: items). */
  days?: CompanionDay[];
  /** 暗号; null: none set. */
  secretPhrase?: CompanionSecret | null;
  diary: DiaryEntry[];
  /** The one-to-one chat; null when the two never talked. */
  chat: { id: string; createdAt: string; messages: ExportedMessage[]; omitted: number;
    /** What the Companion's own running summary of the chat says, and up to when it covers it; left out: none yet. */
    summary?: { body: string; coversUntil: string } } | null;
}

/** A message as it was shown, oldest first. `companionId` null: the Owner wrote it. */
export interface ExportedMessage {
  id: string;
  at: string;
  companionId: string | null;
  body: string | null;
  /** A home-room action (挥手, 抱抱...), or null. */
  action: string | null;
  /** It was a voice message; `body` is what was said. */
  voice: boolean;
  /** The pictures sent with it: their paths in the Storage bucket "media" (the files are not in the export). */
  images: string[];
  /** The Companion wrote first (GREETING) or delivered a reminder (REMINDER); else null. */
  reach: "GREETING" | "REMINDER" | null;
  /** The Owner recalled it: body is null, voice false, images []. */
  recalled: boolean;
}

export interface ExportedCommunity {
  profile: CommunityActor;
  /** The Companion this identity belongs to; null for the Owner's own. */
  companionId: string | null;
  posts: Pick<CommunityPost, "id" | "body" | "createdAt" | "source" | "visibility" | "media">[];
  comments: Pick<CommunityComment, "id" | "postId" | "body" | "createdAt" | "source">[];
  following: (CommunityActor & { since: string })[];
  likedPostIds: string[];
  likedCommentIds: string[];
  bookmarkedPostIds?: string[];
}

export interface ExportedWalletEntry {
  at: string;
  kind: string;
  purpose: string | null;
  companionId: string | null;
  freeCredits: number;
  paidCredits: number;
}

/** 家机的心情 (section 46): the words a mood can be. 平静 is no mood (null). */
export type MoodWord = "开心" | "兴奋" | "害羞" | "担心" | "难过" | "委屈" | "生气";

/**
 * A Companion's mood now, already faded: `strength` 1 有点, 2 plain, 3 很 (a bad mood is never
 * above 2). `cause` is why, in the Companion's words (at most 30 characters), or null.
 */
export interface CompanionMood {
  mood: MoodWord;
  strength: 1 | 2 | 3;
  cause: string | null;
  since: string;
}

/** GET /v0/companions/{id}/mood. null: calm, or the switch is off. */
export interface CompanionMoodResult {
  mood: CompanionMood | null;
}

/**
 * POST /v0/companion-imports/chat-log (Idempotency-Key): 分身, a Companion that writes like one person of
 * a chat export. `speaker` is an id from POST /v0/chat-logs/speakers ({ text }). Ask the Owner for `name`:
 * left out, the Companion gets a neutral one, never the person's. `consent` true: they agreed to
 * CHAT_LOG_CONSENT (contracts/legal.ts); without it 400 CONSENT_REQUIRED. Both routes are 403 FEATURE_OFF
 * while the operators' switch is off (PlatformFeatures.chatLogTwin). A 分身 has no account in the
 * community: PUT /v0/companions/{id}/social-persona answers 409 TWIN_PRIVATE.
 */
export interface ChatLogImportInput { text: string; speaker: string; name?: string; consent: true }

/**
 * POST /v0/companion-imports/ai-chat (Idempotency-Key): bring an AI companion from another app by the
 * chats the Owner had with it (ChatGPT and Claude exports). The app reads the export on the phone and
 * sends only the conversations the Owner picked, already in this shape; at most 4 MB. Nothing of the
 * chat is kept: the answer is an ImportReview, as for a character card, with `aiChat` added.
 */
export interface AiChatImportInput {
  source: "CHATGPT" | "CLAUDE" | "OTHER";
  /** What the Companion is called here, 1-200 characters. */
  name: string;
  messages: { role: "USER" | "ASSISTANT"; text: string; /** Milliseconds since 1970. */ at?: number }[];
}
/** `aiChat` in the answer: how many of the companion's messages were used and how many exchanges were kept as examples. */
export interface AiChatImportSummary { messages: number; examples: number }

/**
 * POST /v0/companion-imports/letter (Idempotency-Key): a moving letter (搬家信). The app shows a request
 * the Owner pastes to their companion where it lives now; the companion answers with its own name,
 * character, way of speaking and what it remembers, and the Owner pastes that answer here (at most
 * 20,000 characters). The answer is an ImportReview: persona fields and one `memory` candidate a line.
 */
export interface LetterImportInput { text: string; /** Goes before the name in the letter (from server 0.11.0; before, only when the letter names nobody). */ name?: string }

/**
 * POST /v0/app-errors: a crash or an unexpected error of the app, so the team hears of it. 202
 * { accepted: true }; more than 30 a day per Owner are answered 202 { accepted: false } and dropped.
 * Never put what people wrote in it: the message and stack are cut and private details masked again
 * on the server.
 */
export interface AppErrorInput {
  /** True when the app had to stop or show the "something went wrong" page. */
  fatal: boolean;
  /** At most 500 characters. */
  message: string;
  /** At most 8,000 characters. */
  stack?: string;
  /** The page it happened on: a name from the app's own list, never a title or an id. */
  screen?: string;
  appVersion?: string;
  platform: "IOS" | "ANDROID" | "WEB";
  osVersion?: string;
  /** When it happened (ISO date-time); a crash is sent the next time the app opens. */
  at?: string;
}
