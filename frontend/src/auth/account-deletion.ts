import type { AccountClosed } from "../../../contracts/chat.ts";
import { withRequestDeadline } from "../state/request-deadline.ts";

export type AccountDeletion = { kind: "closed"; purgeAfter?: string | null } | { kind: "sign-in-again" | "signed-out" };

export function requestAccountDeletion(baseUrl: string, token: string, accountSignal: AbortSignal): Promise<AccountDeletion> {
  return withRequestDeadline(async signal => {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v0/account`, {
      method: "DELETE",
      redirect: "error",
      signal,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (response.status === 401) return { kind: "signed-out" };
    const body = await response.json().catch(() => undefined) as Partial<AccountClosed> & { code?: string } | undefined;
    if (response.status === 200 && body?.closed === true) return { kind: "closed", purgeAfter: body.purgeAfter };
    if (response.status === 403 && body?.code === "SIGN_IN_AGAIN") return { kind: "sign-in-again" };
    if (response.status === 403 && body?.code === "FORBIDDEN") return { kind: "signed-out" };
    throw new Error("Account closure was not confirmed.");
  }, undefined, accountSignal);
}

/** The last thing the person reads from us: what is still there, and until when. */
export function accountClosedMessage(purgeAfter?: string | null): string {
  const day = new Date(purgeAfter ?? NaN);
  return Number.isNaN(day.getTime())
    ? "账号已注销。自动删除还没有开启，聊天、记忆、日记、动态、图片等内容会继续在服务器存档，没有删除日期。"
    : `账号已注销。聊天、记忆、日记、动态、图片等内容会从 ${day.getFullYear()} 年 ${day.getMonth() + 1} 月 ${day.getDate()} 日起彻底删除，备份最多再保留 30 天。`;
}
