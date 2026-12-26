import type { AuthClient } from "@supabase/auth-js";
import { fetchWithConnectionStatus } from "../state/connection-status.ts";

/**
 * What the login service answers, before auth-js reads it. For any refusal below 500 auth-js throws the stored
 * sign-in away, so a renewal passes on only what the service itself says about this sign-in.
 */
export function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = input instanceof URL || typeof input === "string" ? String(input) : input.url;
  return fetchWithConnectionStatus(url, init, async response => {
    const text = await response.text(), { status, headers } = response;
    // Too many renewals from one address, or the login page of a Wi-Fi: neither knows whether this sign-in is over.
    if (/\/token\?.*refresh_token/.test(url) && !response.ok && (status === 429 || !headers.get("content-type")?.includes("json"))) {
      return new Response("{}", { status: 503 });
    }
    if (!response.ok || !/\/token\?/.test(url)) return new Response(text || null, { status, headers });
    // The service names the end of the token by its own clock, and auth-js compares it with the phone's. Without it
    // auth-js counts from now; a phone an hour ahead would renew for every single request.
    const { expires_at: _, ...session } = JSON.parse(text) as Record<string, unknown>;
    return new Response(JSON.stringify(session), { status, headers });
  });
}

/** auth-js repeats a failed renewal for a minute without asking. Where nobody answered, the network can be back long before that. */
export function currentSession(auth: InstanceType<typeof AuthClient>) {
  const failed = auth["lastRefreshFailure"]?.result.error;
  if (failed?.name === "AuthRetryableFetchError" && !failed.status) auth["lastRefreshFailure"] = null;
  return auth.getSession();
}

/** The sign-in as auth-js wrote it on this device, whether or not its token is still good. */
export function parseStoredSession(text: string | null) {
  const value = JSON.parse(text ?? "null") as { access_token?: unknown; user?: { id?: unknown; email?: unknown } } | null;
  if (typeof value?.access_token !== "string" || typeof value.user?.id !== "string") return null;
  return { access_token: value.access_token, user: { id: value.user.id, ...(typeof value.user.email === "string" ? { email: value.user.email } : {}) } };
}
