import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AuthClient, isAuthRetryableFetchError } from "@supabase/auth-js";
import { AccountSession } from "../src/auth/account-session.ts";
import { authFetch, currentSession, parseStoredSession } from "../src/auth/auth-fetch.ts";

const KEY = "auth", HOUR = 3_600_000;
const user = { id: "alice", email: "alice@example.test", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };

/** The real auth-js with the app's own transport, and a service whose clock runs right. */
function service(t: TestContext, now = Date.now()) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  const store = new Map<string, string>();
  const state = { renewals: 0, clock: () => Date.now(), refuse: undefined as (() => Response) | undefined };
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (!url.includes("/token?")) return new Response(null, { status: 204 });
    if (url.includes("refresh_token")) {
      state.renewals++;
      if (state.refuse) return state.refuse();
    }
    const seconds = Math.floor(state.clock() / 1000);
    return Response.json({ access_token: `token-${state.renewals}`, refresh_token: `refresh-${state.renewals}`, token_type: "bearer", expires_in: 3600, expires_at: seconds + 3600, user });
  });
  const auth = new AuthClient({ url: "https://auth.example.test/auth/v1", storageKey: KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, fetch: authFetch,
    storage: { getItem: async key => store.get(key) ?? null, setItem: async (key, value) => { store.set(key, value); }, removeItem: async key => { store.delete(key); } } });
  const session = new AccountSession({
    onAuthStateChange: listener => auth.onAuthStateChange(listener), getSession: () => currentSession(auth), refreshSession: () => auth.refreshSession(),
    storedSession: async () => parseStoredSession(store.get(KEY) ?? null),
    signInWithPassword: credentials => auth.signInWithPassword(credentials), signOut: options => auth.signOut(options),
  }, isAuthRetryableFetchError);
  /** auth-js tries again for up to half a minute by itself. */
  const settle = async <T>(work: Promise<T>) => {
    let done = false;
    const result = work.then(value => value, (error: unknown) => error).finally(() => { done = true; });
    for (let i = 0; i < 400 && !done; i++) { await flush(); if (!done) t.mock.timers.tick(100); }
    return result;
  };
  const signIn = async () => {
    session.observe();
    await settle(session.restore());
    await settle(session.signIn(user.email, "fixture"));
    const view = session.snapshot();
    assert.equal(view.kind, "signed-in");
    return view.account.tokens;
  };
  return { session, state, store, settle, signIn, pass: (ms: number) => t.mock.timers.tick(ms) };
}

test("a renewal refused for being one too many, or by the page of a Wi-Fi, does not sign anybody out", async t => {
  const { session, state, settle, signIn, pass, store } = service(t);
  const tokens = await signIn();
  for (const refuse of [
    () => Response.json({ code: "over_request_rate_limit", message: "Request rate limit reached" }, { status: 429, headers: { "x-supabase-api-version": "2024-01-01" } }),
    () => new Response("<html>log in to the hotel's Wi-Fi</html>", { status: 403, headers: { "content-type": "text/html" } }),
  ]) {
    pass(2 * HOUR);
    state.refuse = refuse;
    assert.ok(isAuthRetryableFetchError(await settle(tokens.getToken())));
    assert.equal(session.snapshot().kind, "signed-in");
    assert.ok(store.has(KEY));
    state.refuse = undefined;
    pass(61_000);
    assert.equal(await settle(tokens.getToken()), `token-${state.renewals}`);
  }
});

test("the service's own refusal still ends the sign-in", async t => {
  const { session, state, settle, signIn, pass } = service(t);
  const tokens = await signIn();
  pass(2 * HOUR);
  state.refuse = () => Response.json({ code: "refresh_token_not_found", message: "Invalid Refresh Token" }, { status: 400, headers: { "x-supabase-api-version": "2024-01-01" } });
  assert.ok(await settle(tokens.getToken()) instanceof Error);
  await settle(new Promise(resolve => setTimeout(resolve, 100)));
  assert.deepEqual(session.snapshot(), { kind: "signed-out", message: "登录已过期，请重新登录。" });
});

test("a phone whose clock is two hours ahead does not renew for every request", async t => {
  const { state, settle, signIn } = service(t);
  state.clock = () => Date.now() - 2 * HOUR;
  const tokens = await signIn();
  for (let i = 0; i < 20; i++) assert.equal(await settle(tokens.getToken()), "token-0");
  assert.equal(state.renewals, 0);
});

test("a renewal nobody answered is tried again at once, not a minute later", async t => {
  const { session, state, settle, signIn, pass } = service(t);
  const tokens = await signIn();
  pass(2 * HOUR);
  state.refuse = () => { throw new TypeError("Failed to fetch"); };
  assert.ok(await settle(tokens.getToken()) instanceof TypeError);
  assert.equal(session.snapshot().kind, "signed-in");
  state.refuse = undefined;
  const before = state.renewals;
  assert.equal(await settle(tokens.getToken()), `token-${before + 1}`);
});

test("only a whole stored sign-in counts", () => {
  const stored = { access_token: "a", refresh_token: "r", expires_at: 1, user };
  assert.deepEqual(parseStoredSession(JSON.stringify(stored)), { access_token: "a", user: { id: "alice", email: "alice@example.test" } });
  assert.equal(parseStoredSession(null), null);
  assert.equal(parseStoredSession(JSON.stringify({ ...stored, user: undefined })), null);
  assert.equal(parseStoredSession(JSON.stringify({ ...stored, access_token: 1 })), null);
});
