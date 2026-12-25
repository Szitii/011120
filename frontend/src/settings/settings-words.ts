import { ApiProblemError, safeClientMessage } from "../api/errors.ts";
import { MIN_PASSWORD_LENGTH } from "../auth/account-session.ts";

/** Why a new password is not sent at all. */
export function newPasswordProblem(password: string, again: string): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH) return `密码至少需要 ${MIN_PASSWORD_LENGTH} 位字符。`;
  if (password !== again) return "两次输入的新密码不一致。";
  return undefined;
}

export function exportProblem(error: unknown): string {
  return error instanceof ApiProblemError && error.status === 429 && error.code === "EXPORT_LIMIT"
    ? "导出太频繁，请过一会儿再试。" : `导出失败。${safeClientMessage(error).title}`;
}

export function cacheClearedNotice(result: { failed: boolean; inUse: boolean }): string {
  return result.failed ? "缓存未完全清除，请重试。"
    : result.inUse ? "已清除可清理的缓存。正在播放的语音会在结束后释放。"
    : "缓存已清除。";
}
