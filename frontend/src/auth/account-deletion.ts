import type { AccountClosed } from "../../../contracts/chat.ts";
import { withRequestDeadline } from "../state/request-deadline.ts";

export type AccountDeletion = "closed" | "sign-in-again" | "signed-out";

export function requestAccountDeletion(baseUrl: string, token: string, accountSignal: AbortSignal): Promise<AccountDeletion> {
  return withRequestDeadline(async signal => {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v0/account`, {
      method: "DELETE",
      redirect: "error",
      signal,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (response.status === 401) return "signed-out";
    const body = await response.json().catch(() => undefined) as Partial<AccountClosed> & { code?: string } | undefined;
    if (response.status === 200 && body?.closed === true) return "closed";
    if (response.status === 403 && body?.code === "SIGN_IN_AGAIN") return "sign-in-again";
    if (response.status === 403 && body?.code === "FORBIDDEN") return "signed-out";
    throw new Error("Account closure was not confirmed.");
  }, undefined, accountSignal);
}
