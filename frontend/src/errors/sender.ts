import { useEffect } from "react";
import type { SessionTokenSource } from "../auth/account-session";
import { withRequestDeadline } from "../state/request-deadline";
import { sendErrorsWith } from "./reporter";

/**
 * Sends the notes about errors with this account. It has a request of its own, not the app's client: a
 * report that does not get through must not put up the "no connection" bar or ask the user for anything.
 */
export function useErrorReports(baseUrl: string, tokens: SessionTokenSource) {
  useEffect(() => sendErrorsWith(async report => {
    const token = await tokens.getToken();
    const { status } = await withRequestDeadline(signal => fetch(`${baseUrl.replace(/\/$/, "")}/v0/app-errors`, {
      method: "POST", signal,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(report),
    }), undefined, tokens.signal);
    // Taken, or refused for what it says. Anything else is about now: a server without this route yet, too
    // many requests, a sign-in that ran out.
    return (status >= 200 && status < 300) || status === 400 || status === 413 ? "done" : "later";
  }), [baseUrl, tokens]);
}
