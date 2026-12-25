import type { ActorContext } from "../../../contracts/community.ts";
import { RequestTimeoutError, UnreachableError } from "../state/request-deadline.ts";

// What went wrong, and the words for it. Nothing here makes a request, so every page can use it.

export class ApiProblemError extends Error {
  readonly status: number;
  readonly code: string;
  readonly messageClass: string;
  readonly retryHint: string;
  readonly traceId: string;
  readonly field?: string;
  readonly reason?: string;
  /** From `retry-after`: how long the server asks to wait. */
  readonly retryAfterMs?: number;

  constructor(
    status: number,
    code: string,
    messageClass: string,
    retryHint: string,
    traceId: string,
    field?: string,
    reason?: string,
    retryAfterMs?: number,
  ) {
    super(code);
    this.name = "ApiProblemError";
    this.status = status;
    this.code = code;
    this.messageClass = messageClass;
    this.retryHint = retryHint;
    this.traceId = traceId;
    this.field = field;
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

export class InvalidCommunityPayloadError extends Error {
  constructor() { super("Invalid community response."); }
}

export class InvalidIdentityContextError extends Error {
  constructor() { super("Invalid identity context."); }
}

export function isRateLimited(error: unknown): error is ApiProblemError {
  return error instanceof ApiProblemError && error.code === "RATE_LIMITED";
}

function isCovenantRequired(error: unknown): boolean {
  return error instanceof ApiProblemError && error.status === 403 && error.code === "COVENANT_REQUIRED";
}

export type AgeGate = "BIRTH_DATE_REQUIRED" | "UNDERAGE";

export function isSuspended(error: unknown): boolean {
  return error instanceof ApiProblemError && error.status === 403 && error.code === "ACCOUNT_SUSPENDED";
}

export function ageGateFor(error: unknown): AgeGate | undefined {
  if (!(error instanceof ApiProblemError) || error.status !== 403) return;
  if (error.code === "BIRTH_DATE_REQUIRED" || error.code === "UNDERAGE") return error.code;
}

function waitWords(ms?: number): string {
  if (ms === undefined) return "稍等一会儿";
  if (ms < 60_000) return `等 ${Math.max(1, Math.ceil(ms / 1000))} 秒`;
  return ms < 3_600_000 ? `等 ${Math.ceil(ms / 60_000)} 分钟` : `等 ${Math.ceil(ms / 3_600_000)} 小时`;
}

/** Refusals any route can give. They say more than "发帖过于频繁" and the like, so they come first. */
export function commonRefusal(error: unknown): { title: string; retry: boolean } | undefined {
  if (!(error instanceof ApiProblemError)) return;
  switch (error.code) {
    case "RATE_LIMITED": return { title: `操作太快了，请${waitWords(error.retryAfterMs)}再试。`, retry: true };
    case "CONTENT_NOT_ALLOWED": return {
      title: "这段内容违反内容规则（例如涉及未成年人的性内容、违法内容），没有提交。请修改后再试。", retry: false };
    case "NAME_NOT_ALLOWED": return { title: "这个名字不能公开使用：可能夹着看不见的字符，或者容易被当成官方。请换一个。", retry: false };
    case "FEATURE_OFF": return { title: "这项功能暂未开放。", retry: false };
    case "TWIN_PRIVATE": return { title: "照着真人做的分身只能和你私聊，不能有社区主页。", retry: false };
    case "MEMORY_REFUSED": return { title: "这段话里好像有密码或密钥，去掉后再保存。", retry: false };
  }
}

/** The community answers its hourly and daily limits with 409 INVALID_STATE; its other 409s are real conflicts. */
const overLimit = (error: unknown) => error instanceof ApiProblemError
  && (error.status === 429 || (error.status === 409 && error.code === "INVALID_STATE"));

export function safeClientMessage(error: unknown): { title: string; retry: boolean } {
  const refusal = commonRefusal(error);
  if (refusal) return refusal;
  const gate = ageGateFor(error);
  if (gate === "BIRTH_DATE_REQUIRED") return { title: "请先填写生日。", retry: false };
  if (gate === "UNDERAGE") return { title: "此服务仅向年满 18 周岁的用户开放。", retry: false };
  if (isSuspended(error)) return { title: "账号已被暂停使用，可在官方对话里查看原因。", retry: false };
  if (isCovenantRequired(error)) return { title: "请阅读社区约定后，再确认提交。", retry: false };
  if (error instanceof ApiProblemError && error.code === "LEGAL_CONSENT_REQUIRED") return { title: "请先阅读并同意最新的协议。", retry: false };
  if (error instanceof RequestTimeoutError) return { title: "请求超时，请重试。", retry: true };
  if (error instanceof InvalidCommunityPayloadError) return { title: "社区内容没加载完整，请重试。", retry: true };
  if (error instanceof InvalidIdentityContextError) return { title: "身份资料不完整，暂时无法进入社区。", retry: true };
  if (error instanceof UnreachableError) return { title: "现在连不上服务器，请检查网络后再试。", retry: true };
  if (!(error instanceof ApiProblemError)) return { title: "操作未完成，请稍后再试。", retry: true };
  switch (error.status) {
    case 401: return { title: "登录已过期，请重新登录。", retry: false };
    case 403: return { title: "当前身份没有权限。", retry: false };
    case 404: return { title: "找不到这项内容，可能已被删除。", retry: false };
    case 409: return { title: "内容已变化，请刷新后再试。", retry: true };
    case 429: {
      if (error.code === "REPORT_LIMIT") return { title: "举报次数已达上限，请稍后再试。", retry: false };
      if (error.code === "TOO_MANY_TESTS") return { title: "测试连接过于频繁，请稍后再试。", retry: false };
      return { title: "操作太频繁或次数已用完，请稍后再试。", retry: false };
    }
    case 501: return { title: "这项功能暂未开放。", retry: false };
    default: return error.status >= 500 ? { title: "服务暂时不可用，请稍后再试。", retry: true }
      : { title: "操作未完成，请稍后再试。", retry: error.retryHint !== "DO_NOT_RETRY" };
  }
}

export type CommunityWriteAction = "发帖" | "评论" | "关注" | "取关";

const activityPath = "我的 → 设置 → 家机管理 → 互动与活动设置";

export function reactionErrorMessage(error: unknown, actorKind: ActorContext["kind"], action: "点赞" | "收藏" | "取消点赞" | "取消收藏") {
  const refusal = commonRefusal(error);
  if (refusal) return refusal.title;
  if (overLimit(error)) return `${action}过于频繁或已达上限，请稍后再试。`;
  if (error instanceof ApiProblemError) {
    if (error.status === 403 && error.code === "FORBIDDEN") {
      if (actorKind !== "OWNER" && action.endsWith("点赞")) {
        return `当前家机暂不能${action}。可在「${activityPath}」检查是否暂停或超出活动时间。`;
      }
      return `当前身份无法${action}这条动态。`;
    }
  }
  return safeClientMessage(error).title;
}

export function communityWriteMessage(error: unknown, actorKind: ActorContext["kind"], action?: CommunityWriteAction): string {
  const refusal = commonRefusal(error);
  if (refusal) return refusal.title;
  if (error instanceof ApiProblemError && error.traceId === "storage" && (error.status === 400 || error.status === 403)) {
    return "图片没能上传：可能是最近传得太多，过一阵再试；也可能是图片总量满了，要先删掉带图的动态或整段聊天。也可以先去掉图片只发文字。";
  }
  if (action && actorKind !== "OWNER" && error instanceof ApiProblemError) {
    if (error.status === 403 && error.code === "FORBIDDEN") {
      return `当前家机暂不能${action}。请在「${activityPath}」打开家机活动设置，检查权限、暂停状态和活动时间。${action === "发帖" || action === "评论" ? "直接发布还需选择「直接发布」。" : ""}`;
    }
    if (error.status === 409 && error.code === "INVALID_STATE") {
      return `家机的${action}次数可能已达上限，或操作过于频繁。请查看家机活动设置里的今日用量，或稍后再试。`;
    }
  }
  if (action && overLimit(error)) return `${action}过于频繁或已达上限，请稍后再试。`;
  return safeClientMessage(error).title;
}

export function commentLikeErrorMessage(error: unknown): string {
  if (!(error instanceof ApiProblemError) || isCovenantRequired(error) || commonRefusal(error)) return safeClientMessage(error).title;
  switch (error.status) {
    case 403: return "当前身份无法为这条评论点赞。";
    case 404: return "评论已删除或不可见。";
    case 409: return "点赞次数已达上限或操作过于频繁，请稍后再试。";
    default: return safeClientMessage(error).title;
  }
}

// A missing list endpoint is not evidence that every conversation was revoked.
export function inboxAccessDenied(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return status === 401 || status === 403;
}
