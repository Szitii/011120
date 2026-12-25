/**
 * The server signing in to Supabase as an account of its own, no Owner's, to look at or delete pictures in Storage: the
 * console's reviewer (ADMIN_MEDIA_REVIEWER, admin/reviewer.ts) and the cleaner (MEDIA_CLEANER, accounts/purge.ts).
 */

/** What such a variable holds: the project's address, its publishable key, and the account's sign-in. */
export interface ReviewerAccess {
  readonly url: string;
  readonly key: string;
  readonly email: string;
  readonly password: string;
}

/** Reads ADMIN_MEDIA_REVIEWER (or MEDIA_CLEANER, accounts/purge.ts), or says what is wrong with it. */
export function reviewerAccess(text: string, variable = "ADMIN_MEDIA_REVIEWER"): ReviewerAccess {
  const value = JSON.parse(text) as Record<string, unknown>;
  for (const name of ["url", "key", "email", "password"]) {
    if (typeof value[name] !== "string" || value[name] === "") throw new Error(`${variable} needs "${name}".`);
  }
  if (!/^https:\/\/[a-z0-9.-]+$/.test(value.url as string)) throw new Error(`${variable}: url must be https://<project>.supabase.co`);
  return value as unknown as ReviewerAccess;
}

/** A sign-in of our own (no Owner's) with the project, kept until it runs out. */
export class ServiceSignIn {
  readonly #access: ReviewerAccess;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #session: { token: string; id: string; until: number } | null = null;

  constructor(access: ReviewerAccess, fetcher: typeof fetch, now: () => number) {
    this.#access = access;
    this.#fetch = fetcher;
    this.#now = now;
  }

  async session(): Promise<{ token: string; id: string }> {
    if (this.#session !== null && this.#session.until > this.#now()) return this.#session;
    const { url, key, email, password } = this.#access;
    const response = await this.#fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`reviewer sign-in answered ${response.status}`);
    const body = await response.json() as { access_token?: unknown; expires_in?: unknown; user?: { id?: unknown } };
    if (typeof body.access_token !== "string" || typeof body.user?.id !== "string" || typeof body.expires_in !== "number") {
      throw new Error("reviewer sign-in gave no session");
    }
    // A minute early, so a token never runs out between the two requests.
    this.#session = { token: body.access_token, id: body.user.id, until: this.#now() + (body.expires_in - 60) * 1000 };
    return this.#session;
  }
}
