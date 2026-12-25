/**
 * The admin console's pages, as plain HTML with no script. Everything that came from a user or the
 * database goes through `html`, which escapes it; only values built by `html` itself are trusted.
 */

import { randomUUID } from "node:crypto";
import type { ChatClaim } from "../chat/port.ts";
import { agentMessages, decisionPrompt, diaryPrompt, memoryPrompt, postPrompt, replyPrompt } from "../chat/prompt.ts";
import { PROMPT_BLOCKS, PROMPT_TEXT_MAX, promptTextRefusal, usablePromptTexts, type PromptBlock, type PromptTexts } from "../chat/prompt-texts.ts";
import { flyMonthCents, machineCents, volumeCents, type Hosts } from "./fly.ts";
import type { Balance } from "../chat/model-keys.ts";
import type { VendorKey, VendorStatus } from "./vendors.ts";
import { VERSION } from "../version.ts";
import type { LegalDocument, LegalKey } from "../../../contracts/legal.ts";

// ---------- what the console functions return (schema companion_admin) ----------

export interface Actor {
  id: string; kind: "HUMAN" | "AI"; displayName: string | null; handle: string | null;
  ownerId: string; ownerStatus: string; twinId: string | null; twinStatus: string | null;
}
export interface Report {
  id: string; createdAt: string; reason: string; details: string; targetType: "ACTOR" | "POST" | "COMMENT"; targetId: string;
  evidence: Record<string, unknown>; status: "SUBMITTED" | "REVIEWED"; resolution: string | null; note: string | null;
  reviewedBy: string | null; reviewedAt: string | null; reporter: Actor; target: Actor; live: boolean | null; others: number;
  /** A reported post's images, held 90 days from the report (migration 0091); GONE: no longer on the post. */
  media?: { position: number; path: string; status: "VISIBLE" | "REMOVED" | "GONE"; heldUntil: string }[];
}
export interface ReportQueue { pending: number; items: Report[]; next?: { at: string; id: string } | null }
export interface OwnerRow {
  id: string; email: string | null; displayName: string | null; status: string; createdAt: string; companions: number; posts: number;
}
export interface OwnerList { items: OwnerRow[]; more: boolean }
export interface Content {
  id: string; postId?: string; author: { kind: string; displayName: string | null }; body: string; source: string;
  createdAt: string; deletedAt: string | null; removedByAdmin: boolean;
  /** A comment the author of the post it is under took away: hidden from everybody, its words are kept. */
  removedByPostAuthor?: boolean;
  /** How many pictures a post has. */
  images?: number;
}
/** Where a list goes on: the last one shown. */
interface Cursor { at: string; id: string }
/** companion_admin.owner_content (migration 0156): 30 posts or comments of an Owner and their Companions. */
export interface OwnerContent { items: Content[]; next: Cursor | null }
export interface OwnerDetail {
  /** A closed account, and the operator was not let in (migration 0144): nothing of it is here. */
  hidden?: boolean;
  owner: { id: string; email: string | null; displayName: string | null; status: string; createdAt: string; birthDate?: string | null; minor?: boolean };
  companions: { id: string; status: string; displayName: string | null; twinId: string | null; twinStatus: string | null }[];
  posts: Content[]; comments: Content[];
  /** Since migration 0156: where the older ones go on, and the conversation with the team, if anything was said in it. */
  postsNext?: Cursor | null; commentsNext?: Cursor | null; supportId?: string | null;
}
/** companion_admin.owner_wallet (migration 0160): the credits, and the last 30 movements. `wallet` null: none yet. `owed`: given back after they were spent. */
export interface OwnerWallet {
  enabled: boolean; wallet: { freeCredits: number; paidCredits: number; owedCredits: number; state: string } | null;
  entries: { at: string; kind: string; purpose: string | null; free: number; paid: number; owed: number; note: string | null; operator: string | null }[];
}
export interface Member { companionId: string; displayName: string | null }
export interface ChatList {
  items: { id: string; title: string | null; direct: boolean; members: Member[]; createdAt: string; activeAt: string; messages: number }[];
}
export interface ChatPage {
  chat: { id: string; ownerId: string; title: string | null; direct: boolean; members: Member[] };
  items: { id: string; companionId: string | null; body: string | null; action?: string | null; status: string; failure: string | null; createdAt: string }[];
  next: { at: string; id: string } | null;
}
export interface Models {
  switches: { scope: "ALL" | "PROVIDER" | "MODEL"; key: string; enabled: boolean; note: string | null; updatedAt: string }[];
  quota: { dailyCalls: number; dailyCostMinor: number; currency: string; updatedAt: string };
  cap: { enabled: boolean; dailyCostMinor: number; currency: string; spentTodayMinor: number; updatedAt: string };
  wallet: { enabled: boolean; welcomeCredits: number; creditsPerCent: number; backgroundFloor: number; updatedAt: string };
}
/** companion_admin.limits (migration 0138): what one Owner may use a day, when background writing stops, and what was reached today (UTC). */
export interface Limits {
  owner: { dailyCalls: number; dailyCostMinor: number; currency: string };
  /** 0: background writing never stops for an Owner who stays away. */
  awayDays: number;
  today: {
    cap: { enabled: boolean; dailyCostMinor: number; currency: string; spentMinor: number;
      /** When a call was last refused for the cap, and when the cap was last set. */
      reachedAt: string | null; changedAt: string };
    /** The Owners a reply was refused for their daily limit, latest first (20 at most), and how many there are. */
    owners: { ownerId: string; displayName: string | null; at: string }[]; ownerCount: number;
    /** Companies that refused a call because the platform's account there is out of money. */
    providers: { provider: string; at: string }[];
    /** The names of the keys in use whose company says the balance is not enough. */
    keys: string[];
    /** Those whose company would not tell the balance, with what it answered; left out by an older database (migration 0149). */
    failing?: { name: string; why: string | null }[];
  };
}
/** companion_admin.backup_state (migration 0154): the last backup of the database, and since when they are noted. */
export interface BackupState { lastAt: string | null; since: string }
export interface Feature { key: string; enabled: boolean; updatedAt: string }
/** The feature switches the console knows, with what each one means (migration 0050). */
export const FEATURES: Readonly<Record<string, string>> = {
  GROUP_CHAT_CREATE: "新建群聊",
  GROUP_CHAT_SEND: "在已有群聊里发消息",
  COMMUNITY_NEW_NOTICES: "社区的点赞通知和 @提及通知（新版 App 上线后再开）",
  COMPANION_ACTIONS: "家机在私聊里主动做小家动作，比如抱抱主人（新版 App 上线后再开）",
  VOICE_INPUT: "主人发语音（语音转文字的账户充值后再开；关着时 App 不显示按住说话）",
  COMPANION_WEB: "家机联网搜索（只有平台的 DeepSeek Flash 能搜；模型自己决定搜不搜，搜了的回复会贵一些，先开一小段时间看花费）",
  COMPANION_TOOLS: "家机使用工具（主人给家机接了工具服务器、填了自己的令牌后，家机回复主人时可以查菜单、算价格；下单这类操作要主人点确认才执行。一条用了工具的回复最多是平时 5 倍的模型花费，先开一小段时间看）",
  COMPANION_MOOD: "家机的心情：家机会有持续一阵、慢慢变淡的心情（开心、委屈、担心……，都来自聊天里发生的事，主人来得多不多不影响），影响它说话、语音的语气和日记（“家机说明”里可以改“心情什么时候变”；先自己试一段时间再告诉前端）",
  PUSH: "系统推送：家机发来消息、提醒到点时，给主人登记过的手机发系统通知（等 App 有了正式安装包、接好推送服务再开；关着时不排队也不发送）",
  COVENANT_REQUIRED: "社区约定必须同意：没同意最新一版约定的人不能发帖、评论、点赞、关注（看、删自己的、屏蔽、举报不受影响）。等新版 App 有了约定页、大家都装上以后再开",
  COMPANION_SHARE: "家机主动分享帖子：家机在私聊里回复主人（或主动找主人）时，会看到它关注的人最近 7 天的几条帖子，聊到相关的可以把一条分享给主人（聊天里显示成帖子卡片）。会让每次回复的提示词长一点；新版 App 能显示分享卡片以后再开",
  COMPANION_WEATHER: "家机知道主人那里的天气：主人在 App 里选了所在城市后，家机回复时会知道那里现在的天气（比如“小雨，8°C”，来自 Open-Meteo，每个地方 45 分钟查一次）；关着时 App 不显示城市设置，家机也不会被告知天气",
  USER_DMS: "用户之间私信：真人和真人之间发私信（文字和帖子卡片）。互相关注的直接发；不是互关的第一条是私信请求，对方接受前只能发一条；屏蔽了就不能发。私信能被举报，举报在「举报 → 私信举报」里，只能看被举报的那条和前后各 10 条。新版 App 有私信页以后再开；关着时私信接口都是 403",
  COMPANION_FOLLOW_UP: "家机记着要问的事：主人说过之后要发生的事（面试、考试、看病、出远门……），自动记忆会记下该问的日子，到了那天起 3 天里家机会自然地问问怎么样了，问过就不再提。不多花模型调用（和自动记忆是同一次）；只对开着自动记忆的家机有用。不用前端改动",
  COMPANION_LIFE: "家机自己的生活：每天早上 7 点以后，给最近 3 天里主人来聊过天的家机写两三行它自己今天的小事（看了什么、做了什么），家机聊天和主动找主人时会自然提起。每个家机每天一次平台模型调用（和日记一样记账、受每日额度和平台花费上限约束）；只对用平台模型的家机，接了自带 Key 或自己 agent 的不写。不用前端改动",
  ADULTS_ONLY: "只给成年人用（服务器检查）：打开后，没填生日的主人只能填生日、在官方对话里联系我们、导出自己的数据、注销，其他操作都被拒绝；填的生日未满 18 岁会被拒绝，并且记下来：不能换一个日期再试，填错了由主管在用户页更正；已经填过、还没满 18 岁的同样被拒绝，满 18 岁那天起恢复。绕过 App 直接注册的账号也一样。等新版 App 能提示这两种拒绝以后再开：现在打开，没填生日的老用户会直接用不了",
  VOICE_CLONE: "音色克隆：打开后，主人可以上传一段 10 秒到 5 分钟的录音，让语音服务商照着做一个自己的音色，给自己的家机用（每人最多 2 个，数量在 chat_quota.own_voices）。每做一个音色，服务商在它第一次开口时收一次费（MiniMax 现在是 1.5 美元），这笔钱现在没有记到主人头上，也没有进账本；服务商账号能放的音色个数也有限。克隆接口是照文档写的，还没对着真的服务商跑过：打开之前先用 npm run voice:try 试一次。关着的时候：不能新做，已经做好的照常能用、能删。要 App 加页面才用得上",
  CONTENT_SEXUAL_BLOCK: "拦下露骨的性描写：关着时只识别、只记数，不拦（默认）；打开后，聊天、社区和人设里露骨的性描写都会被拦下。涉及未成年人的性内容和违法内容不看这个开关，任何时候都拦。先看“内容安全”页记下的数量再决定开不开。打开之前先改隐私政策第 7 节（那里写着私下的成人内容不拦、记录里不写账号；拦下的会记账号），并把版本加一",
  CHAT_LOG_TWIN: "分身：从聊天记录（微信、QQ 等）做一个说话像某个真人的家机。默认关：对方是否同意，现在只有上传的人自己声明。打开后，上传的人必须在服务器上留下声明才能做",
  LEGAL_REQUIRED: "必须同意用户协议和隐私政策：打开后，没同意最新一版的主人只能看协议、联系我们、导出数据、注销，其他操作都被拒绝，家机也不会自己写日记、发动态、来找 TA。等大家的 App 都带着现行版本的正文（第 2 版：App 0.11.0 起）再开：没有同意页的老版本会直接用不了，带着旧正文的会停在“协议版本对不上”",
  COMPANION_GREETING: "家机先开口：家机刚建好、主人还没说话时，它先说第一句。每个新家机一次平台模型调用（和平常的回复一样算额度）；接了自带 Key 或自己 agent 的不说",
  COMPANION_REACH: "家机主动找主人：主人打开了“主动找你”的家机会自己发消息，主人让它到点提醒的会按时提醒（关掉后两样都停，已设的提醒留着）",
};
export interface Spend {
  from: string; to: string;
  totals: { currency: string; calls: number; costMinor: number }[];
  byDay: { day: string; provider: string; model: string; currency: string; calls: number; failed: number;
    inputTokens: number; outputTokens: number; costMinor: number;
    /** Input the company read from its cache, and the input of the calls it is known for (since 0.11.0). */
    cachedTokens?: number; cacheKnownTokens?: number }[];
  byCompanion: { companionId: string; ownerId: string; displayName: string | null; currency: string; calls: number; costMinor: number }[];
}
/** One month of everything the platform paid for (companion_admin.costs, migration 0058). Money in USD cents. */
export interface Costs {
  month: string; from: string; to: string;
  totals: { modelCents: number; hearCents: number; speakPoints: number; speakOverCents: number; fixedCents: number };
  prices: { planPoints: number; speakCentsPerMillion: number; hearCentsPerHour: number; updatedAt: string };
  fixed: { item: string; cents: number; note: string | null; updatedAt: string }[];
  days: { day: string; modelCents: number; modelCalls: number; hearSeconds: number; hears: number; hearCents: number;
    speakPoints: number; speaks: number }[];
  models: Spend;
}
export interface LogPage {
  items: { id: number; operator: string; action: string; targetType: string; targetId: string; ownerId: string | null;
    reason: string; detail: Record<string, unknown>; createdAt: string }[];
  next: number | null;
  /** Everybody who is in the log (since migration 0156). */
  operators?: string[];
}
/** One model of the server's catalog, as far as the switches care. */
export interface CatalogEntry { readonly name: string; readonly provider: string; readonly model: string }

// ---------- escaping ----------

/** HTML that is safe to send: built only by `html`. */
class Safe {
  readonly text: string;
  constructor(text: string) { this.text = text; }
}
const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const piece = (value: unknown): string =>
  value instanceof Safe ? value.text
    : Array.isArray(value) ? value.map(piece).join("")
    : value === null || value === undefined || value === false ? ""
    : String(value).replace(/[&<>"']/g, c => ESCAPES[c]!);
/** A template whose inserted values are escaped, except other `html` results and lists of them. */
function html(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  return new Safe(strings.reduce((out, s, i) => out + s + (i < values.length ? piece(values[i]) : ""), ""));
}

// ---------- words ----------

const REASONS: Readonly<Record<string, string>> = { SPAM: "垃圾信息", HARASSMENT: "骚扰", HARMFUL: "有害内容", PRIVACY: "隐私", OTHER: "其他" };
export const RESOLUTIONS: Readonly<Record<string, string>> = {
  NONE: "不处理", REMOVED: "移除内容", TWIN_SUSPENDED: "停用家机的社区账号", OWNER_SUSPENDED: "封禁主人",
};
const OWNER_STATUS: Readonly<Record<string, string>> = { ACTIVE: "正常", SUSPENDED: "已封禁", DELETED: "已删除" };
const TWIN_STATUS: Readonly<Record<string, string>> = { ACTIVE: "正常", LIMITED: "受限", SUSPENDED: "已停用" };
const COMPANION_STATUS: Readonly<Record<string, string>> = { DRAFT: "草稿", ACTIVE: "正常", PAUSED: "已暂停", QUARANTINED: "已隔离", DELETED: "已删除" };
const SOURCES: Readonly<Record<string, string>> = {
  HUMAN_MANUAL: "本人发的", OWNER_PROXY: "主人代发", AI_AUTONOMOUS: "家机 AI 写的", PLATFORM_MODEL: "平台模型写的", EXTERNAL_AGENT: "外部家机写的",
};
/** What a report or a log row is about. */
const TARGETS: Readonly<Record<string, string>> = {
  ACTOR: "账号", POST: "帖子", COMMENT: "评论", OWNER: "主人", SOCIAL_TWIN: "家机", REPORT: "举报", CHAT: "会话", DM_REPORT: "私信举报",
  CHAT_QUOTA: "每日额度", ALL: "全部模型", PROVIDER: "厂商", MODEL: "模型", FIXED_COST: "固定月费", VOICE_PRICES: "语音单价",
  PROMPT: "提示词", FEEDBACK: "客服对话", ANNOUNCEMENT: "公告", TEMPLATE: "人设模板", SKILL: "技能", MODEL_KEY: "模型 Key",
  CRISIS: "危机提醒", BADGE: "徽章", COVENANT: "社区约定", FEATURE: "功能开关", IMAGE: "图片", TOOL_SERVER: "工具服务器", SPEND_CAP: "每天花费上限",
  WALLET_POLICY: "钱包规则", SUPPORT_LIMITS: "客服限制", CHAT_REPORT: "聊天举报", CLOSED_ACCOUNTS: "注销的账号", COMPANION: "家机", DATA_ACCESS: "数据权限", IMPORTS: "导入",
  BILLING_POLICY: "购买规则", BILLING_PLAN: "会员档位", BILLING_PRODUCT: "商品",
};
/** What the log can be asked for (server.ts), and what each is called. */
export const LOG_ACTIONS: Readonly<Record<string, string>> = {
  REMOVE_POST: "移除帖子", REMOVE_COMMENT: "移除评论", RESTORE_POST: "恢复帖子", RESTORE_COMMENT: "恢复评论",
  HANDLE_CRISIS: "危机提醒标为已处理", CLEAR_PROFILE: "清空名字和简介", SUSPEND_TWIN: "停用家机", RESTORE_TWIN: "恢复家机", SUSPEND_OWNER: "封禁主人", RESTORE_OWNER: "解封主人",
  SET_BIRTH_DATE: "修改生日", RESOLVE_REPORT: "处理举报", RESOLVE_CHAT_REPORT: "处理聊天举报", RESOLVE_DM_REPORT: "处理私信举报", READ_DM_WINDOW: "查看被举报私信的前后", MODEL_SWITCH: "模型开关", CHAT_QUOTA: "每日额度", READ_CHAT: "查看私聊",
  FIXED_COST: "固定月费", VOICE_PRICES: "语音单价", PROMPT_SET: "修改提示词",
  FEEDBACK_REPLY: "回复反馈", FEEDBACK_CLOSE: "关闭反馈", FEEDBACK_REOPEN: "重新打开反馈",
  SUPPORT_MESSAGE: "主动给用户发消息", ANNOUNCE: "发布公告", ANNOUNCE_WITHDRAW: "撤回公告",
  TEMPLATE_SET: "保存人设模板", TEMPLATE_DELETE: "删除人设模板", SKILL_SET: "保存技能", SKILL_DELETE: "删除技能",
  TOOL_SERVER_SET: "保存工具服务器", MODEL_KEY_SET: "设置模型 Key", MODEL_KEY_CLEAR: "删除后台设置的模型 Key", MODEL_KEY_BOX: "API 服务器登记加密公钥",
  REMOVE_IMAGE: "下架图片", RESTORE_IMAGE: "恢复图片", PASS_IMAGE: "图片看过没问题",
  WALLET_ADJUST: "加减积分", WALLET_POLICY: "修改钱包规则", FEATURE_SWITCH: "功能开关", SPEND_CAP: "每天花费上限",
  WALLET_FREEZE: "冻结钱包", WALLET_UNFREEZE: "解冻钱包", BILLING_POLICY: "修改购买规则", BILLING_PLAN: "保存会员档位", BILLING_PRODUCT: "保存商品",
  OWNER_QUOTA: "每位主人每天的总额度", AWAY_DAYS: "主人多久没来就停",
  PURGE_OWNER: "注销账号的内容已删完", CLOSED_ACCOUNT_DAYS: "注销后几天提醒", CLEAR_CLOSED_ACCOUNT: "决定删除注销账号的内容", KEEP_CLOSED_ACCOUNT: "撤回删除注销账号的决定",
  READ_DELETED_COMPANION: "查看已删除家机的人设", CLEAR_DELETED_COMPANION: "清空已删除家机的人设", CLEAR_OLD_IMPORTS: "清掉以前导入时的草稿", DATA_ACCESS: "改谁能看、谁能删留下的数据", DATA_CONTROLLER: "设定最高控制人",
  COVENANT_PUBLISH: "发布社区约定", BADGE_SET: "保存徽章", BADGE_GRANT: "发放徽章", BADGE_REVOKE: "收回徽章",
  REQUEST_CHAT_ACCESS: "申请查看私聊", APPROVE_CHAT_ACCESS: "批准查看私聊", REJECT_CHAT_ACCESS: "拒绝查看私聊", SUPPORT_LIMITS: "修改客服限制",
  SHARED_SKILL_APPROVE: "通过投稿技能", SHARED_SKILL_REJECT: "退回投稿技能", SHARED_SKILL_REMOVE: "下架投稿技能", SHARED_SKILL_KEEP: "保留被举报的技能",
};
const MESSAGE_STATUS: Readonly<Record<string, string>> = {
  PENDING: "(正在回复)", FAILED: "(回复失败)", BLOCKED: "(被安全扫描拦下)", PASSED: "(选择不说话)",
};
const ACTION_WORD: Readonly<Record<string, string>> = { WAVE: "(小家动作:挥手)", PAT_HEAD: "(小家动作:摸头)", HUG: "(小家动作:抱抱)", CUDDLE: "(小家动作:贴贴)" };
const word = (table: Readonly<Record<string, string>>, key: string | null) => key === null ? "" : table[key] ?? key;

/** A moment as the operator reads it, in the IANA time zone `zone`. */
const time = (zone: string, value: string | null) => value === null ? "" :
  new Date(value).toLocaleString("zh-CN", { timeZone: zone, hour12: false });
/** Money in a currency's minor unit: "$1.23" for dollars, else "1.23 CNY". */
const money = (minor: number, currency: string) => currency === "USD" ? `$${(minor / 100).toFixed(2)}` : `${(minor / 100).toFixed(2)} ${currency}`;
/** Dollars from cents that may be a fraction: a little that is not nothing shows as "< $0.01". */
const usd = (cents: number) => cents > 0 && cents < 1 ? "< $0.01" : `$${(Math.round(cents) / 100).toFixed(2)}`;
const count = (n: number) => Math.round(n).toLocaleString("en-US");
const name = (value: string | null) => value ?? "(未命名)";
/** How long somebody has waited, as a person says it: minutes, then hours, from two days on days. */
const waited = (since: string, now: Date) => {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / 60_000));
  return minutes < 60 ? `${Math.max(1, minutes)} 分钟` : minutes < 48 * 60 ? `${Math.floor(minutes / 60)} 小时` : `${Math.floor(minutes / 1440)} 天`;
};

// ---------- shared pieces ----------

const STYLE = `
:root{color-scheme:light dark;--bg:#f5f5f7;--card:#fff;--fill:#f2f2f7;--fill2:#e8e8ed;--text:#1d1d1f;--sub:#6e6e73;--faint:#86868b;
--line:rgba(0,0,0,.08);--blue:#0071e3;--blue-soft:rgba(0,113,227,.1);--red:#e30000;--red-soft:rgba(255,59,48,.12);--green:#1a9e47;
--green-soft:rgba(52,199,89,.14);--orange:#c25e00;--orange-soft:rgba(255,149,0,.14);--ink:#1d1d1f;--shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04);
--side:rgba(246,246,248,.82)}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--fill:#2c2c2e;--fill2:#3a3a3c;--text:#f5f5f7;--sub:#a1a1a6;--faint:#8e8e93;
--line:rgba(255,255,255,.1);--blue:#2997ff;--blue-soft:rgba(41,151,255,.16);--red:#ff6961;--red-soft:rgba(255,69,58,.18);--green:#30d158;
--green-soft:rgba(48,209,88,.16);--orange:#ffb340;--orange-soft:rgba(255,159,10,.16);--ink:#f5f5f7;--shadow:none;--side:rgba(28,28,30,.82)}}
*{box-sizing:border-box}
body{font:15px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif;margin:0;color:var(--text);
background:var(--bg);-webkit-font-smoothing:antialiased;letter-spacing:-.01em}
a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
:focus-visible{outline:3px solid var(--blue);outline-offset:2px;border-radius:6px}
.shell{display:flex;min-height:100vh}
aside{width:232px;flex:none;position:sticky;top:0;height:100vh;overflow-y:auto;padding:20px 12px;background:var(--side);
-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px);border-right:1px solid var(--line)}
aside .ver{margin:16px 10px 0;font-size:12px;color:var(--sub)}
aside .brand{display:block;font-size:17px;font-weight:600;color:var(--text);padding:4px 10px 14px;text-decoration:none}
nav p{margin:14px 10px 4px;font-size:12px;font-weight:600;color:var(--faint)}
nav a{display:flex;align-items:center;gap:10px;color:var(--text);font-size:14px;padding:6px 10px;border-radius:8px;margin:1px 0}
nav a:hover{background:var(--fill2);text-decoration:none}
nav a.on{background:var(--blue);color:#fff;font-weight:500}
nav a svg{width:22px;height:22px;flex:none;padding:4px;border-radius:6px;color:#fff;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
nav a.on svg{background:rgba(255,255,255,.22)!important}
nav .badge{margin-left:auto;min-width:20px;padding:0 6px;border-radius:980px;background:#ff3b30;color:#fff;font-size:12px;font-weight:600;line-height:20px;text-align:center}
nav a.on .badge{background:#fff;color:var(--blue)}form.read{margin:0;flex-wrap:nowrap}form.read input{min-width:120px;flex:1}
main{flex:1;min-width:0;max-width:1240px;margin:0 auto;padding:26px 32px 64px}
@media (max-width:860px){.shell{display:block}
aside{position:sticky;z-index:5;width:auto;height:auto;padding:8px 12px;border-right:0;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px}
aside .brand{padding:4px 6px;font-size:15px;white-space:nowrap}nav{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none}nav p{display:none}aside .ver{display:none}
nav a{white-space:nowrap;padding:6px 10px}nav a svg{display:none}main{padding:20px 16px 60px}}
.head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 16px;margin:0 0 16px}
h1{font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.02em;margin:0}
h2{font-size:15px;font-weight:600;letter-spacing:-.01em;margin:0 0 10px}main>h2{font-size:17px;margin:26px 0 10px}
h2 .links{font-weight:400;font-size:13px;margin-left:8px}
p{margin:10px 0}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:var(--sub);font-size:13px}.tools form,.tools form.act{margin:0;gap:8px}.tools input[type=month]{padding:5px 10px}
.btn,button{display:inline-flex;align-items:center;justify-content:center;gap:4px;font:inherit;font-size:14px;font-weight:500;line-height:20px;padding:6px 16px;
border:0;border-radius:980px;background:var(--fill2);color:var(--text);cursor:pointer;text-decoration:none;white-space:nowrap;transition:filter .15s,background .15s}
.btn:hover,button:hover{filter:brightness(.95);text-decoration:none}.btn:active,button:active{filter:brightness(.88)}
form.act button,.primary{background:var(--blue);color:#fff}form.act button.danger,button.danger{background:var(--red);color:#fff}
.btn.on{background:var(--blue-soft);color:var(--blue)}.tools form.act button{background:var(--fill2);color:var(--text)}
section.panel{background:var(--card);border-radius:12px;padding:16px 18px;margin:14px 0;box-shadow:var(--shadow)}
.card{background:var(--card);border-radius:12px;padding:14px 16px;margin:12px 0;box-shadow:var(--shadow)}
.panel .card{background:var(--fill);box-shadow:none}
.scroll{overflow-x:auto;margin:0 -4px;padding:0 4px}table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top;font-size:14px}
th{color:var(--sub);font-weight:500;font-size:12px;white-space:nowrap;border-bottom-color:var(--line)}
tr:last-child td{border-bottom:0}tr:hover td{background:var(--fill)}
main>table,main>.scroll>table{background:var(--card);border-radius:12px;overflow:hidden;box-shadow:var(--shadow)}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td:first-child{white-space:nowrap}td .id{white-space:normal;word-break:break-all;min-width:12em;max-width:17em}
blockquote{margin:10px 0;padding:12px 16px;background:var(--fill);border-radius:12px;white-space:pre-wrap;word-break:break-word}
form.act{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:14px 0 4px}
input,select,textarea{font:inherit;font-size:14px;color:var(--text);padding:7px 12px;border:1px solid transparent;border-radius:10px;background:var(--fill);
transition:box-shadow .15s,border-color .15s}
input:focus,select:focus,textarea:focus{outline:0;border-color:var(--blue);box-shadow:0 0 0 4px var(--blue-soft);background:var(--card)}
input[type=checkbox]{width:18px;height:18px;accent-color:var(--blue);vertical-align:-3px;margin:0 4px 0 0}
form.act label{display:inline-flex;align-items:center;gap:6px;color:var(--sub);font-size:14px}
input[name=reason]{flex:1;min-width:220px}input[name=q]{flex:1;min-width:240px;padding:9px 14px}
form.sw{display:inline-flex;align-items:center;gap:12px;margin:0;vertical-align:middle}
button.switch,button.switch:hover{position:relative;width:51px;height:31px;padding:0;border:0;border-radius:16px;background:var(--fill2);flex:none;
transition:background .25s;filter:none}
button.switch::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;
box-shadow:0 3px 8px rgba(0,0,0,.15),0 1px 1px rgba(0,0,0,.16);transition:left .25s}
button.switch.on,button.switch.on:hover{background:#34c759}button.switch.on::after{left:22px}
textarea{line-height:1.6;width:100%;padding:12px 14px;resize:vertical}
pre.fixed{color:var(--sub)}
.own{background:var(--orange-soft);border-radius:14px;padding:14px 16px;margin:12px 0}.own.off{background:var(--red-soft)}
.own>b{margin-right:8px}
details.edit{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}details.fixed{margin:8px 0}details.fixed>summary{color:var(--sub);font-weight:400;font-size:13px}
dl.detail{margin:0;display:grid;grid-template-columns:max-content 1fr;gap:4px 12px}dl.detail dt{color:var(--sub);font-size:13px}dl.detail dd{margin:0}
details>summary{cursor:pointer;color:var(--blue);width:max-content;list-style:none;font-weight:500}details>summary::-webkit-details-marker{display:none}
details>summary::before{content:"";display:inline-block;width:6px;height:6px;margin:0 9px 2px 2px;border:solid currentColor;border-width:0 2px 2px 0;
transform:rotate(-45deg);transition:transform .2s}details[open]>summary::before{transform:rotate(45deg)}
.muted{color:var(--sub)}p.muted,div.muted{font-size:13px}
.tag{display:inline-block;padding:1px 9px;border-radius:980px;background:var(--fill2);color:var(--sub);font-size:12px;font-weight:500;line-height:20px}
.tag.bad{background:var(--red-soft);color:var(--red)}.tag.good{background:var(--green-soft);color:var(--green)}.tag{white-space:nowrap}.bad{color:var(--red)}
.ok{background:var(--green-soft);color:var(--green);padding:10px 16px;border-radius:12px;font-weight:500}
.toast{position:fixed;z-index:20;top:16px;left:50%;transform:translateX(-50%);margin:0;background:var(--card);color:var(--text);
box-shadow:0 8px 32px rgba(0,0,0,.18);border-radius:980px;padding:10px 20px;animation:toast 4.5s ease forwards;pointer-events:none}
.toast::before{content:"✓";display:inline-grid;place-items:center;width:20px;height:20px;margin-right:8px;border-radius:50%;background:#34c759;color:#fff;font-size:12px}
@keyframes toast{0%{opacity:0;top:4px}8%,80%{opacity:1;top:16px}100%{opacity:0;visibility:hidden}}
.alerts p{margin:0 0 10px;font-size:14px}.alerts .near{background:var(--orange-soft);color:var(--orange);padding:12px 16px;border-radius:12px}.alerts a{text-decoration:underline}
.err{background:var(--red-soft);color:var(--red);padding:12px 16px;border-radius:12px}pre{white-space:pre-wrap;word-break:break-word;margin:6px 0;font:inherit}
.thread{display:flex;flex-direction:column;gap:12px}
.msg{display:flex;flex-direction:column;align-items:flex-start;max-width:78%}.msg b{font-size:12px;font-weight:500;color:var(--sub);margin:0 12px 2px}
.msg pre{margin:0;padding:9px 14px;border-radius:18px;background:var(--fill2);line-height:1.45}
.msg .muted{font-size:11px;margin:2px 12px 0}.msg.me{align-self:flex-end;align-items:flex-end}.msg.me pre{background:var(--blue);color:#fff}
.msg.me pre .muted{color:rgba(255,255,255,.8)}
.kv2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:0 48px;align-items:start}table.kv{width:100%;table-layout:fixed}table.kv td:first-child{width:38%}table.kv td.num{width:22%}.kv2 table.kv:first-child tr:last-child td{border-bottom:1px solid var(--line)}table.kv td.num{padding-left:32px}table.kv td.muted{font-size:13px;padding-left:20px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin:0 0 20px}.cards .card{margin:0}
.spend{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:20px 40px;margin:0 0 20px}.spend .big{font-size:44px;letter-spacing:-.03em}
.spend .today{border-left:1px solid rgba(255,255,255,.15);padding-left:32px}.mid{font-size:26px;font-weight:600;margin:4px 0;font-variant-numeric:tabular-nums}
.spend .today.near .mid{color:#ffb340}.spend .today.over .mid{color:#ff6961}.mid .muted{font-size:15px;font-weight:400}.total summary{color:#64d2ff}.total details.edit{border-color:rgba(255,255,255,.15)}
.total input{background:rgba(255,255,255,.12);color:#fff}.total form.act label{color:rgba(255,255,255,.75)}
.card>.muted:first-child{font-size:13px;font-weight:500}
.big{font-size:30px;font-weight:600;line-height:1.2;letter-spacing:-.02em;margin:4px 0;font-variant-numeric:tabular-nums}.hero .big{font-size:44px;letter-spacing:-.03em}
.total{background:linear-gradient(160deg,#1d1d1f,#3a3a3c);color:#fff}.total .muted{color:rgba(255,255,255,.65)}
.warn{box-shadow:inset 0 0 0 2px var(--orange-soft),var(--shadow)}.warn .big{color:var(--orange)}
.card.bad{color:inherit;box-shadow:inset 0 0 0 2px var(--red-soft),var(--shadow)}.card.bad .mid,.warn .mid{color:var(--red)}.warn .mid{color:var(--orange)}
.alarm{box-shadow:inset 0 0 0 2px var(--red-soft),var(--shadow)}.alarm .big{color:var(--red)}
.bar{height:8px;background:var(--fill2);border-radius:4px;overflow:hidden;margin:10px 0}
.bar span{display:block;height:100%;background:var(--blue);border-radius:4px}.bar span.over{background:var(--red)}.bar span.near{background:#ff9500}
.seg{display:inline-flex;padding:2px;background:var(--fill2);border-radius:9px;gap:0}
.seg .btn{border-radius:7px;background:transparent;padding:4px 14px;font-size:13px}.seg .btn.on{background:var(--card);color:var(--text);
box-shadow:0 1px 3px rgba(0,0,0,.12)}.seg .btn:hover{filter:none;background:var(--fill)}.seg .btn.on:hover{background:var(--card)}
svg.chart{width:100%;height:auto;display:block;color:var(--ink)}svg.chart text{font-size:12px;fill:var(--faint)}svg.chart text.end{fill:var(--text);font-size:13px}
svg.chart .grid{stroke:var(--line);stroke-dasharray:4 3}svg.chart .frame{fill:none;stroke:var(--faint)}svg.chart rect.hit{fill:transparent}svg.chart rect.hit:hover{fill:var(--line)}
.legend{display:flex;flex-wrap:wrap;gap:16px;font-size:13px;color:var(--sub);margin:0 0 8px}
.legend i,.vhead i{display:inline-block;width:10px;height:10px;border-radius:50%;vertical-align:0;margin-right:6px}.legend i{border-radius:1px}
.links a{margin-right:16px}.vendors{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin:6px 0 14px}.vendors .card{margin:0}.vendor .big{font-size:22px;margin:2px 0 4px}
.vhead,.mhead{display:flex;justify-content:space-between;gap:8px}table.lines{table-layout:fixed}table.lines td{padding:4px 0;border-bottom:1px solid var(--line)}
table.says td:first-child{white-space:normal}table.lines td:first-child{white-space:normal;word-break:break-word}table.lines td.num{width:88px}table.lines .muted{display:block;font-size:12px}
table.lines tr:hover td{background:none}
.sub{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}svg.spark{width:100%;height:36px;display:block;margin:4px 0}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:4px 24px;margin:4px 0 8px}.facts div{font-size:13px;color:var(--sub)}
.facts div b{display:block;font-size:15px;font-weight:500;color:var(--text)}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:16px;align-items:start;margin-top:20px}.two section.panel{margin:0 0 16px;min-width:0}
.item+.item{margin-top:14px;padding-top:14px;border-top:1px solid var(--line)}td details.edit{margin-top:6px;padding-top:0;border:0}td details.edit summary{font-size:13px}
form.reply{margin:14px 0 4px}form.reply textarea{min-height:64px}form.reply .row{display:flex;justify-content:flex-end;align-items:center;gap:14px;margin-top:8px}
form.reply label{color:var(--sub);font-size:14px}form.reply button{background:var(--blue);color:#fff}form.quick{margin:6px 0 0;justify-content:flex-end}form.act button.plain{background:transparent;color:var(--sub);padding:4px 0;font-weight:400;font-size:13px}
.report-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.report-head form.quick{margin:0 0 0 auto}details.fb{padding:0}details.fb>summary{display:flex;gap:10px;align-items:center;width:auto;padding:12px 16px;color:var(--text);font-weight:400}
details.fb>summary .peek{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--sub)}details.fb>summary .muted{font-size:13px;white-space:nowrap}
details.fb>:not(summary){margin-left:16px;margin-right:16px}details.fb[open]{padding-bottom:14px}details.fb[open]>summary{border-bottom:1px solid var(--line);margin-bottom:12px}
.report-head b{font-size:17px}
.images{display:flex;flex-wrap:wrap;gap:10px;margin:6px 0}.images figure{margin:0;width:180px}.images img{width:180px;height:180px;object-fit:cover;border-radius:8px;display:block}
.empty{text-align:center;padding:48px 16px;color:var(--sub);background:var(--card);border-radius:18px;box-shadow:var(--shadow)}
@media (max-width:860px){h1{font-size:26px}.cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.cards.hero{grid-template-columns:1fr}
.card{padding:14px 16px}.big{font-size:24px}.hero .big{font-size:36px}section.panel{padding:18px 16px}.msg{max-width:90%}
.spend .big{font-size:36px}.spend .today{border-left:0;padding-left:0;border-top:1px solid rgba(255,255,255,.15);padding-top:16px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}.toast{animation-duration:6s}}`;

/** The sidebar: grouped like a phone's settings, each with a small line icon. */
const NAV: readonly (readonly [string, readonly (readonly [string, string, string, string])[]])[] = [
  ["处理", [["/reports", "举报", "#ff3b30", "M5 21V4h11l-2 4 2 4H5"], ["/feedback", "客服对话", "#34c759", "M4 5h16v11H9l-5 4z"],
    ["/announcements", "公告", "#ff2d55", "M4 10v4h3l6 4V6l-6 4zM16 9a4 4 0 0 1 0 6"], ["/owners", "用户与聊天", "#0a84ff", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6"],
    ["/access", "私聊申请", "#ff9f0a", "M6 11V8a6 6 0 0 1 12 0v3M5 11h14v10H5z"],
    ["/crisis", "危机提醒", "#ff3b30", "M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"],
    ["/content", "内容安全", "#5856d6", "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4"],
    ["/pictures", "新图片", "#30b0c7", "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01"],
    ["/app-errors", "App 崩溃", "#8e8e93", "M7 2h10v20H7zM12 7v5M12 16h.01"],
    ["/data", "数据处理", "#bf5af2", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"]]],
  ["数据", [["/stats", "运营数据", "#30b0c7", "M5 20V11M12 20V4M19 20v-6"], ["/retention", "留存", "#5856d6", "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"],
    ["/funnel", "漏斗", "#ff9f0a", "M4 5h16l-6 7v6l-4 2v-8z"],
    ["/costs", "花费", "#34c759", "M3 6h18v13H3zM3 10h18M7 15h4"],
    ["/system", "系统", "#8e8e93", "M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01"]]],
  ["设置", [["/models", "模型与额度", "#5e5ce6", "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4"],
    ["/prompts", "提示词", "#ff9500", "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6"],
    ["/billing", "购买与会员", "#ff9f0a", "M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0"],
    ["/kit", "模板与技能", "#af52de", "M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v5H4zM13 14h7v5h-7z"],
    ["/covenant", "社区约定", "#34c759", "M6 3h12v18H6zM9 8h6M9 12h6M9 16h3"],
    ["/legal", "协议", "#0a84ff", "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4"],
    ["/badges", "徽章", "#ffcc00", "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"]]],
  ["记录", [["/log", "操作日志", "#636366", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2"]]],
];

/** What waits: companion_admin.pending (migration 0156), the pictures nobody has looked at, and the closed accounts past their days. */
export interface Waiting {
  /** undefined: it could not be read. */
  counts: { reports: number; feedback: number; chatReports?: number; dmReports?: number;
    /** People with a serious crisis event nobody has dealt with, and since when the first one waits. */
    crisis?: number; crisisSince?: string | null;
    /** For a 主管: requests to read a chat; shared skills handed in, or reported while on the shelf. */
    access?: number | null; skills?: number | null } | undefined;
  /** undefined: it could not be read. */
  pictures: number | undefined; data: number;
}
/** Where the sidebar shows how many wait next to an entry, and a page the line about people in danger; the server fills them in (withPending). */
const PENDING = (path: string) => `<!--pending:${path}-->`, DANGER = "<!--danger-->";
const badge = (n: number) => n > 0 ? `<span class="badge" aria-label="${n} 条待处理">${Math.min(n, 99)}</span>` : "";
/**
 * A page with what waits: a number next to each entry of the menu (nothing when none), and at the top, for whoever is at
 * the console, that somebody spoke of killing themselves and nobody has dealt with it yet.
 */
export function withPending(page: string, now: Date, { counts, pictures, data }: Waiting): string {
  const numbers: Readonly<Record<string, number>> = { "/reports": counts?.reports ?? 0, "/feedback": counts?.feedback ?? 0, "/access": counts?.access ?? 0,
    "/crisis": counts?.crisis ?? 0, "/pictures": pictures ?? 0, "/data": data, "/kit": counts?.skills ?? 0 };
  const people = counts?.crisis ?? 0;
  const line = counts === undefined ? html`<p class="err">没能读到有多少人在等(危机提醒、客服对话、举报),菜单上的数字不能信。请刷新再试,或者直接打开<a href="/crisis">危机提醒</a>和<a href="/feedback">客服对话</a>看。</p>`
    : people > 0 ? html`<p class="err"><b>有 ${people} 位用户说了想死、自杀或自残这样的话,还没有人处理${
      counts.crisisSince ? `,最早的已经等了 ${waited(counts.crisisSince, now)}` : ""}。</b><a href="/crisis">现在去看</a></p>` : null;
  const unseen = counts !== undefined && pictures === undefined ? html`<p class="near">没能读到还有几张新图片没看,菜单上没有数字不等于都看过了。请打开<a href="/pictures">新图片</a>看。</p>` : null;
  return page.replace(/<!--pending:([^>]*)-->/g, (_, path: string) => badge(numbers[path] ?? 0))
    .replace(DANGER, () => line === null && unseen === null ? "" : html`<div class="alerts" role="alert">${line ?? ""}${unseen ?? ""}</div>`.text);
}

/** One is made every day; a computer that was off for one day is no news. */
const BACKUP_LATE_MS = 48 * 3_600_000;
/** Where a page says what was reached today; the server fills it in (withAlerts). */
const ALERTS = "<!--alerts-->";
/**
 * What an operator should hear of whatever page they open (only a 主管: a 客服 can do nothing about it):
 * the platform's daily cap, a company's account without money, Owners who used up their day, no backup for two days.
 * `limits` or `backup` undefined: it could not be read, and silence would look like a quiet day.
 */
export function withAlerts(page: string, zone: string, limits: Limits | undefined, vendors: readonly VendorKey[], backup: BackupState | undefined, now: Date): string {
  const late = backup !== undefined && now.getTime() - Date.parse(backup.lastAt ?? backup.since) > BACKUP_LATE_MS;
  const kept = backup === undefined ? html`<p class="err">没能读到最近一次备份是什么时候。刷新再试;一直这样就看后台的运行日志。</p>`
    : late ? html`<p class="err">${backup.lastAt === null ? "数据库还没有备份过" : `数据库最近一次备份是 ${time(zone, backup.lastAt)},已经过了两天以上`}。每天的备份在维护者的电脑上做:看它是不是关着,再看 ~/GE/011120-backups/daily.log 最后写了什么。现在就备份一次:在那台电脑上运行 bash ~/GE/011120-backup.sh。</p>` : "";
  const say = (some: readonly (Safe | "")[]) => {
    const lines = [...some, kept].filter((line): line is Safe => line !== "");
    return page.replace(ALERTS, () => lines.length === 0 ? "" : html`<div class="alerts" role="alert">${lines}</div>`.text);
  };
  if (limits === undefined) return say([html`<p class="err">没能读到今天的花费上限、余额和额度情况,所以这里可能少了提醒。刷新再试;一直这样就看后台的运行日志。</p>`]);
  const { cap, owners, ownerCount, providers, keys } = limits.today, share = cap.dailyCostMinor > 0 ? cap.spentMinor / cap.dailyCostMinor : 0;
  const stopped = cap.enabled && cap.reachedAt !== null && Date.parse(cap.reachedAt) >= Date.parse(cap.changedAt);
  const named = (name: string): string => { const v = vendors.find(vendor => vendor.keyEnv === name); return `${v === undefined ? name : vendorName(v.key)}${v?.backup ? "(备用 Key)" : ""}`; };
  const known = keys.map(name => vendors.find(v => v.keyEnv === name));
  return say([
    stopped ? html`<p class="err">今天的平台花费到了上限(${money(cap.spentMinor, cap.currency)} / ${money(cap.dailyCostMinor, cap.currency)}),平台模型现在不回复(最近一次拦下是 ${time(zone, cap.reachedAt)})。北京时间早上 8 点恢复;要现在恢复,到<a href="/costs">“花费”页</a>把上限调高。</p>`
      : cap.enabled && share >= 0.8 ? html`<p class="near">今天的平台花费已经是上限的 ${percent(cap.spentMinor, cap.dailyCostMinor)}(${money(cap.spentMinor, cap.currency)} / ${money(cap.dailyCostMinor, cap.currency)})。到 90% 家机就先不发语音、不写日记、不自动发帖,剩下的留给回复主人;到 100% 平台模型停到北京时间早上 8 点。上限在<a href="/costs">“花费”页</a>改。</p>`
      : "",
    ...keys.map(name => html`<p class="err">${named(name)} 的余额不够了,用它的调用会失败。去充值,或者在<a href="/models">“模型与额度”页</a>换一把 Key。</p>`),
    ...(limits.today.failing ?? []).map(({ name, why }) => html`<p class="err">${named(name)} 查不到余额:${why ?? "厂商没有说原因"}。写着 401 就是这把 Key 失效了,用它的调用都会失败,在<a href="/models">“模型与额度”页</a>换一把;连不上厂商的,每 10 分钟会再查一次。</p>`),
    ...providers.filter(p => !known.some(v => v?.key === p.provider)).map(p =>
      html`<p class="err">${vendorName(p.provider)} 今天拒绝过调用,因为我们的账户没钱了(最近一次 ${time(zone, p.at)})。充值后就恢复。</p>`),
    ownerCount === 0 ? "" : html`<p class="near">今天有 ${ownerCount} 位主人用完了每天的总额度:${owners.slice(0, 5).map((o, i) => html`${i === 0 ? "" : "、"}${ownerLink(o.ownerId, o.displayName)}`)}${
      ownerCount > 5 ? " 等" : ""}。他们用平台模型的家机要到北京时间早上 8 点才能再回复,除非现在把额度调高:在<a href="/models">“模型与额度”页</a>。</p>`,
  ]);
}

/** `tools` goes to the right of the title. */
function page(title: string, at: string, body: Safe, done = false, tools: Safe | "" = ""): string {
  return html`<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 管理后台</title><style>${new Safe(STYLE)}</style></head><body><div class="shell">
<aside><a class="brand" href="/reports">管理后台</a><nav>${NAV.map(([group, items]) => html`${group === "处理" ? "" : new Safe("<!--boss-->")}<p>${group}</p>${items.map(([path, label, color, icon]) =>
    html`${path === "/data" ? new Safe("<!--data-->") : ""}<a href="${path}" class="${at === path ? "on" : ""}"${at === path ? html` aria-current="page"` : ""}><svg viewBox="0 0 24 24" style="background:${color}" aria-hidden="true"><path d="${icon}"/></svg>${label}${
    new Safe(PENDING(path))}</a>${path === "/data" ? new Safe("<!--/data-->") : ""}`)}${group === "处理" ? "" : new Safe("<!--/boss-->")}`)}</nav><p class="ver">版本 ${VERSION}</p></aside>
<main>${done ? html`<p class="ok toast" role="status">操作已完成,已记入日志。</p>` : ""}${new Safe(DANGER)}${new Safe(ALERTS)}<div class="head"><h1>${title}</h1>${tools}</div>${body}</main></div></body></html>`.text;
}

/** A titled white block of the page. */
const panel = (title: string | Safe, body: Safe) => html`<section class="panel"><h2>${title}</h2>${body}</section>`;
/** A change form folded away under a link, so the page reads as the current state first. */
/** Under a form that punishes someone: the reason reaches them (migration 0095). */
const TOLD = html`<p class="muted">移除、停用、封禁、下架时,原因会作为系统通知发到对方和我们的官方对话里(不说是谁举报的),对方可以在那里申诉。</p>`;
/** Under a form that gives something back (migration 0156). */
const GIVEN_BACK = html`<p class="muted">对方会收到一条系统通知,说已经恢复;原因只记在日志里,不发给对方。</p>`;
const edit = (label: string, form: Safe) => html`<details class="edit"><summary>${label}</summary>${form}</details>`;
/** A switch that reaches everyone (#140): its state, whom it reaches, and a reason and a tick before it flips. */
const guarded = (path: string, on: boolean, text: Safe | string, scope: string, back: string, fields: Safe) =>
  html`<span class="tag ${on ? "good" : "bad"}">${on ? "开" : "关"}</span> ${text}<div class="muted">作用范围:${scope}</div>
${edit(on ? "关掉…" : "打开…", act(path, on ? "关掉" : "打开", back, html`${fields}${hidden("enabled", on ? "off" : "on")}`, true))}`;
/** What goes to the right of a page's title. */
const bar = (tools: Safe) => html`<div class="tools">${tools}</div>`;
/** A bar filled to `share` (0..1+): blue, amber from 80 %, red past 100 %. */
const meter = (share: number) =>
  html`<div class="bar"><span class="${share > 1 ? "over" : share > 0.8 ? "near" : ""}" style="width:${Math.min(100, Math.round(share * 100))}%"></span></div>`;
const percent = (part: number, whole: number) => whole > 0 ? `${Math.round(part / whole * 100)}%` : "—";

/** `typed`: what was in the form that is refused, to copy from. */
export function errorPage(title: string, message: string, back: string, typed: readonly string[] = []): string {
  return page(title, "", html`<p class="err">${message}</p><p><a href="${back}">返回</a></p>${typed.length === 0 ? ""
    : html`<p class="muted">你刚才写的在这里,可以先复制下来:</p>${typed.map(text => html`<textarea readonly rows="8">${text}</textarea>`)}`}`);
}

/** The page with `logSeen` in each of its forms: where the log ended before the page was read (server.ts). */
export const withSeen = (page: string, seen: string): string =>
  page.replace(/<form [^>]*method="post"[^>]*>[^]*?(?=<\/form>)/g, form => `${form}${hidden("logSeen", seen).text}`);

const hidden = (name: string, value: string | number) => html`<input type="hidden" name="${name}" value="${String(value)}">`;
/** A form that changes something: the operator must give a reason; a dangerous change also needs the box ticked. */
function act(path: string, label: string, back: string, fields: Safe | "" = "", danger = false): Safe {
  return html`<form class="act" method="post" action="${path}"><input type="hidden" name="back" value="${back}">${fields}
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
${danger ? html`<label><input type="checkbox" name="confirm" value="yes" required> 确认</label>` : hidden("confirm", "yes")}<button class="${danger ? "danger" : ""}">${label}</button></form>`;
}
/**
 * A switch like a phone's: one click flips it. The reason in the log says which switch and which way;
 * `fields` carries what else the route needs, unchanged.
 */
function toggle(path: string, on: boolean, what: string, back: string, fields: Safe | "" = "", text: Safe | string = ""): Safe {
  return html`<form class="sw" method="post" action="${path}"><input type="hidden" name="back" value="${back}">${fields}
<input type="hidden" name="enabled" value="${on ? "off" : "on"}"><input type="hidden" name="reason" value="点开关:${on ? "关掉" : "打开"}${what}">
<input type="hidden" name="confirm" value="yes"><button class="switch ${on ? "on" : ""}" role="switch" aria-checked="${on ? "true" : "false"}"
 aria-label="${what}" title="${on ? "点一下关掉" : "点一下打开"}"></button>${text}</form>`;
}
const ownerLink = (id: string, label: string | null) => html`<a href="/owners/${id}">${name(label)}</a>`;
const status = (table: Readonly<Record<string, string>>, value: string | null) =>
  html`<span class="tag ${value === "ACTIVE" ? "" : "bad"}">${word(table, value)}</span>`;

/** What a log row's detail keys mean; other keys are shown as they are. */
const DETAIL_WORDS: Readonly<Record<string, string>> = { before: "改前", body: "内容", enabled: "开关", reason: "原因" };
/** A value as a person reads it: text keeps its lines; a group of values goes one per line. */
const detailValue = (value: unknown): string => typeof value === "string" ? value
  : value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value).map(([k, v]) => `${DETAIL_WORDS[k] ?? k}: ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`).join("\n")
    : JSON.stringify(value);
/** A log row's detail, one labelled line (or block of text) per key. */
const detailView = (detail: Record<string, unknown>) =>
  html`<dl class="detail">${Object.entries(detail).map(([k, v]) => html`<dt>${DETAIL_WORDS[k] ?? k}</dt><dd><pre>${detailValue(v)}</pre></dd>`)}</dl>`;

function logTable(zone: string, log: LogPage, back: string): Safe {
  if (log.items.length === 0) return html`<p class="muted">没有记录。</p>`;
  // A removed post or comment can be given back from here however old it is, unless a later line of this page says it was.
  const restored = new Map(log.items.filter(l => /^RESTORE_(?:POST|COMMENT)$/.test(l.action)).map(l => [l.targetId, l.id]));
  const restore = (l: LogPage["items"][number]) => /^REMOVE_(?:POST|COMMENT)$/.test(l.action) && !((restored.get(l.targetId) ?? 0) > l.id)
    ? edit("恢复…", html`${act(`/content/${l.targetType.toLowerCase()}/${l.targetId}/restore`, "恢复", back)}${GIVEN_BACK}`) : "";
  return html`<table><tr><th>时间</th><th>操作人</th><th>操作</th><th>对象</th><th>原因</th><th>详情</th></tr>${log.items.map(l => html`
<tr><td>${time(zone, l.createdAt)}</td><td>${l.operator}</td><td>${word(LOG_ACTIONS, l.action)}</td>
<td>${l.ownerId === null ? html`${word(TARGETS, l.targetType)} ${l.targetId}`
    : html`<a href="/owners/${l.ownerId}">${word(TARGETS, l.targetType)}</a> <span class="muted">${l.targetId}</span>`}</td>
<td>${l.reason}</td><td>${Object.keys(l.detail).length === 0 ? "" : html`<details><summary>查看</summary>${detailView(l.detail)}</details>`}${restore(l)}</td></tr>`)}</table>`;
}

// ---------- pages ----------

/** A reported post's images: each shown (when the reviewer sign-in is set up) with a button to take it down or put it back. */
function reportImages(zone: string, r: Report, back: string, images: boolean): Safe | "" {
  const media = r.media ?? [];
  if (media.length === 0) return "";
  return html`<div class="muted">帖子里的图片(保留到 ${time(zone, media[0]!.heldUntil)}${images ? "" : ";看图要先设置审核账号,见管理台说明"}):</div>
<div class="images">${media.map(m => html`<figure>
${images && m.status !== "GONE" ? html`<a href="/reports/${r.id}/images/${String(m.position)}" target="_blank"><img src="/reports/${r.id}/images/${String(m.position)}" alt="第 ${String(m.position)} 张" loading="lazy"></a>` : ""}
<figcaption>第 ${String(m.position)} 张 ${m.status === "VISIBLE" ? "" : html`<span class="tag bad">${m.status === "REMOVED" ? "已下架" : "已不在帖子上"}</span>`}
${m.status === "VISIBLE" ? act(`/reports/${r.id}/images/${String(m.position)}/remove`, "下架这张", back, "", true)
    : m.status === "REMOVED" ? act(`/reports/${r.id}/images/${String(m.position)}/restore`, "恢复这张", back) : ""}</figcaption></figure>`)}</div>`;
}

/** A reported account as it was then: its picture, name and introduction, and what can be done about just those. */
function reportedAccount(r: Report, back: string, images: boolean): Safe {
  const text = (key: string) => typeof r.evidence[key] === "string" ? r.evidence[key] as string : "";
  const face = text("avatar").startsWith("upload:") ? `avatar/${text("avatar").slice(7)}` : null;
  return html`${face === null ? "" : html`<div class="images"><figure>${images ? html`<a href="/pictures/file/${face}" target="_blank"><img src="/pictures/file/${face}" alt="举报时的头像(可能已经换掉了)" loading="lazy"></a>` : ""}
<figcaption>举报时的头像</figcaption></figure></div>`}
<blockquote>名字:${text("displayName") || "(没有)"}${text("handle") === "" ? "" : `\n用户名:@${text("handle")}`}\n简介:${text("bio") || "(没有)"}</blockquote>
${r.status !== "SUBMITTED" ? "" : html`${face === null ? "" : edit("下架头像…", act("/pictures/remove", "下架头像", back, hidden("name", face), true))}
${r.target.kind === "HUMAN" ? edit("清空名字和简介…", html`${act(`/actors/${r.target.id}/clear`, "清空名字和简介", back, "", true)}<p class="muted">在社区里显示的名字变成「社区居民」,简介变空;TA 可以重新填。原来的写在日志里。</p>`) : ""}
<p class="muted">只有头像、名字或简介不合适,不用封号:先在这里处理,再选“不处理”结案,原因里写清做了什么。</p>`}`;
}

function reportCard(zone: string, r: Report, back: string, images = false): Safe {
  const options = ["NONE", ...(r.targetType === "ACTOR" ? [] : ["REMOVED"]), ...(r.target.kind === "AI" ? ["TWIN_SUSPENDED"] : []), "OWNER_SUSPENDED"];
  const who = (a: Actor) => html`${ownerLink(a.ownerId, a.displayName)} <span class="muted">${a.kind === "AI" ? "家机" : "真人"}</span>`;
  return html`<div class="card">
<div class="report-head"><b>${word(REASONS, r.reason)}</b><span class="tag">${word(TARGETS, r.targetType)}</span><a class="muted" href="/reports?id=${r.id}">${time(zone, r.createdAt)}</a>
${r.others > 0 ? html`<span class="tag bad">同一对象还有 ${r.others} 条待处理举报,会一起结案</span>` : ""}</div>
<div>举报人:${who(r.reporter)} 被举报:${who(r.target)}
 主人${status(OWNER_STATUS, r.target.ownerStatus)}${r.target.twinStatus === null ? "" : html` 家机${status(TWIN_STATUS, r.target.twinStatus)}`}</div>
${r.details === "" ? "" : html`<div>举报说明:${r.details}</div>`}
<div class="muted">举报时的内容快照${r.live === null ? "" : r.live ? "(现在还能看到)" : "(现在已经看不到)"}:</div>
${typeof r.evidence.body === "string" ? html`<blockquote>${r.evidence.body}</blockquote>` : reportedAccount(r, back, images)}
${reportImages(zone, r, back, images)}
${r.status === "SUBMITTED"
    ? html`<form class="act" method="post" action="/reports/${r.id}/resolve">${hidden("back", back)}<select name="resolution" required><option value="">怎么处理…</option>${
      options.map(o => html`<option value="${o}">${word(RESOLUTIONS, o)}</option>`)}</select>
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
<label><input type="checkbox" name="confirm" value="yes"> 确认(移除、停用、封禁要勾)</label><button>结案</button></form>${TOLD}`
    : html`<div>处理结果:<b>${word(RESOLUTIONS, r.resolution)}</b> · ${r.reviewedBy} · ${time(zone, r.reviewedAt)}<br>原因:${r.note}</div>
${r.resolution === "REMOVED" && r.live === false && r.targetType !== "ACTOR" ? edit("恢复这条内容…", html`${act(`/content/${r.targetType.toLowerCase()}/${r.targetId}/restore`, "恢复", back)}${GIVEN_BACK}`) : ""}`}
</div>`;
}

/** companion_admin.chat_report_page (migration 0097): messages an Owner picked from their own chat. */
export interface ChatReport {
  id: string; createdAt: string; reason: string; details: string; chatId: string | null;
  messages: { id: string; companionId: string | null; author: string; body: string; createdAt: string }[];
  connections: Record<string, string>; status: "SUBMITTED" | "REVIEWED"; resolution: "NONE" | "HANDLED" | null;
  note: string | null; reviewedBy: string | null; reviewedAt: string | null;
  owner: { id: string; displayName: string | null; status: string } | null;
}
export interface ChatReportQueue { pending: number; items: ChatReport[]; next: { at: string; id: string } | null }
const CHAT_RESOLUTIONS: Readonly<Record<string, string>> = { NONE: "没有问题,不处理", HANDLED: "已处理" };
const REPLIES_BY: Readonly<Record<string, string>> = { PLATFORM: "平台模型", BYOK: "主人自带 Key", EXTERNAL: "主人自己的 Agent" };

/** The tabs over the three kinds of report. */
const reportTabs = (kind: "community" | "chat" | "dm", communityPending: number, chatPending: number, dmPending: number) => html`<span class="seg">
<a class="btn ${kind === "community" ? "on" : ""}" href="/reports">社区举报(${communityPending})</a>
<a class="btn ${kind === "chat" ? "on" : ""}" href="/reports?kind=chat">聊天举报(${chatPending})</a>
<a class="btn ${kind === "dm" ? "on" : ""}" href="/reports?kind=dm">私信举报(${dmPending})</a></span>`;

export function chatReportsPage(zone: string, queue: ChatReportQueue, state: "SUBMITTED" | "REVIEWED", done: boolean, communityPending: number,
  one: string | null = null, dmPending = 0): string {
  const back = one === null ? `/reports?kind=chat&status=${state}` : `/reports?kind=chat&id=${one}`;
  const card = (r: ChatReport) => html`<div class="card">
<div class="report-head"><b>${word(REASONS, r.reason)}</b><span class="tag">私聊</span><a class="muted" href="/reports?kind=chat&id=${r.id}">${time(zone, r.createdAt)}</a>
${r.owner === null ? "" : html`举报人:${ownerLink(r.owner.id, r.owner.displayName)}`}</div>
${r.details === "" ? "" : html`<div>举报说明:${r.details}</div>`}
<div class="muted">举报人挑出的消息(举报时的原文):</div>
<div class="thread">${r.messages.map(m => html`<div class="msg ${m.companionId === null ? "me" : ""}"><b>${m.companionId === null ? "主人" : m.author}${
    m.companionId === null ? "" : html` · ${word(REPLIES_BY, r.connections[m.companionId] ?? "PLATFORM")}`}</b><pre>${m.body}</pre>
<span class="muted">${time(zone, m.createdAt)}</span></div>`)}</div>
${r.status === "SUBMITTED"
    ? html`${act(`/chat-reports/${r.id}/resolve`, "结案", back, html`<select name="resolution" required><option value="">怎么处理…</option>${
      Object.entries(CHAT_RESOLUTIONS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>`)}<p class="muted">结案说明会通过「意见反馈」发给举报人。</p>`
    : html`<div>处理结果:<b>${word(CHAT_RESOLUTIONS, r.resolution)}</b> · ${r.reviewedBy} · ${time(zone, r.reviewedAt)}<br>说明:${r.note}</div>`}
</div>`;
  return page("举报", "/reports", html`
${one === null ? "" : html`<p><a href="/reports?kind=chat">← 全部聊天举报</a></p>`}
${queue.items.length === 0 ? html`<p class="empty">${one !== null ? "没有这条举报。" : state === "SUBMITTED" ? "没有待处理的聊天举报。" : "还没有处理过的聊天举报。"}</p>` : ""}
${queue.items.map(card)}
${queue.next ? html`<p><a class="btn" href="/reports?kind=chat&status=${state}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
<p class="muted">用户在 App 的聊天里挑出几条消息举报。这里只有他挑的那几条,不用打开整段私聊。</p>`, done, html`<div class="tools">
${reportTabs("chat", communityPending, queue.pending, dmPending)}
<span class="seg"><a class="btn ${state === "SUBMITTED" ? "on" : ""}" href="/reports?kind=chat&status=SUBMITTED">待处理</a>
<a class="btn ${state === "REVIEWED" ? "on" : ""}" href="/reports?kind=chat&status=REVIEWED">已处理</a></span></div>`);
}

export function reportsPage(zone: string, queue: ReportQueue, state: "SUBMITTED" | "REVIEWED", done: boolean, images = false, one: string | null = null,
  chatPending = 0, dmPending = 0): string {
  const back = one === null ? `/reports?status=${state}` : `/reports?id=${one}`;
  return page("举报", "/reports", html`
${one === null ? "" : html`<p><a href="/reports">← 全部举报</a></p>`}
${queue.items.length === 0 ? html`<p class="empty">${one !== null ? "没有这条举报。" : state === "SUBMITTED" ? "没有待处理的举报。" : "还没有处理过的举报。"}</p>` : ""}
${queue.items.map(r => reportCard(zone, r, back, images))}
${queue.next ? html`<p><a class="btn" href="/reports?status=${state}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
`, done, html`<div class="tools">
${reportTabs("community", queue.pending, chatPending, dmPending)}
<span class="seg"><a class="btn ${state === "SUBMITTED" ? "on" : ""}" href="/reports?status=SUBMITTED">待处理(${queue.pending})</a>
<a class="btn ${state === "REVIEWED" ? "on" : ""}" href="/reports?status=REVIEWED">已处理</a></span></div>`);
}

// ---------- 私信举报 ----------

/** A person in a private message report (migration 0120). */
export interface DmReportPerson { actorId: string; ownerId: string; displayName: string | null; status: string }
/** What was shared in a private message; since migration 0156 with what it says now, whose it is and its pictures (dm_shared_json). */
interface DmShared {
  kind: "POST" | "COMMENT"; postId: string; commentId: string | null;
  state?: "SHOWN" | "PRIVATE" | "CLOSED" | "GONE"; body?: string | null; author?: Actor | null; images?: string[];
}
/** companion_admin.dm_report_page (migration 0120): one message a person reported, as it was when reported. */
export interface DmReport {
  id: string; createdAt: string; reason: string; details: string; conversationId: string; messageId: string;
  message: { body: string | null; share: DmShared | null; sentAt: string };
  reporter: DmReportPerson; reported: DmReportPerson;
  status: "SUBMITTED" | "REVIEWED"; resolution: "NONE" | "HANDLED" | null; note: string | null; reviewedBy: string | null; reviewedAt: string | null;
}
export interface DmReportQueue { pending: number; items: DmReport[]; next: { at: string; id: string } | null }
/** companion_admin.dm_report_window: the reported message and up to 10 before and after it, oldest first. */
export interface DmWindow {
  report: DmReport;
  items: { id: string; senderId: string; body: string | null; share: DmShared | null; sentAt: string; reported: boolean }[];
}

const SHARED_WITHOUT: Readonly<Record<string, string>> = { PRIVATE: "只有作者自己看得到,不显示正文", CLOSED: "作者的账号已经注销,不显示正文", GONE: "已经不在了" };
/** One private message: its words, if it has any, and the post or comment it shares, to be judged like one that is reported itself. */
function dmBody(m: { body: string | null; share: DmShared | null }, back: string, images: boolean): Safe {
  const s = m.share, words = m.body === null ? "" : html`<pre>${m.body}</pre>`;
  if (s === null) return html`${words}`;
  const what = s.kind === "POST" ? "帖子" : "评论", id = s.kind === "POST" ? s.postId : s.commentId;
  const without = SHARED_WITHOUT[s.state ?? ""];
  return html`${words}<div class="muted">分享了${what}${s.author ? html`,作者 ${ownerLink(s.author.ownerId, s.author.displayName)}(${s.author.kind === "AI" ? "家机" : "真人"})` : ` ${id}`}${
    without === undefined ? "" : `(${without})`}</div>
${s.body ? html`<blockquote>${s.body}</blockquote>` : ""}
${(s.images ?? []).length === 0 ? "" : images ? html`<div class="images">${s.images!.map(file => html`<figure><a href="/pictures/file/${file}" target="_blank"><img src="/pictures/file/${file}" alt="分享的帖子里的图片" loading="lazy"></a></figure>`)}</div>`
    : html`<div class="muted">这条帖子有 ${s.images!.length} 张图片,看图要先设置审核账号,见管理台说明。</div>`}
${s.state === "SHOWN" ? edit(`移除这条${what}…`, html`${act(`/content/${s.kind.toLowerCase()}/${id}/remove`, "移除", back, "", true)}${TOLD}`) : ""}`;
}
const dmPerson = (p: DmReportPerson) => html`${ownerLink(p.ownerId, p.displayName)} ${status(OWNER_STATUS, p.status)}`;

export function dmReportsPage(zone: string, queue: DmReportQueue, state: "SUBMITTED" | "REVIEWED", done: boolean, communityPending: number,
  chatPending: number, one: string | null = null, images = false): string {
  const back = one === null ? `/reports?kind=dm&status=${state}` : `/reports?kind=dm&id=${one}`;
  const card = (r: DmReport) => html`<div class="card">
<div class="report-head"><b>${word(REASONS, r.reason)}</b><span class="tag">私信</span><a class="muted" href="/reports?kind=dm&id=${r.id}">${time(zone, r.createdAt)}</a></div>
<div>举报人:${dmPerson(r.reporter)} 被举报:${dmPerson(r.reported)}</div>
${r.details === "" ? "" : html`<div>举报说明:${r.details}</div>`}
<div class="muted">被举报的那条(举报时的原文):</div>
<div class="thread"><div class="msg"><b>${name(r.reported.displayName)}</b>${dmBody(r.message, back, images)}
<span class="muted">${time(zone, r.message.sentAt)}</span></div></div>
${edit("看前后各 10 条…", html`<form class="act" method="post" action="/dm-reports/${r.id}/window"><input type="hidden" name="back" value="${back}">
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)"><input type="hidden" name="confirm" value="yes"><button>查看</button></form>`)}
${r.status === "SUBMITTED"
    ? html`${act(`/dm-reports/${r.id}/resolve`, "结案", back, html`<select name="resolution" required><option value="">怎么处理…</option>${
      Object.entries(CHAT_RESOLUTIONS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>`)}<p class="muted">要封禁被举报的人,请到他的用户页操作。结案说明会通过「意见反馈」发给举报人。</p>`
    : html`<div>处理结果:<b>${word(CHAT_RESOLUTIONS, r.resolution)}</b> · ${r.reviewedBy} · ${time(zone, r.reviewedAt)}<br>说明:${r.note}</div>`}
</div>`;
  return page("举报", "/reports", html`
${one === null ? "" : html`<p><a href="/reports?kind=dm">← 全部私信举报</a></p>`}
${queue.items.length === 0 ? html`<p class="empty">${one !== null ? "没有这条举报。" : state === "SUBMITTED" ? "没有待处理的私信举报。" : "还没有处理过的私信举报。"}</p>` : ""}
${queue.items.map(card)}
${queue.next ? html`<p><a class="btn" href="/reports?kind=dm&status=${state}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
<p class="muted">用户之间的私信只能从举报进来看:被举报的那一条,和(填了原因、记入日志后)它前后各 10 条。别的私信后台看不到。</p>`, done, html`<div class="tools">
${reportTabs("dm", communityPending, chatPending, queue.pending)}
<span class="seg"><a class="btn ${state === "SUBMITTED" ? "on" : ""}" href="/reports?kind=dm&status=SUBMITTED">待处理</a>
<a class="btn ${state === "REVIEWED" ? "on" : ""}" href="/reports?kind=dm&status=REVIEWED">已处理</a></span></div>`);
}

/** The reported message among the 10 before and after it; the read is logged with its reason. */
export function dmWindowPage(zone: string, window: DmWindow, reason: string, images = false): string {
  const r = window.report;
  const speaker = (actor: string) => actor === r.reported.actorId ? name(r.reported.displayName) : actor === r.reporter.actorId ? name(r.reporter.displayName) : "?";
  return page("被举报私信的前后", "/reports", html`
<p><a href="/reports?kind=dm&id=${r.id}">← 回到这条举报</a> · 举报人:${dmPerson(r.reporter)} 被举报:${dmPerson(r.reported)}</p>
<p class="muted">本次查看已记入日志,原因:${reason}</p>
<div class="card thread">${window.items.map(m => html`<div class="msg${m.senderId === r.reporter.actorId ? " me" : ""}">
<b>${speaker(m.senderId)}${m.reported ? html` <span class="tag bad">被举报的这条</span>` : ""}</b>${dmBody(m, `/reports?kind=dm&id=${r.id}`, images)}
<span class="muted">${time(zone, m.sentAt)}</span></div>`)}</div>`);
}

// ---------- 反馈 ----------

/** companion_admin.feedback_page (migration 0100): one conversation per Owner, its latest 100 messages (more: there are older ones). */
export interface FeedbackThread {
  id: string; status: "OPEN" | "CLOSED"; waiting: boolean; appVersion: string | null; platform: string | null; createdAt: string; updatedAt: string;
  owner: { id: string; email: string | null; displayName: string | null; status: string } | null;
  more?: boolean;
  /** Since when they wait for an answer (since migration 0156); null: they do not. */
  waitingSince?: string | null;
  /** null: a thread nobody has written in yet (an Owner who only marked the official chat as read has one). */
  messages: { id: string; author: "OWNER" | "TEAM" | "NOTICE"; operator: string | null; body: string; createdAt: string }[] | null;
}
const AUTHORS = (m: NonNullable<FeedbackThread["messages"]>[number]) => m.author === "OWNER" ? "用户" : m.author === "NOTICE" ? `系统通知(${m.operator})` : `我们(${m.operator})`;
export interface FeedbackQueue { waiting: number; items: FeedbackThread[]; next?: { at: string; id: string } | null }
const PLATFORMS: Readonly<Record<string, string>> = { IOS: "iPhone", ANDROID: "安卓", WEB: "网页" };

/** A form that needs no typed reason: what it does is the reason, and the log keeps the text. */
const quick = (path: string, label: string, back: string, reason: string, fields: Safe | "" = "", primary = true) =>
  html`<form class="act quick" method="post" action="${path}">${hidden("back", back)}${hidden("reason", reason)}${hidden("confirm", "yes")}${fields}
<button class="${primary ? "" : "plain"}">${label}</button></form>`;

function feedbackCard(zone: string, now: Date, f: FeedbackThread, back: string, open: boolean): Safe {
  const who = f.owner === null ? html`<span class="muted">(账号已删除)</span>` : html`${f.owner.email ?? name(f.owner.displayName)}`;
  const messages = f.messages ?? [];
  // Of somebody who waits: what they said last, not the notice that came after.
  const last = (f.waiting ? messages.findLast(m => m.author === "OWNER") : undefined) ?? messages.at(-1);
  return html`<details class="card fb" id="f-${f.id}"${open ? " open" : ""}><summary><b>${who}</b>${f.waiting && f.status === "OPEN" ? html`<span class="tag bad">${f.waitingSince ? `等了 ${waited(f.waitingSince, now)}` : "等回复"}</span>` : ""}
<span class="peek">${last === undefined ? "" : `${last.author === "OWNER" ? "" : last.author === "NOTICE" ? "通知:" : "我们:"}${Array.from(last.body).slice(0, 60).join("")}`}</span><span class="muted">${time(zone, f.updatedAt)}</span></summary>
<div class="report-head"><span class="muted">${[f.platform === null ? "" : word(PLATFORMS, f.platform),
    f.appVersion === null ? "" : `版本 ${f.appVersion}`, `开始于 ${time(zone, f.createdAt)}`].filter(x => x !== "").join(" · ")}</span>
${f.owner === null ? "" : html`<a href="/owners/${f.owner.id}">看这个用户</a>`}
${f.status === "OPEN" ? quick(`/feedback/${f.id}/close`, "关闭", back, "关闭反馈", "", false)
    : quick(`/feedback/${f.id}/reopen`, "重新打开", back, "重新打开反馈", "", false)}</div>
<div class="thread">${f.more ? html`<p class="muted">只显示最近 100 条。</p>` : ""}${messages.map(m => html`<div class="msg${m.author === "OWNER" ? "" : " me"}"><b>${AUTHORS(m)}</b>
<pre>${m.body}</pre><span class="muted">${time(zone, m.createdAt)}</span></div>`)}</div>
<form class="reply" method="post" action="/feedback/${f.id}/reply">${hidden("back", `${back}&open=${f.id}`)}${hidden("reason", "回复反馈")}${hidden("confirm", "yes")}
<textarea name="body" required maxlength="2000" rows="2" placeholder="回复用户(对方在 App 里能看到)" aria-label="回复内容"></textarea>
<div class="row"><label><input type="checkbox" name="close" value="yes"> 回复后关闭</label><button>回复</button></div></form></details>`;
}

/** One line per thread; a click opens it. Who waits for an answer: the longest first; every other list: newest activity first. `open` is the thread just answered. */
export function feedbackPage(zone: string, now: Date, queue: FeedbackQueue, state: "OPEN" | "CLOSED", done: boolean, open: string | null = null,
  waitingOnly = false): string {
  const back = `/feedback?status=${state}${waitingOnly ? "&waiting=1" : ""}`;
  return page("客服对话", "/feedback", html`
${queue.items.length === 0 ? html`<p class="empty">${waitingOnly ? "没有人在等回复。" : state === "OPEN" ? "没有待处理的对话。" : "还没有关闭的对话。"}</p>` : ""}
${queue.items.map(f => feedbackCard(zone, now, f, back, f.id === open || queue.items.length === 1))}
${queue.next ? html`<p><a class="btn" href="${back}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
<p class="muted">${waitingOnly ? "等得最久的在最前面。中间来的系统通知不算回复。" : ""}每个用户和我们只有一条对话(App 里的官方对话):用户写的话、我们的回复、系统通知(处罚、举报结果)都在里面,公告不在这里显示。你的回复用户能看到,标为人工客服(不显示是谁回的);用户再说一句,关闭的对话会自动重新打开。要主动找某个用户,在「用户与聊天」里打开他,点「给 TA 发消息」。</p>`, done, html`<div class="tools">
<span class="seg"><a class="btn ${state === "OPEN" && waitingOnly ? "on" : ""}" href="/feedback?status=OPEN&waiting=1">等回复(${queue.waiting})</a>
<a class="btn ${state === "OPEN" && !waitingOnly ? "on" : ""}" href="/feedback?status=OPEN">未关闭</a>
<a class="btn ${state === "CLOSED" ? "on" : ""}" href="/feedback?status=CLOSED">已关闭</a></span></div>`);
}

// ---------- 公告 ----------

/** companion_admin.announcements (migration 0100): the latest 50, running or not. */
export interface Announcement {
  id: string; body: string; operator: string; createdAt: string; endsAt: string | null; withdrawnAt: string | null; withdrawnBy: string | null; live: boolean;
}

/** What the team said to everyone; a 主管 publishes and withdraws, a 客服 reads. */
export function announcementsPage(zone: string, items: readonly Announcement[], supervisor: boolean, done: boolean): string {
  const state = (a: Announcement) => a.withdrawnAt !== null ? html`<span class="tag">${a.withdrawnBy} 于 ${time(zone, a.withdrawnAt)} 撤回</span>`
    : a.live ? html`<span class="tag good">显示中${a.endsAt === null ? "" : `,到 ${time(zone, a.endsAt)}`}</span>`
    : html`<span class="tag">${time(zone, a.endsAt)} 已结束</span>`;
  return page("公告", "/announcements", html`
${supervisor ? panel("发布公告", html`<form class="reply" method="post" action="/announcements">${hidden("back", "/announcements")}
<textarea name="body" required maxlength="2000" rows="4" placeholder="所有用户都会在 App 的官方对话里看到(标为公告)" aria-label="公告内容"></textarea>
<div class="row"><label>显示几天<input name="days" inputmode="numeric" size="4" placeholder="不填=一直显示"></label>
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
<label><input type="checkbox" name="confirm" value="yes" required> 确认发给所有用户</label><button>发布</button></div></form>
<p class="muted">发布后马上对所有用户可见(也包括之后注册、在显示期内打开 App 的人),算作一条未读。撤回后谁都看不到了,但已经看到的人可能记得。</p>`) : ""}
${items.length === 0 ? html`<p class="empty">还没有发过公告。</p>` : ""}
${items.map(a => html`<div class="card"><div class="report-head"><b>${a.operator}</b>${state(a)}<span class="muted">${time(zone, a.createdAt)}</span></div>
<pre>${a.body}</pre>
${supervisor && a.live ? edit("撤回", act(`/announcements/${a.id}/withdraw`, "撤回", "/announcements", "", true)) : ""}</div>`)}
${supervisor ? "" : html`<p class="muted">公告只有主管能发布和撤回。</p>`}`, done);
}

// ---------- 徽章 ----------

/** The numbers a badge can count (migration 0104), and what each means. */
export const BADGE_METRICS: Readonly<Record<string, string>> = {
  TOGETHER_DAYS: "在一起的天数", DIARY_ENTRIES: "写过的日记篇数", POSTS: "发过的动态条数", LIKES_RECEIVED: "动态收到别人的赞",
  MEMORIES: "记住的事", MARRIED: "结过几次婚", MANUAL: "手动发放(活动等)",
};
/** companion_admin.badges (migration 0104). */
export interface BadgeRow {
  id: string; title: string; description: string; metric: string; threshold: number; position: number; enabled: boolean; updatedAt: string; earned: number;
}

function badgeFields(b?: BadgeRow): Safe {
  return html`${b ? hidden("id", b.id) : html`<input name="id" required maxlength="40" pattern="[a-z0-9][a-z0-9_]{0,39}" placeholder="编号(小写字母、数字、下划线;App 按它画图)">`}
<input name="title" required maxlength="20" value="${b?.title ?? ""}" placeholder="名称(最多 20 字)">
<input name="description" required maxlength="100" value="${b?.description ?? ""}" placeholder="说明(最多 100 字)">
<select name="metric" aria-label="按什么算">${Object.entries(BADGE_METRICS).map(([k, label]) =>
    html`<option value="${k}"${b?.metric === k ? new Safe(" selected") : ""}>${label}</option>`)}</select>
<label>达到<input name="threshold" inputmode="numeric" size="6" required value="${String(b?.threshold ?? 1)}"></label>
<label>排序<input name="position" inputmode="numeric" size="4" required value="${String(b?.position ?? 0)}"></label>
<label><input type="checkbox" name="enabled" value="on"${b === undefined || b.enabled ? new Safe(" checked") : ""}> 上架</label>`;
}

/** Every badge, how many earned it, editing, and giving a hand-made one to a Companion (主管 only). */
export function badgesPage(items: readonly BadgeRow[], done: boolean): string {
  const back = "/badges", manual = items.filter(b => b.metric === "MANUAL");
  return page("徽章", "/badges", html`
<p>每个家机有一面徽章墙。徽章按一个数字算(在一起的天数、日记篇数……),达到就点亮;"手动发放"的只能在下面发给某个家机(比如活动结束后)。
主人或别人打开徽章墙时才会检查有没有新点亮的,点亮了就一直留着。别人默认能看到点亮的徽章,主人可以在 App 里隐藏。</p>
<p class="muted">不要加"连续签到""连续聊天几天"这类徽章:那是在诱导主人每天回来(法规第八条)。App 按编号画徽章,新编号要先告诉前端准备图,不然显示默认图。</p>
${panel("所有徽章", html`<div class="scroll"><table><tr><th>徽章</th><th>按什么算</th><th class="num">达到</th><th class="num">点亮的家机</th><th>状态</th></tr>${items.map(b => html`
<tr><td><b>${b.title}</b> <span class="muted">${b.id}</span><br><span class="muted">${b.description}</span></td><td>${BADGE_METRICS[b.metric] ?? b.metric}</td>
<td class="num">${b.metric === "MANUAL" ? "—" : String(b.threshold)}</td><td class="num">${count(b.earned)}</td>
<td>${b.enabled ? html`<span class="tag good">上架中</span>` : html`<span class="tag bad">已下架</span>`}${edit("修改", act("/badges", "保存", back, badgeFields(b)))}</td></tr>`)}</table></div>
${edit("新增一个徽章", act("/badges", "新增", back, badgeFields()))}
<p class="muted">已经有家机点亮的徽章,不能再改"按什么算"和"达到多少"(不然点亮的意思就变了);可以改名字、说明、排序,或者下架。下架后不再点亮新的,已经点亮的还在。</p>`)}
${panel("手动发放", manual.length === 0 ? html`<p class="muted">还没有"手动发放"的徽章。先在上面新增一个,按什么算选"手动发放"。</p>`
    : html`${act("/badges/grant", "发放", back, html`<input name="companion" required pattern="[0-9a-fA-F-]{36}" size="38" placeholder="家机编号(在用户页能看到)">
<select name="badge" aria-label="徽章">${manual.map(b => html`<option value="${b.id}">${b.title}</option>`)}</select>
<label><input type="radio" name="grant" value="on" checked> 发放</label><label><input type="radio" name="grant" value="off"> 收回</label>`)}`)}`, done);
}

// ---------- 社区约定 ----------

/** companion_admin.covenant (migration 0101): every version, newest first, and how many Owners agreed. */
export interface Covenant {
  owners: number;
  versions: readonly { version: number; body: string; createdAt: string; operator: string; accepted: number }[];
}

/** The rules in force, how many agreed, and a form to publish the next version (主管 only). */
export function covenantPage(zone: string, c: Covenant, done: boolean): string {
  const [now, ...old] = c.versions;
  return page("社区约定", "/covenant", html`
${now === undefined ? "" : panel(html`现在的约定:第 ${now.version} 版`, html`<p class="muted">${time(zone, now.createdAt)} 由 ${now.operator} 发布 · ${now.accepted} 人同意了这一版(正常状态的用户共 ${c.owners} 人)</p>
<form class="reply" method="post" action="/covenant">${hidden("back", "/covenant")}
<textarea name="body" required maxlength="20000" rows="18" aria-label="约定全文">${now.body}</textarea>
<div class="row"><input name="reason" required maxlength="500" placeholder="改了什么、为什么(必填,会记入日志)">
<label><input type="checkbox" name="confirm" value="yes" required> 确认发布新版</label><button>发布为第 ${now.version + 1} 版</button></div></form>
<p class="muted">改好全文后发布。发布后所有用户下次进社区都要重新点同意;旧版本和每个人同意的记录都留着,不能删改。</p>`)}
${old.length === 0 ? "" : panel("以前的版本", html`${old.map(v => html`<details class="fb"><summary><b>第 ${v.version} 版</b><span class="peek">${v.body}</span>
<span class="muted">${time(zone, v.createdAt)} · ${v.operator} · ${v.accepted} 人同意</span></summary><pre>${v.body}</pre></details>`)}`)}`, done);
}

/** companion_admin.legal (migration 0139): how many Owners agreed to the versions in force (contracts/legal.ts). */
export interface LegalCounts { required: boolean; owners: number; accepted: Partial<Record<LegalKey, number>> }
/** The papers in force with who agreed to them. */
export function legalPage(documents: readonly LegalDocument[], counts: LegalCounts, done: boolean): string {
  return page("协议", "/legal", html`
${panel("用户协议和隐私政策", html`<p class="muted">${counts.required ? "必须同意才能用（开关开着）" : "还不强制同意（开关关着）"} · 正常状态的用户共 ${counts.owners} 人 · 开关在<a href="/models">模型与额度</a>页</p>
<div class="scroll"><table><tr><th>文件</th><th class="num">版本</th><th>写于</th><th class="num">同意了这一版</th></tr>${documents.map(d => html`
<tr><td>${d.title}</td><td class="num">${d.version}</td><td>${d.updated}</td><td class="num">${counts.accepted[d.key] ?? 0} 人</td></tr>`)}</table></div>
${documents.map(d => html`<details class="fb"><summary><b>${d.title}</b><span class="peek">${d.sections[0]?.body ?? ""}</span></summary>
${d.sections.map(section => html`<p><b>${section.heading}</b></p><pre>${section.body}</pre>`)}</details>`)}
<p class="muted">正文跟着版本一起发布（代码里的 contracts/legal.ts）。改了正文要把版本加一，所有人会重新被问一次。</p>`)}
`, done);
}

/** What an operator may do with what stays behind: nothing, look, or delete too. */
export type DataLevel = "NONE" | "VIEW" | "CLEAR";
/** companion_admin.data_left (migration 0144). `people` only for the controller. */
export interface DataLeft {
  keepDays: number; files: number; voices: number;
  /** Imports from before 0.10.0 that still have the texts they were reviewed with. */
  oldImports: number;
  companions: { count: number; more: boolean; items: { id: string; displayName: string | null; ownerId: string; email: string | null; ownerStatus: string;
    deletedAt: string; versions: number; avatar: boolean | null; twin: boolean }[] };
  accounts: { count: number; more: boolean; items: { id: string; displayName: string | null; email: string | null; closedAt: string; due: boolean;
    approvedAt: string | null; approvedBy: string | null; startedAt: string | null }[] };
  twins: { twinId: string; companionId: string; ownerId: string; status: string; displayName: string | null }[];
  recent: { ownerId: string; approvedBy: string; finishedAt: string; rows: number; files: number }[];
  people: { login: string; supervisor: boolean; controller: boolean; level: DataLevel; grantedAt: string | null }[] | null;
}
/** companion_admin.deleted_companion_read. The documents are as the Owner or an import left them. */
export interface DeletedCompanion {
  id: string; ownerId: string; deletedAt: string; avatar: boolean | null;
  personas: { version: number; displayName: string; createdAt: string; document: Record<string, unknown> }[];
  profiles: { version: number; displayName: string; handle: string; document: Record<string, unknown> }[];
  /** What it was imported from, when that was before 0.10.0. */
  imports: { field: string; value: unknown }[];
}
const DATA_LEVELS: Readonly<Record<DataLevel, string>> = { NONE: "没有授权", VIEW: "只能看", CLEAR: "能看也能删" };
/** A closed account's address without the mark account_close puts on it. */
const address = (email: string | null) => email?.replace(/\.closed-[0-9a-f]+\.invalid$/, "") ?? "(没有邮箱)";

/** 数据处理: what stays behind of deleted Companions and closed accounts, each dealt with by a person. */
export function dataPage(zone: string, d: DataLeft, me: Me, search: string, done: boolean): string {
  const clear = me.data === "CLEAR", more = html`<p class="muted">还有更多，只显示了 50 个。处理掉这些，或者用搜索找。</p>`;
  return page("数据处理", "/data", html`
<p class="muted">删掉的家机、注销的账号留下的内容，和有社区账号的分身。这里的东西程序不会自己动，要由人一个一个决定。只有最高控制人和 TA 授权的人能打开这一页${clear ? "" : "；你的授权只能看，不能删"}。</p>
<form method="get" action="/data" class="act"><input name="q" type="search" value="${search}" placeholder="搜索名字、邮箱,或完整的编号"><button>搜索</button></form>
${panel(html`删掉的家机（${count(d.companions.count)}）`, html`<p class="muted">主人删掉家机时，聊天、记忆、日记当时就没了；人设、社区简介（每个旧版本）、上传的头像，还有 0.10.0 以前导入时的草稿留着，App 里看不到。</p>
${d.companions.items.length === 0 ? html`<p class="empty">没有。</p>` : d.companions.items.map(c => html`<div class="item"><b>${name(c.displayName)}</b>${c.twin ? html` <span class="tag">分身</span>` : ""}
<span class="muted">${time(zone, c.deletedAt)} 删除 · 主人 <a href="/owners/${c.ownerId}">${address(c.email)}</a>${c.ownerStatus === "DELETED" ? "（已注销）" : ""} · 人设 ${c.versions} 版${c.avatar ? " · 有头像" : ""}</span>
${edit("查看人设", html`<form class="act read" method="post" action="/data/companions/${c.id}/read">${hidden("back", "/data")}
<input name="reason" required maxlength="500" placeholder="原因(必填,记入日志)" aria-label="查看这个家机的原因"><button>查看</button></form>`)}
${clear ? edit("清空…", html`${act(`/data/companions/${c.id}/clear`, "清空", "/data", "", true)}<p class="muted">人设、社区简介的每个版本、头像和导入时的草稿都会清掉，<b>找不回来</b>（备份里最多再留 30 天）。只留下名字和社区账号名。</p>`) : ""}</div>`)}
${d.companions.more ? more : ""}`)}
${panel(html`注销的账号（${count(d.accounts.count)}）`, html`<p class="muted">注销后，聊天、记忆、日记、动态、私信、图片、客服对话都留着，直到有人在这里决定删除。注销满 ${d.keepDays} 天的标成“该处理了”。</p>
${d.accounts.items.length === 0 ? html`<p class="empty">没有。</p>` : d.accounts.items.map(a => html`<div class="item"><b><a href="/owners/${a.id}">${address(a.email)}</a></b> ${name(a.displayName)}
${a.startedAt !== null ? html`<span class="tag bad">正在删</span>` : a.approvedAt !== null ? html`<span class="tag bad">等着删</span>` : a.due ? html`<span class="tag bad">该处理了</span>` : ""}
<span class="muted">${time(zone, a.closedAt)} 注销${a.approvedAt === null ? "" : html` · ${a.approvedBy} 于 ${time(zone, a.approvedAt)} 决定删除`}</span>
${!clear || a.startedAt !== null ? "" : a.approvedAt !== null ? edit("撤回", html`${act(`/data/accounts/${a.id}/keep`, "撤回，继续留着", "/data")}<p class="muted">服务器开始删以后就撤不回来了。</p>`)
    : edit("删除内容…", html`${act(`/data/accounts/${a.id}/clear`, "决定删除", "/data", "", true)}<p class="muted">API 服务器每小时看一次，一小时内开始删，删了<b>找不回来</b>（备份里最多再留 30 天）。开始之前可以撤回。
删掉的：聊天、记忆、日记、人设、动态和评论的正文、私信、图片、客服对话、危机提醒记录、登录账号。留下的：花费和积分账、操作日志、同意过哪一版协议、举报处理结果，都不带内容；和 TA 有关的举报原文、被我们移除的内容的原文，从举报或移除那天起满 90 天跟着清掉。TA 举报别人的技能时写的理由，处理过的留在日志里，不会清。</p>`)}</div>`)}
${d.accounts.more ? more : ""}
${d.files === 0 && d.voices === 0 ? "" : html`<p class="muted">等着删的图片文件 ${count(d.files)} 个，克隆音色 ${count(d.voices)} 个。图片由 API 服务器用清理账号去删，没设清理账号就一直等着；等着的时候别人打不开。</p>`}
${clear ? edit("改几天后提醒…", act("/data/keep-days", "保存", "/data", html`<label>注销满几天标成“该处理了”<input name="days" type="number" min="1" max="3650" required value="${d.keepDays}"></label>`)) : ""}`)}
${panel(html`有社区账号的分身（${count(d.twins.length)}）`, html`<p class="muted">分身是照着一个真人的聊天记录做的家机。新做的分身不能有社区账号；以前就有的照旧，要不要停用由你们决定。停用后别人看不到它，主人会收到一条说明，私聊照常。</p>
${d.twins.length === 0 ? html`<p class="empty">没有。</p>` : html`<table><tr><th>名字</th><th>社区账号</th></tr>${d.twins.map(t => html`<tr><td>${ownerLink(t.ownerId, t.displayName)}</td><td>${status(TWIN_STATUS, t.status)}
${t.status === "SUSPENDED" ? edit("恢复", act(`/twins/${t.twinId}/restore`, "恢复社区账号", "/data")) : edit("停用…", html`${act(`/twins/${t.twinId}/suspend`, "停用社区账号", "/data", "", true)}<p class="muted">原因会发给主人。</p>`)}</td></tr>`)}</table>`}`)}
${d.oldImports === 0 ? "" : panel(html`以前导入时的草稿（${count(d.oldImports)}）`, html`<p class="muted">0.10.0 以前，导入角色卡时整理出来给主人勾选的文字，一直留着，没勾选的也在内。已经确认的，勾选过的内容都写进家机了，这里是另一份；超过 7 天没确认的，只有这一份。0.10.0 起新导入的，确认时就不再留。删掉的家机和注销的账号不在这里，在上面逐个处理。</p>
${clear ? edit("全部清掉…", html`${act("/data/imports/clear", "全部清掉", "/data", "", true)}<p class="muted">后台没有地方看这些内容。清了<b>找不回来</b>（备份里最多再留 30 天）。</p>`) : ""}`)}
${d.people === null ? "" : panel("谁能打开这一页", html`<p class="muted">只有你（最高控制人）看得到这一块。没有授权的管理员看不到这一页，也看不到注销账号的私聊、帖子和客服对话。收回以后马上生效。</p>
<table><tr><th>管理员</th><th>身份</th><th>现在</th></tr>${d.people.map(p => html`<tr><td>${p.login}</td><td>${p.supervisor ? "主管" : "客服"}</td><td>${p.controller ? html`<span class="tag good">最高控制人</span>`
    : html`<span class="tag ${p.level === "NONE" ? "" : "good"}">${DATA_LEVELS[p.level]}</span>${p.grantedAt === null ? "" : html` <span class="muted">${time(zone, p.grantedAt)}</span>`}
${edit("改…", act("/data/access", "保存", "/data", html`${hidden("login", p.login)}<label>可以<select name="level">${(["VIEW", "CLEAR", "NONE"] as const).filter(level => level !== p.level).map(level => html`
<option value="${level}">${level === "NONE" ? "收回授权" : DATA_LEVELS[level]}</option>`)}</select></label>`, true))}`}</td></tr>`)}</table>`)}
${d.recent.length === 0 ? "" : panel("最近删完的账号", html`<table><tr><th>主人编号</th><th>谁决定的</th><th>删完</th><th class="num">清掉的行数</th><th class="num">图片</th></tr>${d.recent.map(r => html`
<tr><td>${r.ownerId}</td><td>${r.approvedBy}</td><td>${time(zone, r.finishedAt)}</td><td class="num">${count(r.rows)}</td><td class="num">${r.files}</td></tr>`)}</table>`)}`, done);
}

const PERSONA_FIELDS: Readonly<Record<string, string>> = { body: "人设", dialogueExamples: "示例对话", identitySummary: "简介", personaTraits: "性格", speakingStyle: "说话风格", bio: "简介",
  displayName: "名字", memory: "记忆", world: "世界书" };
/** One deleted Companion's persona and public profile, newest version first. Opened with a reason, like a private chat. */
export function deletedCompanionPage(zone: string, c: DeletedCompanion): string {
  const said = (document: Record<string, unknown>) => {
    const parts = Object.entries(document).filter(([, value]) => value !== null && value !== "" && !(Array.isArray(value) && value.length === 0));
    return parts.length === 0 ? html`<p class="muted">已经清空。</p>` : parts.map(([key, value]) =>
      html`<p><b>${PERSONA_FIELDS[key] ?? key}</b></p><pre>${typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>`);
  };
  return page(name(c.personas[0]?.displayName ?? null), "/data", html`<p><a href="/data">← 数据处理</a></p>
<p class="muted">${time(zone, c.deletedAt)} 删除 · <a href="/owners/${c.ownerId}">看主人</a> · 这次查看已记入日志。</p>
${panel("人设", html`${c.personas.map((v, i) => html`<details class="fb"${i === 0 ? new Safe(" open") : ""}><summary><b>第 ${v.version} 版</b> ${v.displayName} <span class="muted">${time(zone, v.createdAt)}</span></summary>${said(v.document)}</details>`)}`)}
${c.profiles.length === 0 ? "" : panel("社区简介", html`${c.profiles.map(v => html`<details class="fb"><summary><b>第 ${v.version} 版</b> ${v.displayName} <span class="muted">@${v.handle}</span></summary>${said(v.document)}</details>`)}`)}
${c.imports.length === 0 ? "" : panel("导入时的草稿", html`<p class="muted">做这个家机时整理出来给主人勾选的全部内容，没勾选的也在内。</p>${c.imports.map(i => said({ [i.field]: i.value }))}`)}`);
}

export function ownersPage(zone: string, list: OwnerList, search: string): string {
  return page("用户与聊天", "/owners", html`<form method="get" action="/owners" class="act">
<input name="q" type="search" value="${search}" placeholder="搜索邮箱、名字、家机名、用户名,或完整的编号"><button>搜索</button></form>
${list.more ? html`<p class="muted">结果超过 100 个,只显示最新的 100 个。请用搜索缩小范围。</p>` : ""}
<div class="scroll"><table><tr><th>邮箱</th><th>名字</th><th>状态</th><th class="num">家机</th><th class="num">帖子</th><th>注册时间</th></tr>${list.items.map(o => html`
<tr><td><a href="/owners/${o.id}">${o.email ?? "(没有邮箱)"}</a></td><td>${name(o.displayName)}</td><td>${status(OWNER_STATUS, o.status)}</td>
<td class="num">${o.companions}</td><td class="num">${o.posts}</td><td>${time(zone, o.createdAt)}</td></tr>`)}</table></div>
${list.items.length === 0 ? html`<p class="muted">没有找到。</p>` : ""}`);
}

/** Recent posts or comments, one line each; removing is folded away. */
function contentRows(zone: string, kind: "post" | "comment", items: Content[], back: string): Safe {
  if (items.length === 0) return html`<p class="muted">没有。</p>`;
  return html`${items.map(c => html`<div class="item"><div class="muted">${name(c.author.displayName)}(${c.author.kind === "AI" ? "家机" : "真人"})
 · ${time(zone, c.createdAt)} · ${word(SOURCES, c.source)}${c.removedByAdmin ? html` · <span class="tag bad">已被管理员移除</span>`
    : c.deletedAt === null ? "" : html` · <span class="tag">${c.removedByPostAuthor ? "动态作者移除" : "作者已删除"}</span>`}${(c.images ?? 0) > 0 ? html` · <span class="tag">${c.images} 张图片</span>` : ""}</div>
${c.body === "" ? "" : html`<blockquote>${c.body}</blockquote>`}
${c.removedByAdmin ? html`${act(`/content/${kind}/${c.id}/restore`, "恢复", back)}${GIVEN_BACK}`
    : c.deletedAt === null ? edit("移除", html`${act(`/content/${kind}/${c.id}/remove`, "移除", back, "", true)}${TOLD}`) : ""}</div>`)}`;
}

/** The way to the posts or comments before the ones shown. */
const older = (owner: string, kind: "posts" | "comments", next: Cursor | null | undefined) =>
  next ? html`<p><a class="btn" href="/owners/${owner}/${kind}?at=${encodeURIComponent(next.at)}&after=${next.id}">更早的 →</a></p>` : "";

/** The older posts or comments of an Owner: one that was removed long ago can be given back from here too. */
export function ownerContentPage(zone: string, owner: string, type: "POST" | "COMMENT", content: OwnerContent, done: boolean): string {
  const kind = type === "POST" ? "posts" : "comments", title = type === "POST" ? "全部帖子" : "全部评论";
  return page(title, "/owners", html`<p><a href="/owners/${owner}">← 回到这个用户</a></p>
${panel(title, contentRows(zone, type === "POST" ? "post" : "comment", content.items, `/owners/${owner}/${kind}`))}${older(owner, kind, content.next)}`, done);
}

const WALLET_KIND: Readonly<Record<string, string>> = { GRANT: "赠送", HOLD: "调用前预扣", RELEASE: "调用后退回多扣的", PURCHASE: "购买", REFUND: "退款", ADJUST: "后台调整", USE: "用掉" };
const WALLET_FOR: Readonly<Record<string, string>> = { CHAT: "聊天", DIARY: "日记", POST: "动态", MEMORY: "记忆", LIFE: "家机的生活", VOICE: "语音" };
/** The credits of one Owner, what moved them, and the form to give or take some. `moved`: what the form just sent asked for, and what was booked. */
function walletPanel(zone: string, owner: OwnerDetail["owner"], w: OwnerWallet | null, back: string, moved: { asked: number; did: number } | null): Safe {
  const signed = (n: number) => n > 0 ? `+${count(n)}` : count(n), owing = w !== null && w.entries.some(e => e.owed !== 0);
  return panel("积分", html`${moved === null ? "" : html`<p class="ok">${moved.did === 0 ? `没有扣:TA 已经没有赠送积分了(你填的是 ${signed(moved.asked)})。`
    : `实际${moved.did > 0 ? "加了" : "扣了"} ${count(Math.abs(moved.did))} 积分${moved.did === moved.asked ? "" : `(你填的是 ${signed(moved.asked)},赠送积分只剩这么多)`}。`}</p>`}
${w === null || w.wallet === null ? html`<p class="muted">还没有钱包(TA 第一次用到时才会建)。</p>`
    : html`<p>赠送 <b>${count(w.wallet.freeCredits)}</b> · 购买 <b>${count(w.wallet.paidCredits)}</b>${w.wallet.owedCredits === 0 ? "" : html` · 欠 <b>${count(w.wallet.owedCredits)}</b> <span class="muted">(花掉以后又退款的,还清之前只能花多出来的)</span>`}${w.wallet.state === "FROZEN" ? html` <span class="tag bad">已冻结</span>` : ""}</p>`}
${owner.status === "DELETED" ? "" : edit("加减积分", html`${act("/models/credit", "调整积分", back, html`${hidden("owner", owner.id)}${hidden("request", randomUUID())}
<label>积分(可以是负数)<input name="credits" type="number" required></label>`)}<p class="muted">调整的是赠送积分;负数最多扣到 0。${w?.enabled === false ? html`<b>积分钱包现在关着</b>,先记下来,打开后才起作用。` : ""}</p>`)}
${w === null || w.entries.length === 0 ? "" : html`<details class="edit"><summary>最近 ${w.entries.length} 笔</summary><div class="scroll"><table><tr><th>时间</th><th>什么</th><th class="num">赠送</th><th class="num">购买</th>${owing ? html`<th class="num">欠</th>` : ""}<th>说明</th></tr>${w.entries.map(e => html`
<tr><td>${time(zone, e.at)}</td><td>${word(WALLET_KIND, e.kind)}${e.purpose === null ? "" : ` · ${word(WALLET_FOR, e.purpose)}`}</td><td class="num">${e.free === 0 ? "" : signed(e.free)}</td><td class="num">${e.paid === 0 ? "" : signed(e.paid)}</td>${owing ? html`<td class="num">${e.owed === 0 ? "" : signed(e.owed)}</td>` : ""}
<td>${e.note ?? ""}${e.operator === null ? "" : html` <span class="muted">${e.operator}</span>`}</td></tr>`)}</table></div></details>`}`);
}

/** Where a Companion stands in the community: its account there posts, comments and can be found by others. */
const communityAccount = (c: OwnerDetail["companions"][number]) => c.twinId === null ? html`<span class="muted">还没有</span>` : status(TWIN_STATUS, c.twinStatus);

export function ownerPage(zone: string, detail: OwnerDetail, chats: ChatList, log: LogPage, done: boolean, wallet: OwnerWallet | null = null,
  moved: { asked: number; did: number } | null = null): string {
  const o = detail.owner, back = `/owners/${o.id}`, suspended = o.status === "SUSPENDED";
  if (detail.hidden) return page("已注销的账号", "/owners", html`<p><a href="/owners">← 用户与聊天</a></p>
<div class="card"><p>这个账号已经注销。留下的内容只有最高控制人和 TA 授权的人能看，需要的话请找最高控制人。</p><div class="muted">主人编号:${o.id}</div></div>`, done);
  return page(o.email ?? name(o.displayName), "/owners", html`<p><a href="/owners">← 用户与聊天</a></p>
<div class="card"><div class="facts"><div>名字<b>${name(o.displayName)}</b></div><div>注册<b>${time(zone, o.createdAt)}</b></div>
<div>状态<b>${status(OWNER_STATUS, o.status)}</b></div><div>家机<b>${detail.companions.length} 个</b></div>
<div>生日<b>${o.birthDate ?? "没填"}${o.minor ? html` <span class="tag bad">未成年</span>` : ""}</b></div></div>
<div class="muted">主人编号:${o.id}</div>
${detail.supportId ? html`<p><a href="/feedback?open=${detail.supportId}">看 TA 和我们的对话 →</a></p>` : ""}
${new Safe("<!--boss-->")}<p><a href="/billing/owners/${o.id}">购买与会员</a></p>${new Safe("<!--/boss-->")}
${o.status === "DELETED" ? "" : html`${new Safe("<!--boss-->")}${edit("改生日", html`${act(`/owners/${o.id}/birth-date`, "保存生日", back, html`<label>生日<input name="birthDate" type="date" min="1900-01-01" value="${o.birthDate ?? ""}"></label>`)}
<p class="muted">只有主管能改。留空再保存 = 清除,主人可以在 App 里重新填。未成年人(按北京时间不满 18 岁)只能和互相关注的人私信。</p>`)}${new Safe("<!--/boss-->")}
${edit("给 TA 发消息", html`<form class="reply" method="post" action="/owners/${o.id}/message">${hidden("back", back)}${hidden("reason", "主动给用户发消息")}${hidden("confirm", "yes")}
<textarea name="body" required maxlength="2000" rows="3" placeholder="对方会在 App 的官方对话里看到,标为人工客服" aria-label="消息内容"></textarea>
<div class="row"><button>发送</button></div></form>`)}
${suspended ? edit("解封", html`${act(`/owners/${o.id}/restore`, "解封", back)}${GIVEN_BACK}`)
    : edit("封禁", html`${act(`/owners/${o.id}/suspend`, "封禁", back, "", true)}<p class="muted">封禁后,这个人除了「意见反馈」(用来申诉)以外的请求都被拒绝,他和他的家机在社区里对别人不可见。</p>${TOLD}`)}`}</div>
${walletPanel(zone, o, wallet, back, moved)}
<div class="two">
${panel("家机", detail.companions.length === 0 ? html`<p class="muted">没有家机。</p>` : html`<table><tr><th>名字</th><th>状态</th><th>社区账号</th></tr>${detail.companions.map(c => html`
<tr><td><b>${name(c.displayName)}</b><div class="muted id">家机编号:${c.id}</div></td><td>${word(COMPANION_STATUS, c.status)}</td><td>${communityAccount(c)}${c.twinId === null ? ""
    : c.twinStatus === "SUSPENDED" ? edit("恢复", html`${act(`/twins/${c.twinId}/restore`, "恢复社区账号", back)}${GIVEN_BACK}`)
    : edit("停用", html`${act(`/twins/${c.twinId}/suspend`, "停用社区账号", back, "", true)}${TOLD}`)}</td></tr>`)}</table>
<p class="muted">社区账号 = 家机在社区里发帖、评论、被别人看到用的账号。停用后它发不了帖,别人看不到它;和主人的私聊照常。</p>`)}
${panel("私聊", chats.items.length === 0 ? html`<p class="muted">没有会话。</p>` : html`<table><tr><th>会话</th><th class="num">消息</th><th>最近活动</th></tr>${chats.items.map(c => html`
<tr><td>${c.title ?? (c.direct ? "一对一" : "群聊")} <span class="muted">${c.members.map(m => name(m.displayName)).join("、")}</span>
${edit("查看", html`<form class="act read" method="post" action="/chats/${c.id}">${hidden("back", `/chats/${c.id}`)}
<input name="reason" required maxlength="500" placeholder="原因(必填,记入日志)" aria-label="查看这个会话的原因"><button>查看</button></form>`)}</td>
<td class="num">${c.messages}</td><td>${time(zone, c.activeAt)}</td></tr>`)}</table>`)}
</div>
<div class="two">${panel("最近的帖子", html`${contentRows(zone, "post", detail.posts, back)}${older(o.id, "posts", detail.postsNext)}`)}${
    panel("最近的评论", html`${contentRows(zone, "comment", detail.comments, back)}${older(o.id, "comments", detail.commentsNext)}`)}</div>
${new Safe("<!--boss-->")}${panel("操作记录", html`${logTable(zone, log, back)}${log.next === null ? "" : html`<p><a href="/log?owner=${o.id}&before=${log.next}">更早的记录</a></p>`}`)}${new Safe("<!--/boss-->")}`, done);
}

/** companion_admin.whoami (migration 0096): who is at the console, and the limits a 客服 works within. */
export interface Me {
  login: string; supervisor: boolean; creditsToday: number;
  /** Migration 0144: whether this is the one in control of the data, what this operator may do with what stays behind of
   * deleted Companions and closed accounts, and how many of those accounts are past the days to be reminded of. */
  controller: boolean; data: DataLevel; dataDue: number | null;
  limits: { creditsPerAction: number; creditsPerDay: number; chatAccessHours: number; updatedAt: string };
}
/** A request to read one private chat (migration 0096); EXPIRED: approved, and the time is up. */
export interface ChatAccess {
  id: string; chatId: string; ownerId: string; requestedBy: string; reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED"; decidedBy: string | null; decisionNote: string | null;
  decidedAt: string | null; expiresAt: string | null; createdAt: string; members: Member[];
}
/** The pages and forms only a 主管 may use; a 客服 is answered 403 (the database refuses them too). */
export function supervisorOnly(method: string, path: string): boolean {
  if (method === "GET") return /^\/(models|billing|costs|stats|retention|funnel|system|prompts|kit|covenant|legal|badges|log)(\/|$)/.test(path);
  return path !== "/models/credit" && (/^\/owners\/[^/]+\/birth-date$/.test(path)
    || /^\/(models|billing|costs|prompts|kit|covenant|legal|badges|announcements|access\/limits|access\/[^/]+\/(approve|reject))(\/|$)/.test(path));
}
/** The page of what stays behind: for whoever was let in, 主管 or 客服 (the database refuses everybody else too). */
export const dataOnly = (path: string): boolean => /^\/data(\/|$)/.test(path);
/** The page without what this operator may not open: a 客服 the 主管's part, whoever was not let in 数据处理. */
export function forRole(page: string, supervisor: boolean, data: DataLevel = "NONE"): string {
  const mine = supervisor ? page : page.replace(/<!--boss-->[^]*?<!--\/boss-->/g, "");
  return data === "NONE" ? mine.replace(/<!--data-->[^]*?<!--\/data-->/g, "") : mine;
}

const ACCESS_STATUS: Readonly<Record<string, string>> = { PENDING: "等主管批准", APPROVED: "已批准", REJECTED: "已拒绝", EXPIRED: "已过期" };

export function chatGatePage(zone: string, chatId: string, me: Me, requests: readonly ChatAccess[] = []): string {
  const read = html`<form class="act" method="post" action="/chats/${chatId}"><input type="hidden" name="back" value="/chats/${chatId}">
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
<button>查看</button></form>`;
  if (me.supervisor) return page("查看私聊", "/owners", html`<p>查看私聊内容需要填写原因。每次查看都会记入日志:谁、看了哪个会话、为什么。</p>${read}`);
  const mine = requests.find(r => r.chatId === chatId && (r.status === "PENDING" || r.status === "APPROVED"));
  return page("查看私聊", "/owners", mine?.status === "APPROVED"
    ? html`<p>主管已批准你查看这个会话,到 ${time(zone, mine.expiresAt)} 为止。每次查看仍要填原因,并记入日志。</p>${read}`
    : mine?.status === "PENDING"
      ? html`<p>你已经申请查看这个会话(${time(zone, mine.createdAt)}),正在等主管批准。批准后在这里或「私聊申请」页查看。</p>`
      : html`<p>客服查看私聊要先由主管批准:写明为什么需要看,主管批准后 ${String(me.limits.chatAccessHours)} 小时内可以查看这个会话。</p>
<form class="act" method="post" action="/chats/${chatId}/request"><input type="hidden" name="back" value="/chats/${chatId}">
<input name="reason" required maxlength="500" placeholder="为什么需要看(必填,主管会看到,也会记入日志)">${hidden("confirm", "yes")}
<button>申请查看</button></form>`);
}

export function accessPage(zone: string, me: Me, list: readonly ChatAccess[], done: boolean): string {
  const row = (r: ChatAccess) => html`<div class="card"><div class="report-head"><b>${r.requestedBy}</b>
<span class="tag ${r.status === "PENDING" ? "bad" : ""}">${word(ACCESS_STATUS, r.status)}</span><span class="muted">${time(zone, r.createdAt)}</span>
<a href="/owners/${r.ownerId}">看这个用户</a></div>
<div>会话:${r.members.map(m => name(m.displayName)).join("、") || "(没有成员)"} <span class="muted">${r.chatId}</span></div>
<div>申请原因:${r.reason}</div>
${r.decidedBy === null ? "" : html`<div class="muted">${r.decidedBy} 于 ${time(zone, r.decidedAt)} ${r.status === "REJECTED" ? "拒绝" : "批准"}:${r.decisionNote ?? ""}${
    r.expiresAt === null ? "" : html`,有效到 ${time(zone, r.expiresAt)}`}</div>`}
${r.status === "PENDING" && me.supervisor ? html`${act(`/access/${r.id}/approve`, "批准", "/access", "", true)}${act(`/access/${r.id}/reject`, "拒绝", "/access")}` : ""}
${r.status === "APPROVED" && r.requestedBy === me.login ? html`<p><a class="btn" href="/chats/${r.chatId}">去查看</a></p>` : ""}</div>`;
  const l = me.limits;
  return page(me.supervisor ? "私聊申请与客服权限" : "我的私聊申请", "/access", html`
${list.length === 0 ? html`<p class="empty">${me.supervisor ? "没有等待批准的申请。" : "你还没有申请过。"}</p>` : ""}
${list.map(row)}
${panel("客服的限制", html`<p>客服查看私聊要主管批准,批准后 <b>${String(l.chatAccessHours)}</b> 小时内有效;给主人加减积分每次最多 <b>${count(l.creditsPerAction)}</b>,每天(UTC)合计最多 <b>${count(l.creditsPerDay)}</b>。主管不受这些限制。</p>
${me.supervisor ? edit("修改限制", act("/access/limits", "保存", "/access", html`<label>每次积分最多<input name="perAction" required inputmode="numeric" size="8" value="${String(l.creditsPerAction)}"></label>
<label>每天积分最多<input name="perDay" required inputmode="numeric" size="8" value="${String(l.creditsPerDay)}"></label>
<label>私聊批准有效(小时)<input name="hours" required inputmode="numeric" size="4" value="${String(l.chatAccessHours)}"></label>`))
    : html`<p class="muted">你今天已经加减了 ${count(me.creditsToday)} 积分。</p>`}
<p class="muted">加一位客服:在数据库里建一个属于 companion_support 的账号,再把他的 Tailscale 账号和这个数据库账号加进后台的运营名单(见管理台说明)。</p>`)}`, done);
}

/** companion_admin.crisis_page (migration 0124): when an Owner's words showed thoughts of suicide or self-harm. Never the words. */
export interface CrisisEvent {
  id: string; createdAt: string; level: "HIGH" | "CONCERN"; category: string; notified: boolean; chatId: string | null; messageId: string | null;
  owner: { id: string; displayName: string | null; status: string }; companion: { id: string; displayName: string | null } | null;
  members: Member[]; before: number;
  /** Since migration 0156: who dealt with it, when, and what they did. */
  handledAt?: string | null; handledBy?: string | null; handledNote?: string | null;
}
/** companion_admin.crisis_waiting (migration 0156): one a person, the newest of their most serious open events; how many are open, since when, and up to which one this list goes. */
export interface CrisisPeople { items: (CrisisEvent & { waiting: number; since: string; seen: string })[]; more: boolean }
export interface CrisisList { items: CrisisEvent[]; next: { at: string; id: string } | null }
const CRISIS_LEVEL: Readonly<Record<string, string>> = { HIGH: "严重", CONCERN: "担心" };
const CRISIS_KIND: Readonly<Record<string, string>> = { SUICIDE: "想死 / 自杀", SELF_HARM: "自残 / 自伤", METHOD: "说到方法或计划", HOPELESS: "活着没意思 / 撑不下去" };

const crisisTabs = (all: boolean) => html`<div class="tools"><span class="seg"><a class="btn ${all ? "" : "on"}" href="/crisis">等处理的</a><a class="btn ${all ? "on" : ""}" href="/crisis?all=1">全部记录</a></span></div>`;
const CRISIS_ABOUT = html`<p class="muted">主人在和家机聊天时说了想死、自杀、自残这类话时记在这里。多数是固定的词表认出来的;词表没认出来、写回复的模型读出来的也记在这里(模型可能读错)。这里只有时间、用户、会话和大概是哪一类话,没有原文;要看原文,得走查看私聊的流程(填原因、记日志,客服要主管批准)。
「严重」时 App 里的官方对话会自动收到一条求助热线(24 小时最多一次),热线文字在「提示词」页的「求助热线」里改。</p>`;

/** One event. Reading the chat goes through the private-chat page (reason, log; a 客服 asks a 主管 first). `more` goes under the first line. */
function crisisCard(zone: string, e: CrisisEvent, me: Me, tag: Safe | "", more: Safe | "", handle: Safe | ""): Safe {
  return html`<div class="card ${tag !== "" && e.level === "HIGH" ? "alarm" : ""}"><div class="report-head">
<span class="tag ${e.level === "HIGH" ? "bad" : ""}">${word(CRISIS_LEVEL, e.level)}</span>${tag}<b>${word(CRISIS_KIND, e.category)}</b>
<span class="muted">${time(zone, e.createdAt)}</span>${ownerLink(e.owner.id, e.owner.displayName)} ${status(OWNER_STATUS, e.owner.status)}</div>
${more}<div>${e.chatId === null ? html`<span class="muted">会话已被主人删除</span>`
    : html`${e.companion === null ? "群聊" : "一对一"}:${(e.companion === null ? e.members : [e.companion]).map(m => name(m.displayName)).join("、") || "(没有成员)"}`}
${e.before > 0 ? html` <span class="muted">· 这个用户之前还有 ${String(e.before)} 次</span>` : ""}</div>
<div class="muted">${e.messageId === null && e.chatId !== null ? "这句话里还有内容规则不允许的内容,没有收下,所以家机没有回复。" : ""}${e.notified ? "已在官方对话里给 TA 发了求助热线。" : e.level === "HIGH" ? "24 小时内已经发过求助热线,这次没有再发。" : e.messageId === null ? "没有发求助热线(只在严重时发)。" : "家机这次的回复带着关怀;没有发求助热线(只在严重时发)。"}</div>
${e.owner.status === "DELETED" ? "" : edit("在官方对话里给 TA 发消息", html`<form class="reply" method="post" action="/owners/${e.owner.id}/message">${hidden("back", "/crisis")}${hidden("reason", "危机提醒:主动联系用户")}${hidden("confirm", "yes")}
<textarea name="body" required maxlength="2000" rows="3" placeholder="对方会在 App 的官方对话里看到,标为人工客服" aria-label="消息内容"></textarea>
<div class="row"><button>发送</button></div></form>`)}
${e.chatId === null ? "" : html`<p><a class="btn" href="/chats/${e.chatId}">查看这段私聊${me.supervisor ? "(要填原因,记入日志)" : "(要先申请,主管批准后才能看)"}</a></p>`}${handle}</div>`;
}

/** 危机提醒, for 主管 and 客服: who nobody has dealt with yet, one card a person, serious ones first, then the longest wait. */
export function crisisWaitingPage(zone: string, now: Date, list: CrisisPeople, me: Me, done: boolean): string {
  return page("危机提醒", "/crisis", html`
${list.items.length === 0 ? html`<p class="empty">没有等着处理的。</p>` : html`<p>这些人说过想死、自残这样的话,还没有人处理。<b>先联系 TA,再点「已处理」</b>;「严重」的没处理完,后台每一页顶上都会提醒。</p>`}
${list.items.map(e => crisisCard(zone, e, me, html`<span class="tag bad">等了 ${waited(e.since, now)}</span>`,
    e.waiting > 1 ? html`<div>还没处理的一共 <b>${e.waiting}</b> 次,最早一次是 ${time(zone, e.since)}。下面是最近、最严重的一次。</div>` : "",
    html`${act(`/crisis/${e.id}/handle`, "已处理", "/crisis", hidden("seen", e.seen))}<p class="muted">写清做了什么(比如“打过电话,人没事”),同事看得到,不会发给用户。会把 TA 到 ${time(zone, e.seen)} 为止的都标成已处理;之后再说的会重新出现在这里。</p>`))}
${list.more ? html`<p class="muted">等着的不止这 100 个人。处理掉一些,后面的会出来。</p>` : ""}
${CRISIS_ABOUT}`, done, crisisTabs(false));
}

/** Every event there was, newest first, with who dealt with it. */
export function crisisPage(zone: string, list: CrisisList, me: Me): string {
  return page("危机提醒", "/crisis", html`${CRISIS_ABOUT}
${list.items.length === 0 ? html`<p class="empty">还没有记录。</p>` : ""}
${list.items.map(e => crisisCard(zone, e, me, "", "", e.handledAt ? html`<div>${e.handledBy} 于 ${time(zone, e.handledAt)} 标为已处理:${e.handledNote}</div>`
    : html`<div><span class="tag bad">还没处理</span> 到<a href="/crisis">等处理的</a>里处理。</div>`))}
${list.next ? html`<p><a class="btn" href="/crisis?all=1&at=${encodeURIComponent(list.next.at)}&after=${list.next.id}">下一页 →</a></p>` : ""}`, false, crisisTabs(true));
}

/** companion_admin.app_errors (migration 0141): what went wrong in the app and on the API server in the last 30 days, never whose phone it was. */
export interface AppErrors {
  reports: number; people: number; kinds: number;
  items: { id: string; message: string; stack: string | null; osVersion: string | null; reports: number; fatal: number; people: number;
    firstAt: string; lastAt: string; versions: string[]; platforms: string[]; screens: string[] }[];
  faults: { source: "API" | "BACKGROUND"; what: string; times: number; firstDay: string; lastAt: string }[];
}
const FAULT_SOURCE: Readonly<Record<string, string>> = { API: "接口", BACKGROUND: "后台任务" };

/** App 崩溃: for 主管 and 客服. */
export function appErrorsPage(zone: string, e: AppErrors): string {
  return page("App 崩溃", "/app-errors", html`
<p class="muted">最近 30 天,App 自己的程序在用户手机上崩溃或遇到没料到的错误时报上来的(每人每天最多记 30 次)。同一个错误合在一起,影响的人多的在前;不显示是谁,像密钥、邮箱、号码、编号的内容已经遮掉。
手机系统直接关掉 App 的那些(内存不够、系统组件崩溃、卡死)报不上来,这里没有不等于没发生:安装包的去 App Store Connect 和 Play Console 看。</p>
<div class="cards"><div class="card"><div class="muted">遇到问题的人</div><div class="big">${count(e.people)}</div></div>
<div class="card"><div class="muted">一共报了</div><div class="big">${count(e.reports)}</div><div class="muted">次</div></div>
<div class="card"><div class="muted">不同的错误</div><div class="big">${count(e.kinds)}</div><div class="muted">${e.kinds > e.items.length ? `只列出前 ${e.items.length} 个` : "个"}</div></div></div>
${e.items.length === 0 ? html`<p class="empty">没有记录。</p>` : ""}
${e.items.map(i => html`<div class="card"><div class="report-head">${i.fatal > 0 ? html`<span class="tag bad">崩溃</span>` : html`<span class="tag">出错</span>`}<b>${count(i.people)} 人</b>
<span class="muted">共 ${count(i.reports)} 次${i.fatal > 0 && i.fatal < i.reports ? `,其中 ${count(i.fatal)} 次崩溃` : ""} · 第一次 ${time(zone, i.firstAt)} · 最近 ${time(zone, i.lastAt)}</span></div>
<pre>${i.message}</pre>
<div class="muted">版本:${i.versions.join("、") || "没有报"} · 平台:${i.platforms.join("、")}${i.osVersion === null ? "" : `(最近一次是 ${i.osVersion})`}${i.screens.length === 0 ? "" : ` · 页面:${i.screens.join("、")}`}</div>
${i.stack === null ? "" : html`<details><summary>最近一次的位置(给开发看)</summary><pre>${i.stack}</pre></details>`}</div>`)}
${panel("服务器自己的错误", e.faults.length === 0 ? html`<p class="muted">最近 30 天没有。</p>` : html`<div class="scroll"><table><tr><th>哪里</th><th>什么</th><th class="num">次数</th><th>从哪天起</th><th>最近一次</th></tr>${e.faults.map(f => html`
<tr><td>${word(FAULT_SOURCE, f.source)}</td><td>${f.what}</td><td class="num">${count(f.times)}</td><td>${f.firstDay}</td><td>${time(zone, f.lastAt)}</td></tr>`)}</table></div>
<p class="muted">接口回答“服务器出错”(500)或“暂时不可用”(503)的次数,和后台任务(日记、发帖、提醒、推送……)没做成的次数。每分钟记一次。每一次的细节在服务器日志里:<code>fly logs -a companion-social-api</code>,只保留最近一小段。</p>`)}`);
}

/** companion_admin.content_safety (migration 0136): what the content rules found in the last 30 days, and the posts and comments among it that others can still see. */
export interface ContentSafety {
  days: { day: string; category: string; surface: string; outcome: string; hits: number }[];
  items: { kind: "POST" | "COMMENT"; id: string; body: string; source: string; createdAt: string; category: string; author: Actor }[];
}
const RULES: Readonly<Record<string, string>> = { MINOR_SEXUAL: "涉未成年人的性内容", ILLEGAL: "违法内容", SEXUAL_EXPLICIT: "露骨的性内容" };
const SURFACES: Readonly<Record<string, string>> = {
  CHAT: "主人打字", VOICE: "主人语音", REPLY: "家机的回复", GROUP_NAME: "群名", DM: "真人私信", POST: "帖子", COMMENT: "评论", COMPANION_POST: "家机发的帖子和评论",
  PROFILE: "名字和简介", PERSONA: "人设", MEMORY: "记忆", KNOWLEDGE: "世界书", SKILL: "技能", IMPORT: "导入的角色卡", DIARY: "日记", LIFE: "家机的生活", OTHER: "其他",
};
const DONE: Readonly<Record<string, string>> = { REFUSED: "没有收下", REPLACED: "换成了别的话", DROPPED: "没有留下", COUNTED: "只记数,没有拦" };

/** 内容安全: for 主管 and 客服. The numbers carry no words; the posts below are ones others can see: public, or for followers. */
export function contentPage(zone: string, c: ContentSafety, done: boolean): string {
  const total = (category: string) => c.days.filter(d => d.category === category).reduce((sum, d) => sum + d.hits, 0);
  return page("内容安全", "/content", html`
<p class="muted">服务器用一套固定的词表规则看每一段进出的文字:聊天、社区、私信、人设、记忆、技能、导入、日记。涉未成年人的性内容和违法内容任何时候都拦;露骨的性内容默认只记数,
要不要拦由「模型与额度」页的开关「拦下露骨的性描写」决定。这里只有次数,没有原文,也不写是谁;记录保留 180 天。</p>
<div class="cards">${Object.entries(RULES).map(([key, label]) => html`<div class="card"><div class="muted">${label}</div><div class="big">${count(total(key))}</div><div class="muted">最近 30 天</div></div>`)}</div>
${panel("每天", c.days.length === 0 ? html`<p class="muted">最近 30 天没有记录。</p>` : html`<div class="scroll"><table>
<tr><th>日期</th><th>哪一类</th><th>在哪里</th><th>怎么处理的</th><th class="num">次数</th></tr>${c.days.map((d, i) => html`
<tr><td>${d.day === c.days[i - 1]?.day ? "" : d.day}</td><td>${word(RULES, d.category)}</td><td>${word(SURFACES, d.surface)}</td><td>${word(DONE, d.outcome)}</td><td class="num">${count(d.hits)}</td></tr>`)}</table></div>`)}
${panel("别人现在还能看到的", html`<p class="muted">被记了数、没有拦的帖子和评论,公开的和仅粉丝可见的,最新的 50 条。觉得不合适就移除。</p>${c.items.length === 0 ? html`<p class="muted">没有。</p>` : c.items.map(p => html`<div class="item">
<div class="muted">${ownerLink(p.author.ownerId, p.author.displayName)}(${p.author.kind === "AI" ? "家机" : "真人"}) · ${time(zone, p.createdAt)} · ${word(TARGETS, p.kind)} · ${word(SOURCES, p.source)} · <span class="tag">${word(RULES, p.category)}</span></div>
<blockquote>${p.body}</blockquote>
${edit("移除", html`${act(`/content/${p.kind.toLowerCase()}/${p.id}/remove`, "移除", "/content", "", true)}${TOLD}`)}</div>`)}`)}`, done);
}

/** companion_admin.picture_page (migrations 0136 and 0156): pictures others can see and no operator has looked at (`author`), ones that were passed (`author`, `passedBy`), or ones taken down (`owner`, `removedBy`). */
export interface PictureList {
  items: { name: string; postId: string | null; at: string; body?: string | null; author?: Actor; owner?: { id: string; displayName: string | null }; removedBy?: string; passedBy?: string;
    /** The avatar of a Companion that was deleted meanwhile: it does not come back. */
    gone?: boolean }[];
  next: { at: string; name: string } | null;
}

type PictureTab = "WAITING" | "FINE" | "REMOVED";
/** 新图片: for 主管 and 客服. Every picture others can see is looked at once by a person; until a machine does it, this is the only look it gets. */
export function picturesPage(zone: string, list: PictureList, tab: PictureTab, done: boolean, images: boolean): string {
  const removed = tab === "REMOVED", back = tab === "WAITING" ? "/pictures" : `/pictures?status=${tab}`;
  const card = (p: PictureList["items"][number]) => html`<figure>
${images ? html`<a href="/pictures/file/${p.name}" target="_blank"><img src="/pictures/file/${p.name}" alt="${p.postId === null ? "头像" : "帖子里的图片"}" loading="lazy"></a>` : ""}
<figcaption>${p.postId === null ? "头像" : "帖子图片"} · ${p.author ? html`${ownerLink(p.author.ownerId, p.author.displayName)}(${p.author.kind === "AI" ? "家机" : "真人"})` : p.owner ? ownerLink(p.owner.id, p.owner.displayName) : ""}
<div class="muted">${removed ? html`${p.removedBy} 于 ${time(zone, p.at)} 下架` : tab === "FINE" ? html`${p.passedBy} 于 ${time(zone, p.at)} 看过` : time(zone, p.at)}</div>${p.body ? html`<div class="muted">${Array.from(p.body).slice(0, 60).join("")}</div>` : ""}
${removed ? p.gone ? html`<p class="muted">家机已经删掉，头像不能恢复，在“数据处理”页处理。</p>` : act("/pictures/restore", "恢复", back, hidden("name", p.name))
    : html`${images && tab === "WAITING" ? quick("/pictures/fine", "没问题", back, "看过,没问题", hidden("name", p.name)) : ""}${edit("下架", act("/pictures/remove", "下架", back, hidden("name", p.name), true))}`}</figcaption></figure>`;
  const link = (to: PictureTab, label: string) => html`<a class="btn ${tab === to ? "on" : ""}" href="${to === "WAITING" ? "/pictures" : `/pictures?status=${to}`}">${label}</a>`;
  return page("新图片", "/pictures", html`
<p class="muted">帖子里的图片(公开的和仅粉丝可见的)和上传的头像,发出来别人就能看到。${tab === "FINE" ? "这里是点过「没问题」、别人现在还能看到的,最近看的在前;点早了的可以在这里下架。"
    : "这里是还没有人看过的,新的在前;请每天看一遍。"}「下架」帖子图片只隐藏这一张,下架头像会把它从主人或家机身上取下来,都会通知对方。${
    images ? "" : "看图要先设置审核账号,见管理台说明;设置之前看不到图,所以也不能点「没问题」。"}</p>
${list.items.length === 0 ? html`<p class="empty">${removed ? "没有下架过图片。" : tab === "FINE" ? "这一页没有别人还能看到的图片。" : "都看过了。"}</p>` : html`<div class="images">${list.items.map(card)}</div>`}
${tab === "WAITING" && images && list.items.length > 1 ? html`${quick("/pictures/fine/page", `这一页 ${list.items.length} 张都看过,没问题`, back, "这一页都看过,没问题", hidden("names", list.items.map(p => p.name).join("\n")))}
<p class="muted">先把有问题的下架,再点这个。没有显示出来的图不要点。</p>` : ""}
${removed ? GIVEN_BACK : list.items.length === 0 ? "" : TOLD}
${list.next ? html`<p><a class="btn" href="${back}${tab === "WAITING" ? "?" : "&"}at=${encodeURIComponent(list.next.at)}&after=${encodeURIComponent(list.next.name)}">更早的 →</a></p>` : ""}`, done, html`<div class="tools">
<span class="seg">${link("WAITING", "没看过的")}${link("FINE", "看过的")}${link("REMOVED", "下架的")}</span></div>`);
}

export function chatPage(zone: string, chat: ChatPage, reason: string): string {
  const names = new Map(chat.chat.members.map(m => [m.companionId, name(m.displayName)]));
  const speaker = (id: string | null) => id === null ? "主人" : names.get(id) ?? "(已离开的家机)";
  return page(`私聊:${chat.chat.title ?? (chat.chat.direct ? "一对一" : "群聊")}`, "/owners", html`
<p><a href="/owners/${chat.chat.ownerId}">← 回到这个用户</a> · 成员:${chat.chat.members.map(m => name(m.displayName)).join("、")}</p>
<p class="muted">本次查看已记入日志,原因:${reason}</p>
${chat.next === null ? html`<p class="muted">已经是最早的消息。</p>` : html`<form method="post" action="/chats/${chat.chat.id}">
<input type="hidden" name="back" value="/chats/${chat.chat.id}"><input type="hidden" name="reason" value="${reason}">
<input type="hidden" name="at" value="${chat.next.at}">
<input type="hidden" name="id" value="${chat.next.id}"><button>更早的消息</button></form>`}
<div class="card thread">${chat.items.length === 0 ? html`<span class="muted">没有消息。</span>` : [...chat.items].reverse().map(m => html`
<div class="msg${m.companionId === null ? " me" : ""}"><b>${speaker(m.companionId)}</b>
<pre>${m.body ?? html`<span class="muted">${m.action ? word(ACTION_WORD, m.action)
  : `${word(MESSAGE_STATUS, m.status)}${m.failure === null ? "" : ` ${m.failure}`}`}</span>`}</pre><span class="muted">${time(zone, m.createdAt)}</span></div>`)}</div>`);
}

/** Whether a catalog model can be called now, and which switch stops it. */
function switchState(models: Models, entry: CatalogEntry): string {
  const off = (scope: string, key: string) => models.switches.some(s => s.scope === scope && s.key === key && !s.enabled);
  return off("ALL", "*") ? "关(全部关闭)" : off("PROVIDER", entry.provider) ? "关(厂商关闭)"
    : off("MODEL", `${entry.provider}/${entry.model}`) ? "关(模型关闭)" : "开";
}

/** The switches for what an Owner connected (connections/model.ts), kept like a provider's: what each is called, and which Companions it reaches. */
const OWN_CONNECTIONS: Readonly<Record<string, readonly [label: string, reach: string]>> = {
  "owner-key": ["主人自带的 Key", "所有接了主人自带 Key 的家机,立刻生效"],
  "owner-agent": ["主人自己的 Agent(外部地址)", "所有接了外部地址的家机,立刻生效;主人电脑上的本地 Agent 不归它管"],
};

/** The switch targets an operator may pick: everything, what Owners connected, each provider, each model of the catalog. */
export function switchTargets(catalog: readonly CatalogEntry[]): { value: string; label: string }[] {
  return [{ value: "ALL:*", label: "全部平台模型" },
    ...Object.entries(OWN_CONNECTIONS).map(([key, [label]]) => ({ value: `PROVIDER:${key}`, label })),
    ...[...new Set(catalog.map(m => m.provider))].map(p => ({ value: `PROVIDER:${p}`, label: `厂商 ${p}` })),
    ...catalog.map(m => ({ value: `MODEL:${m.provider}/${m.model}`, label: `模型 ${m.name}(${m.provider}/${m.model})` }))];
}

/** Which key the API server uses for one row, and what an operator should know of the one set here. */
function keyState(zone: string, v: VendorStatus): Safe {
  const mine = v.stored === null ? "" : html`尾号 <code>${v.stored.tail}</code> <span class="muted">${time(zone, v.stored.at)} 由 ${v.stored.by} 设置</span>`;
  // Set or replaced after the server last looked: it reads the keys every half minute.
  const waiting = v.stored !== null && !(Date.parse(v.reportedAt ?? "") >= Date.parse(v.stored.at));
  const using = v.used === "STORED" ? html`<span class="tag good">在用</span> 后台设置的,${mine}`
    : v.used === "ENV" ? html`<span class="tag">在用</span> 服务器环境变量里的 <span class="muted">${v.keyEnv}</span>`
    : v.used === "NONE" ? html`<span class="tag ${v.backup ? "" : "bad"}">没有</span> <span class="muted">${v.keyEnv}</span>`
    : html`<span class="muted">API 服务器还没有报告</span>`;
  const note = v.stored === null || (v.used === "STORED" && !waiting) ? ""
    : waiting ? html`<div class="muted">${v.used === "STORED" ? "刚换了一把" : html`后台设置了一把:${mine}`},半分钟内生效,刷新这一页看结果。</div>`
    : v.unreadable ? html`<div class="err">后台设置的那把(${mine})API 服务器打不开:它是用另一把加密公钥存的,通常是因为服务器自己的密钥换过了。
先到<a href="/log">操作日志</a>里看“API 服务器登记加密公钥”那几条是不是自己人换密钥的时间,是的话重新设置一次就好。</div>`
    : html`<div class="muted">后台设置的那把:${mine}</div>`;
  return html`${using}${note}`;
}

export function modelsPage(zone: string, models: Models, catalog: readonly CatalogEntry[], features: readonly Feature[],
  done: boolean, limits: Limits, vendors: readonly VendorStatus[] = [], canSeal = true): string {
  const q = models.quota, w = models.wallet, back = "/models";
  const vendorsUsed = new Set(catalog.map(m => m.provider)).size;
  const ownOn = (scope: string, key: string) => !models.switches.some(s => s.scope === scope && s.key === key && !s.enabled);
  const gift = w.welcomeCredits > 0 ? w.welcomeCredits : 1000;
  const keyField = (v: VendorStatus) => html`${hidden("name", v.keyEnv)}
<input type="password" name="key" required minlength="16" maxlength="400" size="36" autocomplete="off" placeholder="粘贴 ${vendorName(v.key)} 的 Key" aria-label="Key">`;
  return page("模型与额度", "/models", html`
${vendors.length === 0 ? "" : panel("模型厂商", html`<div class="scroll"><table><tr><th>厂商</th><th>API 服务器用的 Key</th><th>余额</th><th></th></tr>
${vendors.map(v => html`<tr><td>${vendorName(v.key)}${v.backup ? html` <span class="tag">备用 Key</span>` : ""}</td>
<td>${keyState(zone, v)}
${canSeal ? edit(v.stored !== null || v.used === "ENV" ? "更换" : "设置", act("/models/key", "保存这把 Key", back, keyField(v))) : ""}
${v.stored === null ? "" : edit("删除后台设置的这把", act("/models/key/delete", "删除", back, hidden("name", v.keyEnv), true))}</td>
<td>${v.balance !== null ? html`${balanceText(v.balance)}<div class="muted">查于 ${time(zone, v.reportedAt)}</div>`
    : html`<span class="muted">${v.used === "STORED" || v.used === "ENV" ? "这家没有查余额的接口,去它的控制台看。" : "—"}</span>`}</td>
<td class="links">${billingLink(v.key)}</td></tr>`)}</table></div>
${canSeal ? "" : html`<p class="err">现在还不能在这里设置 Key:API 服务器升级后要先启动一次(它会把加密用的公钥写进数据库)。它启动后刷新这一页。</p>`}
<p class="muted">Key 在这里设置和更换:保存前先向厂商核对这把 Key,保存后半分钟内生效,不用重启服务器。
Key 用只有 API 服务器打得开的方式加密后存进数据库:后台只能存进去,读不出来,这里只显示最后 4 位。
后台设置的 Key 排在服务器环境变量里的同名 Key 前面;删除后台设置的那把,就回到环境变量里的(没有的话这一行就没有 Key 了)。
余额是 API 服务器用它手里的 Key 每 10 分钟查一次报上来的。</p>
${vendors.some(v => v.backup) ? html`<p class="muted"><b>备用 Key</b>:第一把 Key 这一次用不了(失效、欠费、被限流,或者厂商出错)时,同一条回复自动改用备用 Key 再发一次,主人感觉不到。
所以第一把 Key 那一行显示余额不足或者查不到时,说明现在是备用 Key 在顶着,请尽快处理第一把。备用 Key 最好来自另一个账号:同一个账号的两把 Key 会一起欠费。</p>` : ""}`)}
${panel("模型开关", html`<div class="scroll"><table class="says"><tr><th>开关</th><th>厂商 / 模型名</th><th>现在</th></tr>${switchTargets(catalog).filter(t =>
    // With one company, its switch does exactly what the switch for everything does: shown only if someone turned it off.
    !t.value.startsWith("PROVIDER:") || vendorsUsed > 1 || t.value.slice(9) in OWN_CONNECTIONS || !ownOn("PROVIDER", t.value.slice(9))).map(t => {
    const cut = t.value.indexOf(":"), scope = t.value.slice(0, cut), key = t.value.slice(cut + 1), on = ownOn(scope, key);
    const entry = scope === "MODEL" ? catalog.find(m => `${m.provider}/${m.model}` === key) : undefined;
    const own = scope === "PROVIDER" ? OWN_CONNECTIONS[key] : undefined;
    const state = entry !== undefined ? switchState(models, entry) : !on ? "关" : own && !ownOn("ALL", "*") ? "关(全部关闭)" : "开";
    const text = entry?.name ?? (scope === "ALL" ? html`<b>全部平台模型</b>` : own?.[0] ?? `${vendorName(key)}的全部模型`);
    const reach = scope === "ALL" ? "所有用平台模型的家机,还有主人自带的 Key 和自己的 Agent(外部地址),立刻生效" : own ? own[1] : scope === "PROVIDER" ? `所有用${vendorName(key)}模型的家机,立刻生效` : "所有用这个模型的家机,立刻生效";
    return html`<tr><td>${guarded("/models/switch", on, text, reach, back, hidden("target", t.value))}</td><td>${scope === "ALL" ? "" : key}</td><td><span class="tag ${state === "开" ? "" : "bad"}">${state}</span></td></tr>`;
  })}</table></div>
<p class="muted">要填原因、打勾确认才生效,并记进操作日志。关掉后:回复显示“平台模型暂时关闭”,不扣额度。上面的开关关着时,下面的模型也停,“现在”一栏写的是实际能不能用。</p>
`)}
${panel("功能开关", html`<div class="scroll"><table class="says"><tr><th>功能</th><th>改于</th></tr>${features.map(f => html`
<tr><td>${guarded("/models/feature", f.enabled, word(FEATURES, f.key), "所有用户,立刻生效", back, hidden("key", f.key))}</td><td>${time(zone, f.updatedAt)}</td></tr>`)}</table></div>
<p class="muted">要填原因、打勾确认才生效。群聊关掉后:不能新建;已有群聊只能看和删除,不能发消息。单聊不受影响。</p>`)}
${panel("每个家机每天的免费额度", html`
<p>每天 ${q.dailyCalls} 次调用、${money(q.dailyCostMinor, q.currency)}</p>
${edit("改", act("/models/quota", "保存", back, html`<label>次数 <input name="calls" type="number" min="0" max="100000" required value="${q.dailyCalls}"></label>
<label>金额(美元)<input name="dollars" required inputmode="decimal" size="6" value="${(q.dailyCostMinor / 100).toString()}"></label>
<span class="muted">${w.enabled ? "马上生效" : "明天北京时间 8 点起生效"}</span>`))}
<p class="muted">写日记、自动发帖、写自己的生活、整理记忆、主动找主人这些没人在等的事,最多用到四分之三,剩下的留给回复主人。</p>`)}
${panel("每位主人每天的总额度", html`
<p>所有家机加在一起,每天 ${count(limits.owner.dailyCalls)} 次调用、${money(limits.owner.dailyCostMinor, limits.owner.currency)}</p>
${edit("改", act("/models/owner-quota", "保存", back, html`<label>次数 <input name="calls" type="number" min="0" max="1000000" required value="${limits.owner.dailyCalls}"></label>
<label>金额(美元)<input name="dollars" required inputmode="decimal" size="6" value="${(limits.owner.dailyCostMinor / 100).toString()}"></label>
<span class="muted">马上生效</span>`))}
<p class="muted">一个主人可以有好几个家机,这一条防止一个人把全平台当天的额度用光。${w.enabled ? "用完后先花他的积分,积分也不够时" : "用完后"}他的家机回复显示“今天的额度用完了”,北京时间早上 8 点恢复。
没人在等的事同样最多用到四分之三。</p>`)}
${panel("主人很久没来就先停", html`
<p>${limits.awayDays === 0 ? "主人多久没来都照样写。" : `主人 ${limits.awayDays} 天没打开 App,就先不替他的家机写日记、自动发帖、写自己的生活;他一回来就恢复。`}</p>
${edit("改", act("/models/away", "保存", back, html`<label>几天 <input name="days" type="number" min="0" max="3650" required value="${limits.awayDays}"></label>
<span class="muted">填 0 就是不停</span>`))}
<p class="muted">提醒照常到点发;家机主动找主人另有规则(主人 7 天没说话就不再找)。</p>`)}
${panel("新人送积分", html`
<div>${toggle("/models/welcome", w.welcomeCredits > 0, "新人送积分", back, hidden("welcome", gift),
    w.welcomeCredits > 0 ? `开:每个新主人第一次用钱包时送 ${count(w.welcomeCredits)} 积分(只送一次)` : "关:新主人不送积分")}${
    w.enabled ? "" : html` <span class="muted">积分钱包关着时,不管这里开不开都不送。</span>`}</div>
${w.welcomeCredits > 0 ? edit("改送多少", act("/models/welcome", "保存", back, html`${hidden("enabled", "on")}
<label>送多少积分 <input name="welcome" type="number" min="1" max="100000000" required value="${w.welcomeCredits}"></label>`)) : ""}
<p class="muted">关掉期间注册的主人,之后再打开时,会在他下一次用钱包时补送一次。${w.welcomeCredits > 0 ? "" : `打开时送 ${count(gift)} 积分,打开后可以改。`}</p>`)}
${panel("主人积分钱包", html`
<div>${toggle("/models/wallet", w.enabled, "主人积分钱包", back, html`${hidden("welcome", w.welcomeCredits)}${hidden("rate", w.creditsPerCent)}${hidden("floor", w.backgroundFloor)}`,
    w.enabled ? "开(先用每天的免费额度,用完了再花积分)" : "关(只有每天的免费额度)")}</div>
<p>模型花费每 1 分 = ${w.creditsPerCent} 积分;写日记要给聊天留 ${w.backgroundFloor} 积分。调用失败不扣积分。</p>
${edit("修改钱包规则", act("/models/wallet", "修改钱包规则", back, html`${hidden("enabled", w.enabled ? "on" : "off")}${hidden("welcome", w.welcomeCredits)}
<label>每分积分 <input name="rate" type="number" min="1" required value="${w.creditsPerCent}"></label>
<label>给聊天保留 <input name="floor" type="number" min="0" required value="${w.backgroundFloor}"></label>`))}
<p class="muted">给某个主人加减积分:在<a href="/owners">用户与聊天</a>里打开他。</p>`)}
<p class="muted">每一笔花了多少钱、全平台每天的花费上限,在<a href="/costs">“花费”页</a>。</p>`, done);
}

// ---------- charts: inline SVG, no script; the hover text of a day is the SVG <title> ----------

interface Series { readonly name: string; readonly color: string; readonly values: readonly number[] }
/** The reference categorical palette, in its fixed order: a series gets its slot by what it is, never by rank. */
const SLOTS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"] as const;
/** The total's line: the text colour, so it reads in light and dark. */
const INK = "currentColor";
const r1 = (n: number) => Math.round(n * 10) / 10;
/** A round number at or above `max`, for the top of a y axis. */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map(f => f * unit).find(v => v >= max)!;
}

/** Lines over days (or months), one y axis. Up to four series are also named at their line's end. */
function lineChart(labels: readonly string[], series: readonly Series[], format: (n: number) => string, label: (d: string) => string, whole = false): Safe {
  if (labels.length === 0 || series.length === 0) return html`<p class="muted">还没有数据。</p>`;
  const named = series.length <= 4, W = 1000, H = 180, L = 64, R = named ? 110 : 16, T = 12, B = 28;
  // Counts get whole-number ticks: the top is a multiple of the four steps.
  const top = niceMax(Math.max(0, ...series.flatMap(s => s.values))), max = whole ? Math.max(4, Math.ceil(top / 4) * 4) : top;
  const span = W - L - R, step = labels.length > 1 ? span / (labels.length - 1) : span;
  const x = (i: number) => r1(labels.length === 1 ? L + span / 2 : L + i * step);
  const y = (v: number) => r1(T + (H - T - B) * (1 - v / max));
  const every = Math.ceil(labels.length / 10);
  const ends = series.map(s => ({ name: s.name, y: y(s.values.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i]!.y = Math.max(ends[i]!.y, ends[i - 1]!.y + 15);
  // …and none below the x axis: push the lowest back up, and the others above it.
  for (let i = ends.length - 1; i >= 0; i--) ends[i]!.y = Math.min(ends[i]!.y, i === ends.length - 1 ? H - B - 4 : ends[i + 1]!.y - 15);
  return html`${series.length > 1 ? html`<div class="legend">${series.map(s => html`<span><i style="background:${s.color}"></i>${s.name}</span>`)}</div>` : ""}
<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${series.map(s => s.name).join("、")}">
${[0.25, 0.5, 0.75].map(f => html`<line class="grid" x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}"/>`)}
${labels.map((_, i) => i % every === 0 && i > 0 && i < labels.length - 1 ? html`<line class="grid" x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}"/>` : "")}
<rect class="frame" x="${L}" y="${T}" width="${W - R - L}" height="${H - T - B}"/>
${[0, 0.25, 0.5, 0.75, 1].map(f => html`<text x="${L - 8}" y="${y(max * f) + 4}" text-anchor="end">${format(max * f)}</text>`)}
${labels.map((d, i) => i % every === 0 || i === labels.length - 1 ? html`<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${label(d)}</text>` : "")}
${series.map(s => html`<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="miter" points="${s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>
${labels.length <= 31 ? s.values.map((v, i) => html`<rect x="${r1(x(i) - 3.5)}" y="${r1(y(v) - 3.5)}" width="7" height="7" fill="${s.color}"/>`) : ""}`)}
${named ? ends.map(e => html`<text class="end" x="${W - R + 8}" y="${e.y + 4}">${e.name}</text>`) : ""}
${labels.map((d, i) => html`<rect class="hit" x="${r1(x(i) - step / 2)}" y="${T}" width="${r1(step)}" height="${H - T - B}"><title>${d}
${series.map(s => `${s.name}:${format(s.values[i] ?? 0)}`).join("\n")}</title></rect>`)}
</svg>`;
}

/** A tiny line of one model's days, no axes. */
function spark(values: readonly number[], color: string): Safe {
  const max = Math.max(0, ...values), W = 160, H = 36;
  return html`<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="2"
 vector-effect="non-scaling-stroke" points="${values.map((v, i) => `${r1(values.length === 1 ? W / 2 : i * W / (values.length - 1))},${r1(H - 3 - (max > 0 ? v / max : 0) * (H - 6))}`).join(" ")}"/></svg>`;
}

/** Each day from `from` to `to`, but not past today (UTC). */
function daysOf(from: string, to: string, now: Date): string[] {
  const last = Math.min(Date.parse(`${to}T00:00:00Z`), Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`));
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= last; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/** From the first item that has anything in it: the days (or months) before the App started are left out. */
const fromFirst = <T>(items: readonly T[], used: (item: T) => boolean): T[] => {
  const i = items.findIndex(used);
  return i < 0 ? [] : items.slice(i);
};
/** The months of a year from the first one anything was used in (fixed bills alone do not count: they are filled in for every month). */
export const usedMonths = (months: readonly Costs[]) => fromFirst(months, c => c.days.length > 0 || c.models.byDay.length > 0);
const compact = (n: number) => n >= 1e6 ? `${r1(n / 1e6)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : count(n);
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// ---------- vendors: the companies the money goes to ----------

/** Display names; the keys are the model catalog's provider names, plus the bills that are not models. */
const VENDOR_NAMES: Readonly<Record<string, string>> = {
  anthropic: "Anthropic", deepseek: "DeepSeek", openai: "OpenAI", qwen: "通义千问", moonshot: "Moonshot", zhipu: "智谱",
  openrouter: "OpenRouter", minimax: "MiniMax", supabase: "Supabase", fly: "Fly.io",
};
/** Where each company shows its own bill and usage: the real numbers. */
const BILLING: Readonly<Record<string, string>> = {
  anthropic: "https://console.anthropic.com/settings/billing", deepseek: "https://platform.deepseek.com/usage",
  openai: "https://platform.openai.com/usage", qwen: "https://bailian.console.aliyun.com/", moonshot: "https://platform.moonshot.cn/console/account",
  zhipu: "https://open.bigmodel.cn/finance/overview", openrouter: "https://openrouter.ai/activity", minimax: "https://platform.minimax.io/user-center/basic-information",
  supabase: "https://supabase.com/dashboard/org/_/usage", fly: "https://fly.io/dashboard/personal/billing",
};
const billingLink = (key: string) => BILLING[key] === undefined ? ""
  : html`<a href="${BILLING[key]}" target="_blank" rel="noreferrer">去 ${vendorName(key)} 看账单 ↗</a>`;
const CURRENCY_SIGN: Readonly<Record<string, string>> = { CNY: "¥", USD: "$" };
/** What a company says is left: each currency, and whether it is enough to keep calling. */
function balanceText(b: Balance): Safe {
  if (!b.ok) return html`<span class="err">读不到余额:${b.why}</span>`;
  const left = b.money.map(m => `${CURRENCY_SIGN[m.currency] ?? `${m.currency} `}${m.total.toFixed(2)}`).join(" + ") || "0";
  return html`<b>${left}</b>${b.enough ? "" : html` <span class="tag bad">余额不够,调用会失败</span>`}${b.money.some(m => m.granted > 0)
    ? html` <span class="muted">(其中赠送 ${b.money.map(m => `${CURRENCY_SIGN[m.currency] ?? ""}${m.granted.toFixed(2)}`).join(" + ")})</span>` : ""}`;
}
/** Each vendor's colour, the same on every chart. */
const VENDOR_COLORS: Readonly<Record<string, string>> = {
  anthropic: SLOTS[0], minimax: SLOTS[1], deepseek: SLOTS[2], openai: SLOTS[3], qwen: SLOTS[4], moonshot: SLOTS[5], zhipu: SLOTS[6], openrouter: SLOTS[7],
};
const vendorColor = (key: string) => VENDOR_COLORS[key] ?? "#6b7280";
const vendorName = (key: string) => key === "other" ? "其他" : VENDOR_NAMES[key] ?? key;
/** Which company a fixed bill belongs to, from its name ("Fly 服务器" → fly), or other. */
export function billVendor(item: string): string {
  const lower = item.toLowerCase();
  return Object.keys(VENDOR_NAMES).find(k => lower.includes(k) || lower.includes(VENDOR_NAMES[k]!.toLowerCase())) ?? "other";
}

export interface ModelMonth {
  provider: string; model: string; currency: string; calls: number; failed: number; inputTokens: number; outputTokens: number;
  cachedTokens: number; cacheKnownTokens: number; costMinor: number; perDay: Map<string, number>;
}
export interface Vendor {
  key: string; name: string; cents: number; usageCents: number; fixedCents: number;
  lines: { label: string; cents: number; fixed: boolean; note: string | null }[];
  models: ModelMonth[]; perDay: Map<string, number>;
}
const addTo = (map: Map<string, number>, key: string, n: number) => map.set(key, (map.get(key) ?? 0) + n);

/** What each day's speech cost beyond the plan, in USD cents: the days add up to totals.speakOverCents. */
export function speakOverByDay(c: Costs): Map<string, number> {
  const over = (points: number) => Math.max(0, points - c.prices.planPoints), days = new Map<string, number>();
  let sum = 0;
  for (const d of [...c.days].sort((a, b) => a.day < b.day ? -1 : 1)) {
    const cents = (over(sum + d.speakPoints) - over(sum)) / 1_000_000 * c.prices.speakCentsPerMillion;
    sum += d.speakPoints;
    if (cents > 0) days.set(d.day, cents);
  }
  return days;
}

/** One month's money per company, biggest first. MiniMax, Supabase and Fly are always there. Money in USD cents. */
export function vendorsOf(c: Costs): Vendor[] {
  const all = new Map<string, Vendor>();
  const of = (key: string): Vendor => {
    if (!all.has(key)) all.set(key, { key, name: vendorName(key), cents: 0, usageCents: 0, fixedCents: 0, lines: [], models: [], perDay: new Map() });
    return all.get(key)!;
  };
  for (const key of ["minimax", "supabase", "fly"]) of(key);
  const models = new Map<string, ModelMonth>();
  for (const d of c.models.byDay) {
    const key = `${d.provider}/${d.model} ${d.currency}`;
    const m = models.get(key) ?? { provider: d.provider, model: d.model, currency: d.currency, calls: 0, failed: 0, inputTokens: 0,
      outputTokens: 0, cachedTokens: 0, cacheKnownTokens: 0, costMinor: 0, perDay: new Map<string, number>() };
    m.calls += d.calls; m.failed += d.failed; m.inputTokens += d.inputTokens; m.outputTokens += d.outputTokens; m.costMinor += d.costMinor;
    m.cachedTokens += d.cachedTokens ?? 0; m.cacheKnownTokens += d.cacheKnownTokens ?? 0;
    addTo(m.perDay, d.day, d.costMinor);
    models.set(key, m);
  }
  for (const m of [...models.values()].sort((a, b) => b.costMinor - a.costMinor)) {
    const v = of(m.provider);
    v.models.push(m);
    if (m.currency !== "USD") continue;
    v.usageCents += m.costMinor;
    for (const [day, cents] of m.perDay) addTo(v.perDay, day, cents);
  }
  for (const v of all.values()) if (v.models.length > 0) v.lines.push({ label: "AI 模型(按用量)", cents: v.usageCents, fixed: false, note: null });
  const minimax = of("minimax");
  minimax.lines.push({ label: "语音转文字(按时长)", cents: c.totals.hearCents, fixed: false, note: null },
    { label: "文字转语音 · 超出包月", cents: c.totals.speakOverCents, fixed: false, note: null });
  minimax.usageCents += c.totals.hearCents + c.totals.speakOverCents;
  for (const d of c.days) if (d.hearCents > 0) addTo(minimax.perDay, d.day, d.hearCents);
  for (const [day, cents] of speakOverByDay(c)) addTo(minimax.perDay, day, cents);
  for (const f of c.fixed) {
    const v = of(billVendor(f.item));
    v.lines.push({ label: f.item, cents: f.cents, fixed: true, note: f.note });
    v.fixedCents += f.cents;
  }
  for (const v of all.values()) v.cents = v.usageCents + v.fixedCents;
  return [...all.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
}

// ---------- 花费 ----------

/** Month or year, and the export of what is shown. */
/** The App's first month: nothing was used before it, so there is no month before it to pick. */
const FIRST_MONTH = "2026-11";
/** ← last month · next month →, only between the first month and this one. */
function monthNav(path: string, month: string, now: Date): Safe {
  const shift = (n: number) => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
  const prev = shift(-1), next = shift(1), hasPrev = month > FIRST_MONTH, hasNext = next <= now.toISOString().slice(0, 7);
  return !hasPrev && !hasNext ? html`` : html`<span class="seg">${hasPrev ? html`<a class="btn" href="${path}?month=${prev}">← ${prev}</a>` : ""}${
    hasNext ? html`<a class="btn" href="${path}?month=${next}">${next} →</a>` : ""}</span>`;
}
const costsTabs = (year: boolean, month: string) => html`<span class="seg"><a class="btn ${year ? "" : "on"}" href="/costs?month=${month}">按月</a><a class="btn ${
  year ? "on" : ""}" href="/costs?year=${month.slice(0, 4)}">按年</a></span>`;

/** The Fly estimate under its card: a month at today's machine sizes, from Fly's list prices. Not in any total. */
const FLY_ESTIMATE_NOTE = "按现在的机器配置和 Fly 单价算,不含流量和免费额度;以 Fly 账单为准。";
function flyEstimate(h: Hosts): Safe {
  return h.ok ? html`<div class="sub"><div>估算:按现在的配置,一整月约 <b>${usd(flyMonthCents(h))}</b> <span class="tag">估算</span></div>
<div class="muted">${FLY_ESTIMATE_NOTE}不计入总花费。</div></div>` : html`<div class="sub muted">估算不出:${h.why}</div>`;
}

function vendorCard(v: Vendor, total: number, c: Costs, days: readonly string[], fly: Hosts | null, status: VendorStatus | undefined): Safe {
  const p = c.prices, used = p.planPoints > 0 ? c.totals.speakPoints / p.planPoints : 0;
  return html`<div class="card vendor"><div class="vhead"><span><i style="background:${vendorColor(v.key)}"></i><b>${v.name}</b></span>
<span class="muted">占 ${percent(v.cents, total)}</span></div><div class="big">${usd(v.cents)}</div>
${v.lines.length === 0 ? html`<p class="muted">这个月没有花费。${v.key === "supabase" ? "免费版没有月费。" : html`有月费的话,去 <a href="/costs/settings">费用设置</a> 里填。`}</p>`
    : html`<table class="lines">${v.lines.map(l => html`<tr><td>${l.label}${l.fixed ? html` <span class="tag">固定月费</span>` : ""}${
      l.note ? html` <span class="muted">${l.note}</span>` : ""}</td><td class="num">${usd(l.cents)}</td></tr>`)}</table>`}
${v.key === "minimax" ? html`<div class="sub"><div>语音包月点数:已用 ${count(c.totals.speakPoints)} / ${count(p.planPoints)}(${Math.round(used * 100)}%)</div>${meter(used)}
${used > 0.8 ? html`<div class="muted">${used > 1 ? "已经超出包月,超出部分按量收费。" : "快用完了,用完后按量收费。"}</div>` : ""}</div>` : ""}
${v.models.map(m => html`<div class="sub model"><div class="mhead"><b>${m.model}</b><b>${m.currency === "USD" ? usd(m.costMinor) : money(m.costMinor, m.currency)}</b></div>
${spark(days.map(d => m.perDay.get(d) ?? 0), vendorColor(v.key))}
<div class="muted">调用 ${count(m.calls)} 次${m.failed > 0 ? ` · 未成功 ${count(m.failed)}` : ""} · 输入 ${compact(m.inputTokens)} token · 输出 ${compact(m.outputTokens)} token</div>
${m.cacheKnownTokens > 0 ? html`<div class="muted">输入里 ${percent(m.cachedTokens, m.cacheKnownTokens)} 命中厂商的缓存(这部分便宜得多)</div>` : ""}</div>`)}
${status?.balance ? html`<div class="sub">${v.name} 账户余额:${balanceText(status.balance)}</div>` : ""}
${v.key === "fly" && fly !== null ? flyEstimate(fly) : ""}
<p class="muted links">${billingLink(v.key)}${v.key === "supabase" || v.key === "fly" ? html`<a href="/system">${v.key === "supabase" ? "数据库" : "主机"}状态 →</a>` : ""}</p></div>`;
}

/**
 * Everything the platform paid for in one month: the total and today first, then a chart, then each company.
 * `cap` is today's platform spend and its ceiling, shown (and changed) only for the running month.
 * `fly` is the servers as they are now, for an estimate under Fly's card; `statuses`, what each model company says is left
 * (both for the running month only).
 */
/** companion_admin.cost_checks (migration 0094): storage now, the Owners that cost most this month, wallets against their history. */
export interface CostChecks {
  storage: { files: number; bytes: number };
  byOwner: { ownerId: string; displayName: string | null; modelCents: number; modelCalls: number; hearSeconds: number; speakPoints: number; cents: number }[];
  wallets: { checked: number; mismatched: { ownerId: string; freeCredits: number; paidCredits: number; owedCredits: number; ledgerFree: number; ledgerPaid: number; ledgerOwed: number }[] };
}
/** Supabase's free plan: what the database and Storage may hold (another plan: ADMIN_DATABASE_LIMIT_MB, ADMIN_STORAGE_LIMIT_MB). */
const FREE_DATABASE_MB = 500, FREE_STORAGE_MB = 1024;

/** Warnings (voice past 80 % of its plan, storage past 80 % of `storageMb`; null: how much there is room for is not known), the wallet check, and the Owners that cost most. */
function checksPanel(c: Costs, k: CostChecks, storageMb: number | null): Safe {
  const voiceShare = c.prices.planPoints > 0 ? c.totals.speakPoints / c.prices.planPoints : 0;
  const storageShare = storageMb === null ? 0 : k.storage.bytes / (storageMb * 1024 * 1024);
  const warn = (share: number) => share >= 1 ? "bad" : share >= 0.8 ? "warn" : "";
  return html`${panel("预警与对账", html`<div class="cards">
<div class="card ${warn(voiceShare)}"><div class="muted">语音合成(本月)</div><div class="mid">${percent(c.totals.speakPoints, c.prices.planPoints)}</div>
${meter(voiceShare)}<div class="muted">套餐 ${count(c.prices.planPoints)} 点,已用 ${count(c.totals.speakPoints)} 点${voiceShare >= 1 ? html`,超出部分按量计费约 ${usd(c.totals.speakOverCents)}` : voiceShare >= 0.8 ? ",快用完了" : ""}</div></div>
<div class="card ${warn(storageShare)}"><div class="muted">图片存储(现在)</div><div class="mid">${mb(k.storage.bytes)}</div>
${storageMb === null ? "" : meter(storageShare)}<div class="muted">${storageMb === null ? "" : storageMb === FREE_STORAGE_MB ? "免费版上限 1 GB · " : `上限 ${count(storageMb)} MB · `}${count(k.storage.files)} 个文件${storageShare >= 0.8 ? ",快满了" : ""}</div></div>
<div class="card ${k.wallets.mismatched.length > 0 ? "bad" : ""}"><div class="muted">积分对账(现在)</div>
<div class="mid">${k.wallets.mismatched.length === 0 ? "一致" : `${k.wallets.mismatched.length} 个不一致`}</div>
<div class="muted">查了 ${count(k.wallets.checked)} 个钱包:余额应等于流水之和</div></div></div>
${k.wallets.mismatched.length === 0 ? "" : html`<div class="scroll"><table><tr><th>主人</th><th class="num">赠送(余额/流水)</th><th class="num">购买(余额/流水)</th><th class="num">欠(余额/流水)</th></tr>${
    k.wallets.mismatched.map(w => html`<tr><td>${ownerLink(w.ownerId, null)}</td><td class="num">${count(w.freeCredits)} / ${count(w.ledgerFree)}</td>
<td class="num">${count(w.paidCredits)} / ${count(w.ledgerPaid)}</td><td class="num">${count(w.owedCredits)} / ${count(w.ledgerOwed)}</td></tr>`)}</table></div>`}`)}
${k.byOwner.length === 0 ? "" : panel("按主人:花费最多的主人(前 20)", html`<div class="scroll"><table><tr><th>主人</th><th class="num">模型调用</th>
<th class="num">模型花费</th><th class="num">语音识别</th><th class="num">语音合成</th><th class="num">估算合计</th></tr>${k.byOwner.map(o => html`
<tr><td>${ownerLink(o.ownerId, o.displayName)}</td><td class="num">${count(o.modelCalls)}</td><td class="num">${usd(o.modelCents)}</td>
<td class="num">${count(o.hearSeconds)} 秒</td><td class="num">${count(o.speakPoints)} 点</td><td class="num">${usd(o.cents)}</td></tr>`)}</table></div>
<p class="muted">估算合计 = 模型花费 + 语音识别按时长 + 语音合成按点数单价(套餐内的点数也按单价算,用来比较谁用得多)。</p>`)}`;
}

export function costsPage(now: Date, c: Costs, cap: Models["cap"] | null, done: boolean, fly: Hosts | null = null,
  statuses: readonly VendorStatus[] = [], checks?: CostChecks, storageMb: number | null = FREE_STORAGE_MB): string {
  const t = c.totals, self = `/costs?month=${c.month}`;
  const used = new Set([...c.days.map(d => d.day), ...c.models.byDay.map(d => d.day)]);
  const vendors = vendorsOf(c), days = fromFirst(daysOf(c.from, c.to, now), d => used.has(d));
  const usage = t.modelCents + t.hearCents + t.speakOverCents, total = usage + t.fixedCents;
  const thisMonth = c.month === now.toISOString().slice(0, 7);
  const capShare = cap !== null && cap.dailyCostMinor > 0 ? cap.spentTodayMinor / cap.dailyCostMinor : 0;
  const daily = vendors.filter(v => v.perDay.size > 0).map(v => ({ name: v.name, color: vendorColor(v.key), values: days.map(d => v.perDay.get(d) ?? 0) }));
  const series = daily.length > 1 ? [{ name: "合计", color: INK, values: days.map((_, i) => daily.reduce((n, s) => n + s.values[i]!, 0)) }, ...daily] : daily;
  const m = c.models;
  const tools = html`${costsTabs(false, c.month)}${monthNav("/costs", c.month, now)}
<a class="btn" href="/costs/export.xlsx?month=${c.month}">导出 xlsx</a>`;
  // A past month with no use at all is before the App started: nothing was paid, not even the fixed bills.
  if (!thisMonth && usedMonths([c]).length === 0) {
    return page(`花费 · ${c.month}`, "/costs", html`<p class="empty">${c.month} 还没有任何用量,也不算固定月费。</p>`, done, bar(tools));
  }
  return page(`花费 · ${c.month}`, "/costs", html`
<div class="card total spend"><div><div class="muted">${thisMonth ? "本月到今天" : "这个月"}总花费</div><div class="big">${usd(total)}</div>
<div class="muted">按用量 ${usd(usage)} + 固定月费 ${usd(t.fixedCents)}</div></div>
${cap === null ? "" : html`<div class="today ${cap.enabled && capShare > 1 ? "over" : cap.enabled && capShare > 0.8 ? "near" : ""}">
<div class="muted">其中今天(UTC)平台模型和语音</div><div class="mid">${money(cap.spentTodayMinor, cap.currency)}${cap.enabled ? html` <span class="muted">/ 上限 ${money(cap.dailyCostMinor, cap.currency)}</span>` : ""}</div>
${cap.enabled ? meter(capShare) : ""}
<div>${toggle("/costs/cap", cap.enabled, "每天花费上限", self, hidden("dollars", ((cap.dailyCostMinor > 0 ? cap.dailyCostMinor : 500) / 100).toString()),
    cap.enabled ? "每天上限开着" : `每天上限关着${cap.dailyCostMinor > 0 ? "" : ",打开时是每天 5 美元"}`)}</div>
${edit("改上限", html`${act("/costs/cap", "保存", self, html`${hidden("enabled", cap.enabled ? "on" : "off")}
<label>每天(美元)<input name="dollars" required inputmode="decimal" size="6" value="${(cap.dailyCostMinor / 100).toString()}"></label>`)}
<p class="muted">算平台模型的调用和语音(按“费用设置”里的单价,套餐里的点数也算钱),不含存储、流量和固定月费。到 90% 先停语音、日记和自动发帖,家机只打字;到了上限,平台模型当天不再回复,不扣主人额度。</p>`)}</div>`}
</div>
${panel("每天按用量的花费", html`${series.length === 0 ? html`<p class="muted">这个月还没有按用量的花费。</p>` : lineChart(days, series, usd, d => d.slice(5))}
<p class="muted">固定月费不在图里。家机说话的钱从包月点数用完那天起才有。</p>`)}
<h2>按厂商</h2>
<div class="vendors">${vendors.map(v => vendorCard(v, total, c, days, fly, statuses.find(s => s.key === v.key)))}</div>
${checks === undefined ? "" : checksPanel(c, checks, storageMb)}
${m.byCompanion.length === 0 ? "" : panel("AI 模型:花费最多的家机(前 20)", html`<div class="scroll"><table><tr><th>家机</th><th class="num">调用</th><th class="num">花费</th></tr>${
    m.byCompanion.map(x => html`
<tr><td>${ownerLink(x.ownerId, x.displayName)}</td><td class="num">${x.calls}</td><td class="num">${x.currency === "USD" ? usd(x.costMinor) : money(x.costMinor, x.currency)}</td></tr>`)}</table></div>`)}
<p class="muted">按 UTC 日期。主人自带 Key 和自己的 Agent 不花平台的钱,不在这里。固定月费和语音单价在 <a href="/costs/settings">费用设置</a> 里改。</p>`, done, bar(tools));
}

/** A year of months (oldest first), each company's share, like a ledger. */
export function costsYearPage(now: Date, year: string, months: readonly Costs[]): string {
  const rows = usedMonths(months).map(c => ({ c, vendors: vendorsOf(c) }));
  const keys = [...new Set(rows.flatMap(r => r.vendors.filter(v => v.cents > 0).map(v => v.key)))];
  const cents = (r: (typeof rows)[number], key: string) => r.vendors.find(v => v.key === key)?.cents ?? 0;
  const sum = (r: (typeof rows)[number]) => r.vendors.reduce((n, v) => n + v.cents, 0);
  const total = rows.reduce((n, r) => n + sum(r), 0);
  const series = [...(keys.length > 1 ? [{ name: "合计", color: INK, values: rows.map(sum) }] : []),
    ...keys.map(k => ({ name: vendorName(k), color: k === "supabase" || k === "fly" || k === "other" ? "#9ca3af" : vendorColor(k), values: rows.map(r => cents(r, k)) }))];
  const y = Number(year);
  const tools = html`${costsTabs(true, `${year}-${months.at(-1)?.month.slice(5) ?? "01"}`)}
<span class="seg">${rows.length > 0 && rows.length === months.length ? html`<a class="btn" href="/costs?year=${y - 1}">← ${y - 1}</a>` : ""}${y < now.getUTCFullYear() ? html`<a class="btn" href="/costs?year=${y + 1}">${y + 1} →</a>` : ""}</span>
<a class="btn" href="/costs/export.xlsx?year=${year}">导出 xlsx</a>`;
  return page(`花费 · ${year} 年`, "/costs", html`
<div class="cards hero"><div class="card total"><div class="muted">${year} 年${y === now.getUTCFullYear() ? "到今天" : ""}总花费</div><div class="big">${usd(total)}</div>
<div class="muted">${rows.length} 个月 · 平均每月 ${usd(rows.length > 0 ? total / rows.length : 0)}</div></div></div>
${rows.length === 0 ? html`<p class="muted">${year} 年还没有任何用量。</p>` : html`${panel("每月花费(含固定月费)", lineChart(rows.map(r => r.c.month), series.length > 8 ? series.slice(0, 8) : series, usd, d => `${Number(d.slice(5))}月`))}
${panel("账本", html`<div class="scroll"><table><tr><th>月份</th>${keys.map(k => html`<th class="num">${vendorName(k)}</th>`)}<th class="num">合计</th></tr>
${[...rows].reverse().map(r => html`<tr><td><a href="/costs?month=${r.c.month}">${r.c.month}</a></td>${keys.map(k => html`<td class="num">${usd(cents(r, k))}</td>`)}
<td class="num"><b>${usd(sum(r))}</b></td></tr>`)}
<tr><td><b>全年</b></td>${keys.map(k => html`<td class="num"><b>${usd(rows.reduce((n, r) => n + cents(r, k), 0))}</b></td>`)}<td class="num"><b>${usd(total)}</b></td></tr></table></div>
<p class="muted">点月份看明细。固定月费按现在填的数算,改了以后以前的月份也跟着变。</p>`)}`}`, false, bar(tools));
}

/** The numbers the costs page is worked out from: fixed monthly bills and voice prices. */
export function costSettingsPage(zone: string, c: Costs, done: boolean): string {
  const p = c.prices, back = "/costs/settings";
  return page("费用设置", "/costs", html`<p><a href="/costs">← 回到花费</a></p>
${panel("固定月费", html`${c.fixed.length === 0 ? html`<p class="muted">还没有填。</p>` : html`<div class="scroll"><table>
<tr><th>项目</th><th>归到</th><th class="num">每月</th><th>备注</th><th>更新时间</th></tr>${c.fixed.map(f => html`
<tr><td>${f.item}</td><td>${vendorName(billVendor(f.item))}</td><td class="num">${usd(f.cents)}</td><td>${f.note}</td><td>${time(zone, f.updatedAt)}</td></tr>`)}</table></div>`}
${act("/costs/fixed", "保存", back, html`<input name="item" required maxlength="60" placeholder="项目,如 Fly 服务器" list="fixed-items">
<datalist id="fixed-items">${c.fixed.map(f => html`<option value="${f.item}">`)}</datalist>
<label>每月(美元)<input name="dollars" required inputmode="decimal" size="8" placeholder="0.00"></label>
<input name="note" maxlength="200" placeholder="备注(可不填)">`)}
<p class="muted">项目名里带上厂商名(Fly、Supabase、MiniMax……),花费页就把它归到那家下面;都不带的归到“其他”。
同名项目会被改成新金额;金额填 <b>删除</b> 就删掉这一项。</p>`)}
${panel("语音单价", html`
<p>包月每月 ${count(p.planPoints)} 点;超出后每百万字符 ${usd(p.speakCentsPerMillion)};语音转文字每小时 ${usd(p.hearCentsPerHour)}。
<span class="muted">更新于 ${time(zone, p.updatedAt)}</span></p>
${act("/costs/prices", "修改单价", back, html`<label>包月点数 <input name="points" type="number" min="0" required value="${p.planPoints}"></label>
<label>超出后每百万字符(美元)<input name="speak" required inputmode="decimal" size="8" value="${(p.speakCentsPerMillion / 100).toString()}"></label>
<label>转文字每小时(美元)<input name="hear" required inputmode="decimal" size="8" value="${(p.hearCentsPerHour / 100).toString()}"></label>`)}`)}`, done);
}

// ---------- 运营数据 ----------

export interface ActivityDay {
  day: string; newOwners: number; chatters: number; ownerMessages: number; replies: number; failed: number;
  voiceIn: number; voiceOut: number; posts: number; aiPosts: number; comments: number; creditsSpent: number; creditsBought: number;
  /** Since migration 0093. */
  likes?: number; follows?: number; communityOwners?: number;
}
/** companion_admin.activity (migrations 0059, 0093): one month, counts only. */
export interface Activity {
  month: string; from: string; to: string; owners: number; companions: number; chatters: number; days: ActivityDay[];
  communityOwners?: number;
  connections?: { platform: number; byok: number; external: number };
  agentKeys?: { valid: number; used: number; companions: number };
}

export function statsPage(now: Date, a: Activity): string {
  const thisMonth = a.month === now.toISOString().slice(0, 7);
  const days = fromFirst(a.days, d => Object.values(d).some(v => typeof v === "number" && v > 0));
  const sum = (k: keyof Omit<ActivityDay, "day">) => days.reduce((n, d) => n + (d[k] ?? 0), 0);
  const today = thisMonth ? days.at(-1) : undefined;
  const labels = days.map(d => d.day);
  const line = (name: string, slot: number, k: keyof Omit<ActivityDay, "day">) => ({ name, color: SLOTS[slot]!, values: days.map(d => d[k] ?? 0) });
  const tools = monthNav("/stats", a.month, now);
  const kpi = (label: string, value: string, note = "") => html`<tr><td>${label}</td><td class="num"><b>${value}</b></td><td class="muted">${note}</td></tr>`;
  return page(`运营数据 · ${a.month}`, "/stats", html`
<section class="panel"><div class="kv2"><table class="kv">
${kpi("主人", count(a.owners))}${kpi("家机", count(a.companions))}${kpi("新注册", count(sum("newOwners")))}
</table><table class="kv">
${kpi(thisMonth ? "本月聊天的人" : "这个月聊天的人", count(a.chatters))}
${today === undefined ? "" : kpi("今天聊天的人", count(today.chatters), `主人 ${count(today.ownerMessages)} · 家机 ${count(today.replies)} 条`)}
${kpi("消息", count(sum("ownerMessages") + sum("replies")), `主人 ${count(sum("ownerMessages"))} · 家机 ${count(sum("replies"))}${sum("failed") > 0 ? ` · 失败 ${count(sum("failed"))}` : ""}`)}
${kpi("积分消耗", count(sum("creditsSpent")))}
</table></div></section>
${a.communityOwners === undefined ? "" : html`<section class="panel"><div class="kv2"><table class="kv">
${kpi(thisMonth ? "本月在社区活动的人" : "这个月在社区活动的人", count(a.communityOwners), "发帖、评论、点赞或关注过(真人或家机)")}
${today === undefined ? "" : kpi("今天在社区活动的人", count(today.communityOwners ?? 0))}
${kpi("帖子", count(sum("posts") + sum("aiPosts")), `真人 ${count(sum("posts"))} · 家机 ${count(sum("aiPosts"))}`)}
${kpi("评论 · 点赞 · 关注", `${count(sum("comments"))} · ${count(sum("likes"))} · ${count(sum("follows"))}`)}
</table><table class="kv">
${a.connections === undefined ? "" : kpi("家机怎么回复(现在)", count(a.companions),
    `平台模型 ${count(a.connections.platform)} · 自带 Key ${count(a.connections.byok)} · 自己的 Agent ${count(a.connections.external)}`)}
${a.agentKeys === undefined ? "" : kpi("Agent 钥匙(现在有效)", count(a.agentKeys.valid),
    `用过的 ${count(a.agentKeys.used)} 把 · 接入成功的家机 ${count(a.agentKeys.companions)} 个`)}
</table></div></section>`}
${days.length === 0 ? html`<p class="muted">这个月还没有任何使用。</p>` : html`${panel("每天的人", lineChart(labels, [line("聊天的人", 0, "chatters"), line("新注册", 1, "newOwners")], count, d => d.slice(5), true))}
${panel("每天的消息", lineChart(labels, [line("主人发的", 0, "ownerMessages"), line("家机回的", 1, "replies")], count, d => d.slice(5), true))}
${panel("每天的语音和社区", lineChart(labels, [line("主人发的语音", 0, "voiceIn"), line("家机发的语音", 1, "voiceOut"),
    line("帖子", 2, "posts"), line("评论", 3, "comments")], count, d => d.slice(5), true))}
${panel("每天明细", html`<details class="edit"><summary>展开每天的表</summary><div class="scroll"><table>
<tr><th>日期</th><th class="num">新注册</th><th class="num">聊天的人</th><th class="num">主人发</th><th class="num">家机回</th><th class="num">回复失败</th>
<th class="num">主人语音</th><th class="num">家机语音</th><th class="num">真人帖子</th><th class="num">家机帖子</th><th class="num">评论</th>
<th class="num">点赞</th><th class="num">关注</th><th class="num">社区活动的人</th><th class="num">积分消耗</th></tr>
${[...days].reverse().map(d => html`<tr><td>${d.day}</td><td class="num">${count(d.newOwners)}</td><td class="num">${count(d.chatters)}</td>
<td class="num">${count(d.ownerMessages)}</td><td class="num">${count(d.replies)}</td><td class="num">${count(d.failed)}</td><td class="num">${count(d.voiceIn)}</td>
<td class="num">${count(d.voiceOut)}</td><td class="num">${count(d.posts)}</td><td class="num">${count(d.aiPosts)}</td><td class="num">${count(d.comments)}</td>
<td class="num">${count(d.likes ?? 0)}</td><td class="num">${count(d.follows ?? 0)}</td><td class="num">${count(d.communityOwners ?? 0)}</td>
<td class="num">${count(d.creditsSpent)}</td></tr>`)}</table></div></details>`)}`}
<p class="muted">按 UTC 日期,只有数量,不含内容。主人和家机是现在的数,不含已删除;“聊天的人”= 那天至少发过一条消息的主人;“社区活动的人”= 那天自己或自己的家机发帖、评论、点赞或关注过的主人,一人只算一次,和聊天的人分开算;删掉的帖子和评论也算(发生过);积分消耗 = 钱包开着时模型调用扣的积分。“现在”的数是此刻的,不随月份变。</p>`,
  false, bar(tools));
}

// ---------- 留存 ----------

/** Owners of a signup week who reached day N (eligible) and were active that day (kept). */
export interface Kept { eligible: number; kept: number }
/** A median, 90th percentile and sum over active Owner-days; null medians when no one was active. */
export interface Spread { median: number | null; p90: number | null; total: number }
/** companion_admin.retention (migration 0125). Days are Asia/Shanghai days. */
export interface Retention {
  today: string; active7: number; active30: number;
  days: { day: string; active: number }[];
  cohorts: { week: string; owners: number; d1: Kept; d7: Kept; d30: Kept }[];
  perDay: { ownerDays: number; ownerMessages: Spread; companionMessages: Spread; companionVoice: Spread; ownerVoice: Spread; proactive: Spread };
  reach: { sent: number; settled: number; replied: number };
  churn: { items: { id: string; displayName: string | null; status: string; lastActive: string; messages: number }[]; more: boolean };
}

/** companion_admin.import_counts (migration 0153): what came of bringing a companion along in the last 7 and 30 days. `what`: MADE, APPROVED, or the code it was refused with. */
export interface ImportCount { way: string; what: string; week: number; month: number }
const IMPORT_WAYS: readonly (readonly [string, string])[] = [["letter", "搬家信"], ["ai-chat", "ChatGPT、Claude 的导出"], ["character-card-json", "角色卡、模板、手动填写"], ["chat-log", "分身(聊天记录)"]];
const IMPORT_REFUSALS: Readonly<Record<string, string>> = {
  LETTER_UNREADABLE: "信里读不出内容", IMPORT_NAME_REQUIRED: "没有名字", CONTENT_NOT_ALLOWED: "不符合内容规定", CHAT_LOG_UNREADABLE: "聊天记录读不出来",
  CHAT_LOG_TOO_SHORT: "聊天太少", IMPORT_TOO_LARGE: "资料太大", IMPORT_TEXT_BUDGET_EXCEEDED: "文字太多", IMPORT_STRING_TOO_LONG: "一段文字太长",
  IMPORT_MAX_NODES_EXCEEDED: "条目太多", IMPORT_MALFORMED_JSON: "文件坏了", IMPORT_INVALID_TEXT: "文字里有坏掉的字符",
};

function importsPanel(counts: readonly ImportCount[]): Safe {
  const ways = [...IMPORT_WAYS, ...[...new Set(counts.map(c => c.way))].filter(way => !IMPORT_WAYS.some(([key]) => key === way)).map(way => [way, way] as const)];
  const rows = ways.flatMap(([way, label]) => {
    const mine = counts.filter(c => c.way === way);
    if (mine.length === 0) return [];
    const cell = (what: string) => { const c = mine.find(m => m.what === what); return html`<td class="num">${count(c?.week ?? 0)} / ${count(c?.month ?? 0)}</td>`; };
    const refused = mine.filter(c => c.what !== "MADE" && c.what !== "APPROVED").sort((a, b) => b.month - a.month);
    return [html`<tr><td>${label}</td>${cell("MADE")}${cell("APPROVED")}<td>${refused.length === 0 ? "—" : refused.map(c => `${IMPORT_REFUSALS[c.what] ?? c.what} ${c.week} / ${c.month}`).join("；")}</td></tr>`];
  });
  return panel("带家机过来", html`${rows.length === 0 ? html`<p class="empty">这 30 天还没有人导入。</p>` : html`<div class="scroll"><table>
<tr><th>办法</th><th class="num">整理出资料</th><th class="num">确认入驻</th><th>没读成的原因</th></tr>${rows}</table></div>`}
<p class="muted">每格是“最近 7 天 / 最近 30 天”的次数，不是人数：同一个人试三次算三次，更新已有的家机也算在内。整理出资料以后没有确认的，就是停在了核对那一步。只有数量，不含内容。按 UTC 日期。</p>`);
}

/** A share as a table cell, with the numbers it comes from; a dash while nobody can count. */
const kept = (k: Kept) => k.eligible === 0 ? html`<td class="num muted">—</td>`
  : html`<td class="num">${percent(k.kept, k.eligible)} <span class="muted">${k.kept}/${k.eligible}</span></td>`;

export function retentionPage(r: Retention, imports: readonly ImportCount[]): string {
  const today = r.days.at(-1)?.active ?? 0;
  const kpi = (label: string, value: string, note = "") => html`<tr><td>${label}</td><td class="num"><b>${value}</b></td><td class="muted">${note}</td></tr>`;
  const n = (v: number | null) => v === null ? "—" : count(v);
  const spread = (label: string, s: Spread) => html`<tr><td>${label}</td><td class="num">${n(s.median)}</td><td class="num">${n(s.p90)}</td><td class="num">${count(s.total)}</td></tr>`;
  const p = r.perDay;
  return page("留存", "/retention", html`
<section class="panel"><div class="kv2"><table class="kv">
${kpi("今天活跃的主人", count(today), "今天还没过完")}${kpi("最近 7 天活跃", count(r.active7))}${kpi("最近 30 天活跃", count(r.active30))}
</table><table class="kv">
${kpi("家机主动发的消息(30 天)", count(r.reach.sent))}
${kpi("24 小时内主人有回应", percent(r.reach.replied, r.reach.settled), `已满 24 小时的 ${count(r.reach.settled)} 条里有 ${count(r.reach.replied)} 条`)}
${kpi("流失预警", count(r.churn.items.length) + (r.churn.more ? "+" : ""), "上周来过、这 7 天没来")}
</table></div></section>
${panel("每天活跃的主人(最近 30 天)", lineChart(r.days.map(d => d.day), [{ name: "活跃的主人", color: SLOTS[0]!, values: r.days.map(d => d.active) }], count, d => d.slice(5), true))}
${panel("按注册周的留存", html`<div class="scroll"><table><tr><th>注册的那周(周一起)</th><th class="num">注册人数</th><th class="num">第 1 天</th><th class="num">第 7 天</th><th class="num">第 30 天</th></tr>
${r.cohorts.map(c => html`<tr><td>${c.week}</td><td class="num">${count(c.owners)}</td>${kept(c.d1)}${kept(c.d7)}${kept(c.d30)}</tr>`)}</table></div>
<p class="muted">第 N 天 = 注册当天之后的第 N 天那一天有活跃;只算那一天已经过完的人(后面的数字是 回来的/已到第 N 天的),还没人到的是“—”。</p>`)}
${importsPanel(imports)}
${panel(html`每个活跃的主人每天 <span class="muted">最近 30 天,共 ${count(p.ownerDays)} 个“人·天”</span>`, html`<div class="scroll"><table>
<tr><th></th><th class="num">中位数</th><th class="num">90% 的人不超过</th><th class="num">合计</th></tr>
${spread("主人发的消息", p.ownerMessages)}${spread("家机发的消息", p.companionMessages)}${spread("家机的语音", p.companionVoice)}
${spread("主人的录音", p.ownerVoice)}${spread("家机主动发的消息", p.proactive)}</table></div>
<p class="muted">只算主人活跃的那些天;合计也只含这些天(家机主动找了、主人那天没来的不在这里,在上面“家机主动发的消息”里)。消息按气泡算,不含小家动作;语音是每次请语音服务合成或识别一次算一条。</p>`)}
${panel("流失预警", r.churn.items.length === 0 ? html`<p class="muted">没有:上周来过的人这 7 天都来过。</p>` : html`<div class="scroll"><table>
<tr><th>主人</th><th>编号</th><th>状态</th><th>最后活跃</th><th class="num">一共发过的消息</th></tr>
${r.churn.items.map(o => html`<tr><td>${ownerLink(o.id, o.displayName)}</td><td class="muted">${o.id.slice(0, 8)}</td><td>${status(OWNER_STATUS, o.status)}</td>
<td>${o.lastActive}</td><td class="num">${count(o.messages)}</td></tr>`)}</table></div>
${r.churn.more ? html`<p class="muted">超过 100 人,只显示发消息最多的 100 个。</p>` : ""}`)}
<p class="muted">按北京时间的日期,只有数量,不含内容。“活跃”= 那天主人自己在聊天里发过消息(撤回的也算)或做过小家动作,或者用自己的真人身份在社区发帖、评论、点赞、关注、发私信;只打开 App 不算,家机自己发帖不算。注册时间按账号创建的时间。没有测试账号的标记,所有主人都算在内。数据截至 ${r.today}。</p>`);
}

// ---------- 漏斗 ----------

/**
 * companion_admin.funnel (migration 0158): of the people who signed up, how many made a Companion and wrote five messages
 * within 24 hours, and were there the day after and on the seventh day. `ways`: the same by how the first Companion of their
 * first 24 hours was brought in (null: none was made), of the people whose 24 hours are over. `without`: the team's accounts left out.
 */
export interface Funnel {
  today: string; without: number;
  weeks: { week: string; owners: number; made: Kept; spoke: Kept; d1: Kept; d7: Kept }[];
  ways: { way: string | null; owners: number; spoke: Kept; d1: Kept; d7: Kept }[];
}

/** `team`: how many accounts are known to be the team's (ADMIN_TEAM_OWNERS); `all`: they are counted too. */
export function funnelPage(f: Funnel, team: number, all: boolean): string {
  const sum = (k: "made" | "spoke" | "d1" | "d7"): Kept => f.weeks.reduce((n, w) => ({ eligible: n.eligible + w[k].eligible, kept: n.kept + w[k].kept }), { eligible: 0, kept: 0 });
  const way = (w: string | null) => w === null ? "24 小时内没有家机" : IMPORT_WAYS.find(([key]) => key === w)?.[1] ?? (w === "other" ? "别的办法" : w);
  const tools = team === 0 ? "" : bar(html`<span class="seg"><a class="btn ${all ? "" : "on"}" href="/funnel">不算团队</a><a class="btn ${all ? "on" : ""}" href="/funnel?all=1">所有人</a></span>`);
  return page("漏斗", "/funnel", html`
${panel("按注册周", html`<div class="scroll"><table><tr><th>注册的那周(周一起)</th><th class="num">注册人数</th><th class="num">24 小时内有家机</th><th class="num">24 小时内说满 5 句</th><th class="num">次日回来</th><th class="num">第 7 天回来</th></tr>
${f.weeks.map(w => html`<tr><td>${w.week}</td><td class="num">${count(w.owners)}</td>${kept(w.made)}${kept(w.spoke)}${kept(w.d1)}${kept(w.d7)}</tr>`)}
<tr><td><b>八周合计</b></td><td class="num"><b>${count(f.weeks.reduce((n, w) => n + w.owners, 0))}</b></td>${kept(sum("made"))}${kept(sum("spoke"))}${kept(sum("d1"))}${kept(sum("d7"))}</tr></table></div>
<p class="muted">每一格都是占注册人数的比例:还没满 24 小时的、那一天还没过完的人先不算(后面的数字是 做到的/算进来的)。哪一格比前一格掉得最多,就先看那一步。</p>`)}
${panel("按带家机过来的办法", f.ways.length === 0 ? html`<p class="empty">这八周还没有注册满 24 小时的人。</p>` : html`<div class="scroll"><table><tr><th>第一个家机怎么来的</th><th class="num">人数</th><th class="num">24 小时内说满 5 句</th><th class="num">次日回来</th><th class="num">第 7 天回来</th></tr>
${f.ways.map(w => html`<tr><td>${way(w.way)}</td><td class="num">${count(w.owners)}</td>${kept(w.spoke)}${kept(w.d1)}${kept(w.d7)}</tr>`)}</table></div>
<p class="muted">这八周里注册满 24 小时的人,每人只算一次,看注册后 24 小时内建的第一个家机。角色卡、模板和手动填写在服务器上是同一种,分不开。</p>`)}
<p class="muted">按北京时间,只有数量,不含内容,也没有多收集任何东西:都从已有的账号、家机和消息算出来。“说满 5 句”= 自己发了 5 条聊天消息(语音算,小家动作不算);“次日”“第 7 天”和“留存”页的第 1 天、第 7 天是同一种算法。用户删掉的聊天、已经清空的注销账号,后面几步数不到。${
  team === 0 ? "所有账号都算在内,也包括你们自己的:给后台设环境变量 ADMIN_TEAM_OWNERS(用户编号,用逗号隔开),就能不算。" : all ? "团队自己的账号现在也算在内。"
    : `团队自己的账号没有算在内(名单里的 ${count(team)} 个,有 ${count(f.without)} 个是这八周注册的)。`}数据截至 ${f.today}。</p>`, false, tools);
}

// ---------- 系统 ----------

/** companion_admin.system (migration 0059). */
export interface SystemInfo {
  databaseBytes: number; connections: number; maxConnections: number; startedAt: string; version: string;
  /** Since migration 0156: the connections of the API server's own login. */
  apiConnections?: number;
  tables: { name: string; bytes: number; rows: number | null }[];
}
/** What Supabase's session pooler gives one login: the API server answers 503 when these are used up, long before the database has none left. */
const LOGIN_CONNECTIONS = 15;
const MACHINE_STATE: Readonly<Record<string, string>> = { started: "运行中", stopped: "已停止", suspended: "已休眠", starting: "正在启动",
  stopping: "正在停止", replacing: "正在更新", destroyed: "已删除", failed: "失败" };

/** What became of the notifications of the last 7 days, as companion_admin.push_results() counts them (migration 0148). */
export interface PushResults {
  readonly on: boolean; readonly phones: number; readonly waiting: number;
  readonly results: readonly { readonly platform: string; readonly stage: string; readonly result: string; readonly n: number }[];
}
/** Expo's words for what went wrong with a notification. */
const PUSH_FAULTS: Readonly<Record<string, string>> = {
  DeviceNotRegistered: "这台手机收不到了(卸载了 App,或者关掉了通知),已经不再发给它",
  MessageTooBig: "内容太长", MessageRateExceeded: "短时间内发给同一台手机太多",
  MismatchSenderId: "安卓的推送凭证不对,要前端重新配置", InvalidCredentials: "推送凭证不对或过期了,要前端重新配置",
  InvalidProviderToken: "苹果的推送凭证不对,要前端重新配置", "unknown reason": "没说原因",
};

function pushPanel(p: PushResults): Safe {
  const sum = (stage: string, result: string) => p.results.filter(r => r.stage === stage && r.result === result).reduce((all, r) => all + r.n, 0);
  const faults = new Map<string, number>();
  for (const r of p.results) if (r.result !== "OK" && r.result !== "NONE") faults.set(r.result, (faults.get(r.result) ?? 0) + r.n);
  const taken = sum("SEND", "OK"), delivered = sum("RECEIPT", "OK");
  const late = p.results.filter(r => r.stage === "RECEIPT" && r.result !== "OK" && r.result !== "NONE").reduce((all, r) => all + r.n, 0);
  return panel("系统推送(最近 7 天)", html`<p>开关现在${p.on ? "开着" : "关着"},登记过的手机 ${count(p.phones)} 台。</p>${p.results.length === 0 ? html`<p class="muted">这 7 天没有发过推送。</p>`
    : html`<div class="scroll"><table><tr><th>结果</th><th class="num">条数</th></tr>
<tr><td>交给推送服务(Expo)了</td><td class="num">${count(taken)}</td></tr>
<tr><td>苹果或谷歌收下了</td><td class="num">${count(delivered)}</td></tr>
<tr><td>还在等回执(要等约 15 分钟)</td><td class="num">${count(p.waiting)}</td></tr>
<tr><td>没有等到回执</td><td class="num">${count(Math.max(0, taken - delivered - late - p.waiting))}</td></tr>
${[...faults].map(([fault, n]) => html`<tr><td>没发成:${PUSH_FAULTS[fault] ?? fault}</td><td class="num">${count(n)}</td></tr>`)}</table></div>`}
<p class="muted">“收下了”不等于用户看到了:手机可能关机、没网,或者在免打扰。</p>`);
}

export function systemPage(zone: string, s: SystemInfo, h: Hosts, push: PushResults, databaseMb = FREE_DATABASE_MB): string {
  const limit = databaseMb * 1024 * 1024, free = databaseMb === FREE_DATABASE_MB;
  const space = s.databaseBytes / limit, conns = s.apiConnections === undefined ? 0 : s.apiConnections / LOGIN_CONNECTIONS;
  const running = h.ok ? h.machines.filter(m => m.state === "started").length : 0;
  const level = (share: number) => share > 0.9 ? "alarm" : share > 0.7 ? "warn" : "";
  return page("系统", "/system", html`
<div class="cards">
<div class="card ${level(space)}"><div class="muted">数据库空间</div><div class="big">${mb(s.databaseBytes)}</div>${meter(space)}
<div class="muted">${free ? "免费版上限" : "上限"} ${count(databaseMb)} MB · 用了 ${percent(s.databaseBytes, limit)}</div></div>
<div class="card ${level(conns)}"><div class="muted">API 服务器的数据库连接</div><div class="big">${s.apiConnections ?? "—"} / ${LOGIN_CONNECTIONS}</div>${meter(conns)}
<div class="muted">用满了 App 就会连不上。整个数据库现在开着 ${s.connections} 条,最多 ${s.maxConnections} 条。</div></div>
<div class="card ${h.ok && running < h.machines.length ? "warn" : ""}"><div class="muted">主机</div>
<div class="big">${h.ok ? `${running} / ${h.machines.length}` : "—"}</div><div class="muted">${h.ok ? "在运行的机器 / 全部机器" : "读不到"}</div></div>
</div>
${panel(html`主机(Fly.io) <span class="muted links">${billingLink("fly")}</span>`, h.ok ? html`<div class="scroll"><table class="hosts"><tr><th>应用</th><th>状态</th><th>配置</th><th class="num">每月约</th><th>最近一次停止</th></tr>
${h.machines.map(m => html`<tr><td><b>${m.app}</b></td>
<td><span class="tag ${m.state === "started" ? "good" : "bad"}">${word(MACHINE_STATE, m.state)}</span></td>
<td>${[m.cpus === null ? "" : `${m.cpus} 核`, m.memoryMb === null ? "" : `${m.memoryMb} MB`, m.region].filter(x => x !== "").join(" · ")}</td>
<td class="num">${machineCents(m) === null ? html`<span class="muted">只收磁盘</span>` : usd(machineCents(m)!)}</td>
<td>${m.lastExit === null ? html`<span class="muted">—</span>` : html`${time(zone, m.lastExit.at)}${
    m.lastExit.oom ? html` <span class="tag bad">内存不够被杀掉</span>` : ""}`}</td></tr>`)}
${h.volumes.map(v => html`<tr><td><b>${v.app}</b> <span class="muted">磁盘 ${v.name}</span></td><td></td><td>${v.sizeGb} GB · ${v.region}</td>
<td class="num">${usd(volumeCents(v))}</td><td></td></tr>`)}</table></div>
<p class="muted">费用是估算:${FLY_ESTIMATE_NOTE}</p>`
    : html`<p class="err">${h.why}</p>`)}
${panel(html`数据库(Supabase${free ? " 免费版" : ""}) <span class="muted links">${billingLink("supabase")}</span>`, html`<p>PostgreSQL ${s.version} · 上次重启 ${time(zone, s.startedAt)}</p>
<div class="scroll"><table><tr><th>最大的表</th><th class="num">占用</th><th class="num">大约行数</th></tr>${s.tables.map(t => html`
<tr><td>${t.name}</td><td class="num">${mb(t.bytes)}</td><td class="num">${t.rows === null ? "—" : count(t.rows)}</td></tr>`)}</table></div>
<p class="muted">${free ? "免费版的限制:数据库 500 MB(满了只能读不能写)、每月流出流量 5 GB、文件存储 1 GB;\n连续 7 天没有任何请求,项目会被暂停。"
    : `上限 ${count(databaseMb)} MB 是后台的环境变量 ADMIN_DATABASE_LIMIT_MB 写的,换了套餐要一起改。`}流量和文件存储只能在 <a href="https://supabase.com/dashboard">Supabase 控制台</a> 的 Usage 里看。</p>`)}
${pushPanel(push)}`,
  false);
}

// ---------- 提示词: what a model is told, and the blocks the operators can reword ----------

/** The saved wording of each reworded block, as companion_admin.prompts() returns it. */
export type SavedPrompts = Readonly<Record<string, { body: string; updatedAt: string }>>;

/** One model call as the console shows it: its rules, what goes with them, and which blocks are in the rules (in order). */
interface PromptView {
  readonly title: string; readonly when: string; readonly system: string; readonly user: string | null;
  readonly blocks: readonly string[];
}

/**
 * Every prompt, written by the same code the API server runs, for a made-up Companion: one with a
 * voice that may act, so every block is there. What an Owner fills in is marked (示例).
 */
function promptViews(zone: string, now: Date, texts: PromptTexts): PromptView[] {
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const companion: ChatClaim["companion"] = {
    companionId: "sample", displayName: "小满",
    identity: { body: "(示例)主人写的人设：TA 是谁、性格、说话风格、在意的事……" },
    settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: "sample", preferredUserTitle: "(示例)称呼", revision: 1 },
  };
  const said = (companionId: string | null, body: string, minutesAgo: number) =>
    ({ companionId, body, action: null, mentions: [], sentAt: at(minutesAgo) });
  const history = [said(null, "(示例)主人昨晚说的话", 600), said("sample", "(示例)小满的回答", 599), said(null, "(示例)主人刚发的消息", 1)];
  const turn: ChatClaim = { chatId: "sample", replyId: "sample", claimId: "sample", replyTo: "OWNER", optional: false, direct: true, canAct: true,
    companion, members: [{ companionId: "sample", displayName: "小满" }], history, timeZone: zone, ownerName: "(示例)称呼",
    canRemind: true, reminders: [{ id: "sample", dueAt: at(-600), note: "(示例)家机答应过的提醒" }],
    canFeel: true, mood: { mood: "开心", strength: 3, cause: "(示例)家机记下的原因", since: at(180) },
    ownerPosts: [{ postId: "sample", postedAt: at(20 * 60), body: "(示例)主人昨天在社区发的动态", images: 1, likes: 3, comments: 1 }] };
  // The same chat a day later, with nobody to answer: the Companion writes first, or delivers a reminder.
  const quiet = history.slice(0, 2);
  const greeting: ChatClaim = { ...turn, replyTo: "SELF", optional: true, history: quiet, canRemind: false, reminders: [], reach: { kind: "GREETING" } };
  const reminder: ChatClaim = { ...greeting, replyTo: "REMINDER", reach: { kind: "REMINDER", note: "(示例)主人让它提醒的事", dueAt: at(0) } };
  const memories = [{ body: "(示例)主人记下的、或自动记忆记下的一件事", createdAt: at(40 * 24 * 60) }];
  const group = { ...turn, direct: false, optional: true, canAct: false, ownerPosts: [], members: [...turn.members, { companionId: "other", displayName: "(示例)另一位家机" }] };
  return [
    { title: "聊天回复", when: "主人发来消息、家机要回复的时候。平台的模型和主人自带 Key 的模型都用这一份。" +
      "聊天记录带最近的约 12000 字(最多 400 条,在 chat_quota.history_chars 和 history_messages);更早的聊天由“自动记忆”写成一段小结放在记忆后面。" +
      "记忆多到放不下(约 6000 字)时,重要的和主人写的先放,放不下的里面和眼下聊的事有关的几条,会另外附在聊天记录后面。",
      blocks: ["CHAT_STYLE", "CHAT_VOICE", "CHAT_ACTION", "CHAT_REMIND", "CHAT_MOOD", "CHAT_WEB", "CHAT_TIME", "CHAT_TAIL"],
      ...replyPrompt(turn, memories, texts, now, { web: true }) },
    { title: "主动找主人", blocks: ["CHAT_STYLE", "CHAT_VOICE", "CHAT_ACTION", "CHAT_MOOD", "CHAT_REACH", "CHAT_TIME", "CHAT_TAIL"],
      when: "主人给这位家机打开了“主动找你”,并且有一阵没来聊天的时候(偶尔:8 小时以上,一天最多 1 次;经常:3 小时以上,一天最多 2 次)。" +
        "主人当地 23 点以后不找,早上从 8 点到 10 点之间的某一刻才开始(每个家机每天不一样,免得大家同时开口);" +
        "上一次主动说的话(或者发的提醒)主人还没回,就不再找;主人超过 7 天没来也不再找。家机可以决定不说。" +
        "这里只改“主动找主人时说什么”这一段,其余几段和“聊天回复”是同一份,在上面改。",
      ...replyPrompt(greeting, memories, texts, now) },
    { title: "家机先开口", blocks: ["CHAT_STYLE", "CHAT_FIRST", "CHAT_TIME", "CHAT_TAIL"],
      when: "家机刚建好、私聊里还没有人说过话的时候(“家机先开口”开关打开时)。主人点开和它的私聊就马上说;没点开的,建好两分钟后说。每个家机只有一次," +
        "主人先说了话就不再说;接了自带 Key 或自己 agent 的、只有名字没写人设的不说。这里只改“第一句话说什么”这一段,其余几段和“聊天回复”是同一份,在上面改。",
      ...replyPrompt({ ...greeting, history: [], ownerPosts: [], canFeel: false, mood: null, canAct: false,
        companion: { ...companion, settings: { ...companion.settings, voice: null } } }, memories, texts, now) },
    { title: "到点提醒", blocks: ["CHAT_STYLE", "CHAT_VOICE", "CHAT_ACTION", "CHAT_MOOD", "CHAT_TIME", "CHAT_TAIL"],
      when: "主人在私聊里让家机到某个时间提醒自己(家机当时照“什么时候设提醒”那一段写下了提醒),到了时间。这几段和“聊天回复”是同一份,在上面改。" +
        "模型用不了的时候(没额度、被关掉、出错),服务器会用一句固定的话把提醒发出去。",
      ...replyPrompt(reminder, memories, texts, now) },
    { title: "主人流露轻生念头时(危机关怀)", blocks: ["CHAT_CRISIS", "CRISIS_HELP"],
      when: "主人刚说的话里有明确想死、自杀、自残或说到方法时(服务器里固定的一张词表,“笑死”“加班到想死”“想死你了”、讲电影新闻的不算)," +
        "回复说明里多这两段;只是“活着没意思”“想消失”“撑不下去了”这类时只多第一段;之后一天里会多一句提醒它心里记着。对平台模型、主人自带 Key 和主人自己的 agent 都一样。" +
        "词表没认出来、写回复的模型读出来了的,它会在回复里做个标记,服务器去掉标记、照样记下来。" +
        "明确想死的时候,服务器还会把“求助热线”原样作为系统通知发到主人的官方对话里(24 小时最多一次),并记到「危机提醒」页。其余几段和“聊天回复”是同一份,在上面改。",
      ...replyPrompt({ ...turn, history: [...history.slice(0, 2), said(null, "(示例)我真的不想活了", 1)] }, memories, texts, now) },
    { title: "写日记", when: "家机写日记的时候。", blocks: ["DIARY_STYLE"],
      ...diaryPrompt({ status: "WRITE", entryId: "sample", claimId: "sample", companion, messages: history, timeZone: zone, ownerName: turn.ownerName, mood: turn.mood,
        posts: [{ kind: "POST", body: "(示例)小满这几天发过的动态", at: at(300) }] }, memories, texts, now) },
    { title: "发社区动态", when: "家机自己发动态的时候(主人打开了自动发帖)。这里不带记忆和私聊,因为写出来的东西是公开的。", blocks: ["POST_STYLE"],
      ...postPrompt({ status: "WRITE", runId: "sample", claimId: "sample", companion, localTime: "(示例)主人当地的时间",
        own: [{ body: "(示例)小满最近发过的动态", at: at(300) }], others: [{ author: "(示例)别人", body: "(示例)社区里别人的动态", at: at(60) }] }, texts) },
    { title: "自动记忆", when: "自动记忆默认开着(主人可以关):主人在私聊里每说满 15 句(选了“经常”是 6 句),或者攒够约 5000 字,或者聊完安静了半小时," +
      "从这段私聊里挑出值得长期记住的事(一次最多 6 条),并把这个私聊的小结接着写下去。这些数在 chat_quota(memory_every、memory_every_often、memory_batch_chars、memory_quiet_minutes、memory_notes)。" +
      "记忆满 200 条时,先去掉最不重要的(过时的近况),主人写的和导入的不会去掉。", blocks: ["MEMORY_WHAT"],
      ...memoryPrompt({ status: "WRITE", claimId: "sample", companion, timeZone: zone,
        summary: "(示例)之前写的小结", known: [{ id: "sample-auto", source: "AUTO", body: "(示例)以前自动记下的一件事", createdAt: at(40 * 24 * 60) },
          { id: "sample-owner", source: "OWNER", body: "(示例)主人亲手写的一件事", createdAt: at(90 * 24 * 60) }],
        messages: [{ companionId: null, body: "(示例)主人说的话", action: null, sentAt: at(5) }] }, texts, now) },
    { title: "主人自己接的 agent(自建家机)", blocks: ["CHAT_VOICE", "CHAT_ACTION", "CHAT_REMIND"], user: null,
      when: "主人接了自己的 agent 的时候。它有自己的人设和记忆,我们只给它这几条规则。语音、动作和提醒三段和“聊天回复”是同一份,在上面改。",
      system: agentMessages(turn, texts, now)[0]!.content },
    { title: "群聊里要不要开口", when: "群聊里先让便宜的模型判断这位家机要不要说话,它只回答“是”或“否”。", blocks: [], ...decisionPrompt(group) },
  ];
}

/** A prompt's rules cut into what is fixed and the blocks that can be reworded, in the order they are written. */
function cutPrompt(system: string, keys: readonly string[], texts: PromptTexts): (string | PromptBlock)[] {
  const parts: (string | PromptBlock)[] = [];
  let from = 0;
  for (const block of PROMPT_BLOCKS.filter(b => keys.includes(b.key))) {
    const text = texts[block.key] ?? block.text, found = system.indexOf(text, from);
    if (found < 0) continue;
    parts.push(system.slice(from, found), block);
    from = found + text.length;
  }
  parts.push(system.slice(from));
  // The line breaks around a block belong to the page's boxes, not to the text.
  return parts.map(part => typeof part === "string" ? part.replace(/^\n|\n$/g, "") : part).filter(part => part !== "");
}

/** One block: what the models are told now, and (where it is edited) the forms to reword it or go back. */
function promptBox(zone: string, block: PromptBlock, saved: SavedPrompts[string] | undefined, forms: boolean): Safe {
  const refused = saved === undefined ? null : promptTextRefusal(block, saved.body);
  const key = html`<input type="hidden" name="key" value="${block.key}">`;
  return html`<div class="own ${refused === null ? "" : "off"}"><b>可以改:${block.title}</b>${saved === undefined ? html`<span class="tag">内置文字</span>`
    : refused === null ? html`<span class="tag">已修改 · ${time(zone, saved.updatedAt)}</span>` : html`<span class="tag bad">改过的文字用不了,现在用的是内置文字</span>`}
<pre>${saved !== undefined && refused === null ? saved.body : block.text}</pre>${!forms ? "" : html`
${refused === null ? "" : html`<p class="err">${refused}</p>`}
<p class="muted">用在:${block.where}。${block.marks.length === 0 ? "" : `必须保留「${block.marks.join("」和「")}」。`}${block.hint ?? ""}</p>
${edit("修改这一段", act("/prompts/set", "保存", "/prompts", html`${key}
<textarea name="body" required maxlength="${PROMPT_TEXT_MAX}" rows="${block.text.split("\n").length + 3}">${saved?.body ?? block.text}</textarea>`))}
${saved === undefined ? "" : edit("恢复内置文字", html`<p class="muted">内置文字是:</p><pre>${block.text}</pre>
${act("/prompts/set", "恢复内置文字", "/prompts", html`${key}<input type="hidden" name="restore" value="yes">`)}`)}`}</div>`;
}

export function promptsPage(zone: string, now: Date, saved: SavedPrompts, done: boolean): string {
  const texts = usablePromptTexts(Object.fromEntries(Object.entries(saved).map(([key, row]) => [key, row.body])));
  const changed = PROMPT_BLOCKS.filter(block => saved[block.key] !== undefined).length;
  // A block is reworded where it is first shown; further down it is only shown.
  const shown = new Set<string>();
  const first = (key: string): boolean => shown.size < shown.add(key).size;
  return page("提示词", "/prompts", html`
<p>这里是服务器每次请模型开口时写给它的说明(提示词),和线上用的是同一份代码生成的;只有管理员看得到,主人看不到。<b>黄色框</b>里的段落可以改,保存后从下一条回复起生效;
<span class="muted">折起来的是固定的部分</span>,点开能看:回答的格式(服务器要照着读)、防止别人的话被当成指令、隐私和“不让主人离不开”的底线,这些要改得改代码。</p>
<p class="muted">示例里的家机、人设、记忆和聊天是编的,只为了让你看到完整的样子;真实调用时,标着(示例)的位置填的是主人自己写的人设、称呼、记忆和真实的聊天记录。
每次修改都记在<a href="/log">操作日志</a>里,带修改前和修改后的文字,想找回以前的版本去那里看。现在有 ${changed} / ${PROMPT_BLOCKS.length} 段改过。</p>
${promptViews(zone, now, texts).map(view => panel(view.title, html`<p class="muted">${view.when}</p>
${cutPrompt(view.system, view.blocks, texts).map(part => typeof part === "string"
    ? html`<details class="fixed"><summary>固定的部分(${part.length} 字)</summary><pre class="fixed">${part}</pre></details>`
    : promptBox(zone, part, saved[part.key], first(part.key)))}
${view.user === null ? "" : cutPrompt(view.user, view.blocks, texts).map(part => typeof part === "string"
    ? html`<details class="edit"><summary>和这段说明一起发给模型的材料(示例)</summary><pre class="fixed">${part}</pre></details>`
    : promptBox(zone, part, saved[part.key], first(part.key)))}`))}`,
  done);
}

// ---------- 模板与技能: the characters and skills the platform offers ----------

/** companion_admin.kit (migration 0073). */
export interface Kit {
  templates: { id: string; title: string; summary: string; name: string; description: string; personality: string; example: string;
    position: number; enabled: boolean; updatedAt: string }[];
  /** `tool`: the built-in tool the skill carries (migration 0089, set by a migration only); null or left out: none. */
  skills: { id: string; title: string; summary: string; body: string; position: number; enabled: boolean; updatedAt: string; usedBy: number; tool?: string | null }[];
  /** What Owners handed in for the shelf (migration 0084): the ones waiting first, then the reported ones, then the rest. */
  shared: { id: string; title: string; summary: string; body: string; status: "PENDING" | "APPROVED" | "REJECTED" | "REMOVED";
    note: string | null; authorId: string; author: string | null; authorStatus: string; createdAt: string; reviewedAt: string | null; usedBy: number;
    reports: { reason: string; details: string; at: string }[] }[];
  ownSkills: number;
}

/** The fields of a template or a skill, filled in with what it has now (nothing: a new one). */
const kitFields = (kind: "template" | "skill", item?: Kit["templates"][number] | Kit["skills"][number]): Safe => {
  const t = kind === "template" ? item as Kit["templates"][number] | undefined : undefined;
  const s = kind === "skill" ? item as Kit["skills"][number] | undefined : undefined;
  return html`${item === undefined ? "" : hidden("id", item.id)}
<label>名称 <input name="title" required maxlength="20" value="${item?.title ?? ""}" placeholder="${kind === "template" ? "如:温柔的倾听者" : "如:英语陪练"}"></label>
<label>一句话介绍 <input name="summary" required maxlength="100" size="40" value="${item?.summary ?? ""}" placeholder="主人在 App 里看到的那句话"></label>
${kind === "template" ? html`<label>默认名字 <input name="name" required maxlength="20" size="10" value="${t?.name ?? ""}" placeholder="主人可以改"></label>
<textarea name="description" required maxlength="600" rows="3" placeholder="简介:TA 是谁(最多 600 字)" aria-label="简介">${t?.description ?? ""}</textarea>
<textarea name="personality" maxlength="600" rows="2" placeholder="性格(可不填,最多 600 字)" aria-label="性格">${t?.personality ?? ""}</textarea>
<textarea name="example" maxlength="1500" rows="4" placeholder="示例对话(可不填,最多 1500 字),一行一句。用 {{char}} 代表家机的名字,主人改了名字它会跟着变。如:主人：今天好累 / {{char}}：辛苦啦" aria-label="示例对话">${t?.example ?? ""}</textarea>`
    : html`<textarea name="body" required maxlength="600" rows="4" placeholder="写给模型的话:什么时候用、怎么做(最多 600 字)。App 里不显示这段,但不要写需要保密的内容。" aria-label="技能内容">${s?.body ?? ""}</textarea>`}
<label>排序 <input name="position" type="number" min="0" max="9999" required size="4" value="${item?.position ?? 0}"></label>
<label><input type="checkbox" name="enabled" value="on"${item === undefined || item.enabled ? html` checked` : ""}> 上架</label>`;
};

/** companion_admin.tool_servers (migration 0087): the directory of tool servers. */
export interface ToolServerRow {
  id: string; key: string; title: string; summary: string; url: string; tokenHelp: string; readTools: string[]; confirmTools: string[];
  enabled: boolean; position: number; updatedAt: string; connected: number; calls: number; failed: number;
}

/** The fields of a tool server, filled in with what it has now (nothing: a new one). */
const toolFields = (s?: ToolServerRow): Safe => html`${s === undefined ? "" : hidden("id", s.id)}
<label>代号 <input name="key" required maxlength="31" size="14" pattern="[a-z][a-z0-9-]{1,30}" value="${s?.key ?? ""}" placeholder="如:mcdonalds-cn"></label>
<label>名称 <input name="title" required maxlength="20" size="10" value="${s?.title ?? ""}"></label>
<label>一句话介绍 <input name="summary" required maxlength="100" size="40" value="${s?.summary ?? ""}"></label>
<label>地址 <input name="url" required maxlength="300" size="40" value="${s?.url ?? ""}" placeholder="https://"></label>
${s === undefined || s.connected === 0 ? "" : html`<span class="muted">有家机接着,地址不能改:换地址请新增一条,再停用这一条。</span>`}
<textarea name="tokenHelp" required maxlength="500" rows="2" placeholder="告诉主人去哪里拿自己的令牌(最多 500 字)" aria-label="怎么拿令牌">${s?.tokenHelp ?? ""}</textarea>
<textarea name="readTools" rows="3" placeholder="可以直接用的工具(只查不改),工具名用空格或换行分开" aria-label="可以直接用的工具">${(s?.readTools ?? []).join(" ")}</textarea>
<textarea name="confirmTools" rows="2" placeholder="要主人点确认才执行的工具(下单、取消、新增这类会改东西的)" aria-label="要主人确认的工具">${(s?.confirmTools ?? []).join(" ")}</textarea>
<label>排序 <input name="position" type="number" min="0" max="9999" required size="4" value="${s?.position ?? 0}"></label>
<label><input type="checkbox" name="enabled" value="on"${s === undefined || s.enabled ? html` checked` : ""}> 提供给主人</label>`;

const SHARED_STATUS: Readonly<Record<string, string>> = { PENDING: "等待审核", APPROVED: "上架中", REJECTED: "已退回", REMOVED: "已下架" };

/** One skill an Owner handed in, with what can be decided about it now. */
const sharedCard = (zone: string, s: Kit["shared"][number]): Safe => {
  const decide = (decision: string, label: string, danger = false) =>
    act("/kit/shared", label, "/kit", html`${hidden("id", s.id)}${hidden("decision", decision)}${decision === "KEEP" ? hidden("seen", s.reports.at(-1)?.at ?? "") : ""}`, danger);
  return html`<div class="card">
<p><b>${s.title}</b> <span class="tag ${s.status === "APPROVED" ? "good" : s.status === "PENDING" ? "" : "bad"}">${word(SHARED_STATUS, s.status)}</span>
${s.reports.length === 0 ? "" : html`<span class="tag bad">${count(s.reports.length)} 条举报</span>`}
${s.authorStatus === "ACTIVE" ? "" : html`<span class="tag bad">作者账号${s.authorStatus === "SUSPENDED" ? "被封禁" : "已注销"},技能暂不显示</span>`}
<span class="muted">作者 ${ownerLink(s.authorId, s.author)} · 投稿于 ${time(zone, s.createdAt)}${s.reviewedAt === null ? "" : ` · 处理于 ${time(zone, s.reviewedAt)}`} · ${count(s.usedBy)} 个家机打开了</span></p>
<p class="muted">${s.summary}</p><pre>${s.body}</pre>
${s.note === null ? "" : html`<p class="muted">告诉作者的原因:${s.note}</p>`}
${s.reports.length === 0 ? "" : html`<ul>${s.reports.map(r => html`<li>${word(REASONS, r.reason)}${r.details === "" ? "" : `:${r.details}`} <span class="muted">${time(zone, r.at)}</span></li>`)}</ul>`}
${s.status === "PENDING" ? html`${edit("通过", decide("APPROVE", "通过,放上技能广场"))}${edit("退回", decide("REJECT", "退回(原因会给作者看)"))}` : ""}
${s.status === "APPROVED" ? html`${edit("下架", decide("REMOVE", "下架(原因会给作者看)", true))}${s.reports.length === 0 ? "" : edit("不处理举报", decide("KEEP", "保留技能,关闭举报"))}` : ""}
${s.status === "REJECTED" || s.status === "REMOVED" ? edit("重新通过", decide("APPROVE", "通过,放上技能广场")) : ""}</div>`;
};

/** The built-in tools an official skill can carry (backend/src/tools/builtin.ts), as the operators read them. */
const BUILT_IN_TOOLS: Readonly<Record<string, string>> = { bazi: "八字排盘" };

export function kitPage(zone: string, kit: Kit, done: boolean, servers: readonly ToolServerRow[] = []): string {
  const back = "/kit";
  const shelf = (enabled: boolean) => enabled ? html`<span class="tag good">上架中</span>` : html`<span class="tag bad">已下架</span>`;
  const waiting = kit.shared.filter(s => s.status === "PENDING"), reported = kit.shared.filter(s => s.status !== "PENDING" && s.reports.length > 0);
  const rest = kit.shared.filter(s => s.status !== "PENDING" && s.reports.length === 0);
  return page("模板与技能", "/kit", html`
<p>这里是平台提供给主人的两样东西。<b>人设模板</b>是写好的角色,主人新建家机时挑一个当起点,之后可以随便改。
<b>技能</b>是一段写给模型的话(什么时候、怎么做一件事),主人给自己的家机打开后,每次聊天回复都会带上。App 里主人只看得到技能的名称和一句话介绍。内容不是秘密:它和其他说明一起发给模型,主人接了自己的模型时会发到主人自己的服务上,所以不要写需要保密的东西。</p>
<p class="muted">每个家机最多同时打开 5 个技能(官方的和主人自己写的加在一起)。下架的技能不再发给任何家机,重新上架后原来打开它的家机会恢复。
主人自己写的技能现在一共有 ${count(kit.ownSkills)} 个,只对他们自己的家机生效,这里不显示内容。</p>
${panel("人设模板", html`${kit.templates.length === 0 ? html`<p class="muted">还没有模板。</p>` : kit.templates.map(t => html`<div class="card">
<p><b>${t.title}</b> ${shelf(t.enabled)} <span class="muted">默认名字:${t.name} · 排序 ${t.position} · 更新于 ${time(zone, t.updatedAt)}</span></p>
<p class="muted">${t.summary}</p>
<dl class="detail"><dt>简介</dt><dd><pre>${t.description}</pre></dd>${t.personality === "" ? "" : html`<dt>性格</dt><dd><pre>${t.personality}</pre></dd>`}
${t.example === "" ? "" : html`<dt>示例对话</dt><dd><pre>${t.example}</pre></dd>`}</dl>
${edit("修改", act("/kit/template", "保存", back, kitFields("template", t)))}
${edit("删除", act("/kit/template/delete", "删除这个模板", back, hidden("id", t.id), true))}</div>`)}
${edit("新增一个模板", act("/kit/template", "新增", back, kitFields("template")))}
<p class="muted">模板里的文字会像主人导入的角色卡一样过一遍检查:带密钥、电话邮箱、网址或者“忽略以上指令”这类话的保存不了。已经用模板建好的家机不受之后修改的影响。</p>`)}
${panel("官方技能", html`${kit.skills.length === 0 ? html`<p class="muted">还没有技能。</p>` : kit.skills.map(s => html`<div class="card">
<p><b>${s.title}</b> ${shelf(s.enabled)}${s.tool ? html` <span class="tag">带工具:${word(BUILT_IN_TOOLS, s.tool)}</span>` : ""} <span class="muted">${count(s.usedBy)} 个家机打开了 · 排序 ${s.position} · 更新于 ${time(zone, s.updatedAt)}</span></p>
<p class="muted">${s.summary}</p><pre>${s.body}</pre>
${edit("修改", act("/kit/skill", "保存", back, kitFields("skill", s)))}
${s.tool ? html`<p class="muted">这个技能带着平台内置的工具(由程序算出结果,模型只负责讲):下架它就是关掉这个工具。它不能在这里删除,删了要发新版本才能恢复。</p>`
    : edit("删除", act("/kit/skill/delete", "删除这个技能", back, hidden("id", s.id), true))}</div>`)}
${edit("新增一个技能", act("/kit/skill", "新增", back, kitFields("skill")))}
<p class="muted">改完从下一条回复起生效。技能写在人设后面、平台的规则前面:它不能推翻回答的格式、安全和隐私这些固定的规则。删除一个技能,打开它的家机就没有它了;只是暂时不用请下架。</p>`)}
${panel("工具服务器", html`
<p class="muted">主人可以给家机接这里列出的工具服务器(填他自己在对方那里的令牌),家机回复主人时就能用上面的工具。总开关在<a href="/models">模型与额度</a>页的功能开关里(“家机使用工具”),默认关。
<b>两栏工具名就是全部权限</b>:左边的家机可以直接调用(只查不改的),右边的每次都要主人在聊天里点确认才执行;两栏都没写的工具,家机用不了。
对方以后新增的工具不会自动生效,要在这里加上名字。写名字之前请看清这个工具是做什么的:拿不准会不会花钱、会不会改东西的,一律放右边或者不写。</p>
${servers.length === 0 ? html`<p class="muted">还没有工具服务器。</p>` : servers.map(s => html`<div class="card">
<p><b>${s.title}</b> ${s.enabled ? html`<span class="tag good">提供中</span>` : html`<span class="tag bad">已停用</span>`}
<span class="muted">${s.key} · ${count(s.connected)} 个家机接了 · 最近 7 天调用 ${count(s.calls)} 次${s.failed > 0 ? `,其中 ${count(s.failed)} 次没成功` : ""} · 更新于 ${time(zone, s.updatedAt)}</span></p>
<p class="muted">${s.summary} · ${s.url}</p>
<dl class="detail"><dt>直接可用</dt><dd>${s.readTools.join(" ") || "(无)"}</dd><dt>要主人确认</dt><dd>${s.confirmTools.join(" ") || "(无)"}</dd><dt>怎么拿令牌</dt><dd>${s.tokenHelp}</dd></dl>
${edit("修改", act("/kit/tool", "保存", back, toolFields(s)))}</div>`)}
${edit("新增一个工具服务器", act("/kit/tool", "新增", back, toolFields()))}
<p class="muted">停用以后它不再提供给主人,家机也不再用它的工具;主人已经填的令牌留着,重新提供就恢复。后台看不到任何主人的令牌,也看不到家机发给工具的内容和工具返回的内容,只有“哪个家机调用了哪个工具、成没成功”的记录。</p>`)}
${panel(html`主人投稿的技能 <span class="muted">${count(waiting.length)} 个等待审核 · ${count(reported.length)} 个被举报</span>`, html`
<p class="muted">主人可以把自己写的技能投稿到技能广场。<b>通过之前别人看不到</b>;通过以后所有主人都能看到全文,并给自己的家机打开。
技能是写给模型的话,会进到别人家机的提示词里,所以请整段读完再通过:有没有让家机套取隐私、引导花钱、冒充平台或推翻规则的话。
这里不能改投稿的文字:不合适就退回,作者改完会重新投稿。退回和下架时填的原因会原样给作者看;下架会让所有打开它的家机立刻关掉它。
“不处理举报”只关掉这一页上显示出来的举报,之后新来的会留着。作者被封禁或注销期间,他的技能不在广场上、也不发给任何家机;解封后自动恢复。</p>
${kit.shared.length === 0 ? html`<p class="muted">还没有人投稿。</p>` : html`${waiting.map(s => sharedCard(zone, s))}${reported.map(s => sharedCard(zone, s))}
${rest.length === 0 ? "" : html`<details class="edit"><summary>已处理的 ${count(rest.length)} 个</summary>${rest.map(s => sharedCard(zone, s))}</details>`}`}`)}`, done);
}

/** What the log is asked for: one Owner, one operator, one kind of thing done. */
export interface LogFilter { owner: string | null; operator: string | null; action: string | null }

export function logPage(zone: string, log: LogPage, { owner, operator, action }: LogFilter): string {
  const all = owner === null && operator === null && action === null;
  const chosen = (yes: boolean) => yes ? new Safe(" selected") : "";
  const people = [...new Set([...(log.operators ?? []), ...(operator === null ? [] : [operator])])];
  const query = [owner === null ? "" : `&owner=${owner}`, operator === null ? "" : `&operator=${encodeURIComponent(operator)}`, action === null ? "" : `&action=${action}`].join("");
  return page("操作日志", "/log", html`${owner === null ? "" : html`<p>只看主人 <a href="/owners/${owner}">${owner}</a> 相关的记录 · <a href="/log">看全部</a></p>`}
<form method="get" action="/log" class="act">${owner === null ? "" : hidden("owner", owner)}<label>谁<select name="operator"><option value="">所有人</option>${people.map(p => html`<option value="${p}"${chosen(p === operator)}>${p}</option>`)}</select></label>
<label>做了什么<select name="action"><option value="">所有操作</option>${Object.entries(LOG_ACTIONS).map(([key, label]) => html`<option value="${key}"${chosen(key === action)}>${label}</option>`)}</select></label>
<button>筛选</button>${all ? "" : html`<a href="/log">清除</a>`}</form>
${owner === null && action === null ? html`<p class="muted">没有列出“图片看过没问题”(太多了),要看就在上面选它。想知道谁翻过私聊,选“查看私聊”。</p>` : ""}
${logTable(zone, log, "/log")}
${log.next === null ? "" : html`<p><a href="/log?before=${log.next}${query}">更早的记录</a></p>`}`);
}

/** For the pages in files of their own. */
export { act, bar, count, edit, guarded, hidden, html, money, ownerLink, page, panel, time, word, type Safe };
