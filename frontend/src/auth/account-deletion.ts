import type { AccountClosed } from "../../../contracts/chat.ts";
import { withRequestDeadline } from "../state/request-deadline.ts";

export type AccountDeletion = { kind: "closed" | "sign-in-again" | "signed-out" };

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
    if (response.status === 200 && body?.closed === true) return { kind: "closed" };
    if (response.status === 403 && body?.code === "SIGN_IN_AGAIN") return { kind: "sign-in-again" };
    if (response.status === 403 && body?.code === "FORBIDDEN") return { kind: "signed-out" };
    throw new Error("Account closure was not confirmed.");
  }, undefined, accountSignal);
}

/** The last thing the person reads from us: what is still there. Nothing goes by itself, so there is no day to name. */
export const ACCOUNT_CLOSED = "账号已注销。聊天、记忆、日记、动态、图片等内容会继续在服务器存档，不会自动删除。";
