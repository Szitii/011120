/** How long the database may go without answering before /healthz says the server is not fit to serve. */
const DATABASE_GRACE_MS = 90_000;
const DATABASE_EVERY_MS = 5_000;
const SIGN_IN_EVERY_MS = 30_000;
const PROBE_TIMEOUT_MS = 3_000;

/**
 * READ_ONLY: the database answers but takes no writes, as when its disk is full. `signIn`: whether the service that
 * says whose a sign-in is answers this server (left out on the dev host, which has none); without it every request is refused.
 */
export interface Health { ok: boolean; database: "UP" | "READ_ONLY" | "DOWN"; signIn?: "UP" | "DOWN" }

/** What `ask` last came to, `otherwise` when it failed or took too long: asked at most once in `everyMs`, however often this is called. */
function probe<T>(ask: () => Promise<T>, otherwise: T, everyMs: number, now: () => number): () => Promise<T> {
  let last: { at: number; answer: Promise<T> } | undefined;
  return () => {
    if (last === undefined || now() - last.at >= everyMs) {
      const late = new Promise<T>(resolve => { setTimeout(() => resolve(otherwise), PROBE_TIMEOUT_MS).unref(); });
      last = { at: now(), answer: Promise.race([ask().catch(() => otherwise), late]) };
    }
    return last.answer;
  };
}

/**
 * Whether this server can reach what it needs, for /healthz. `ask` is one small question to the database.
 * `database` and `signIn` are what the last question to each came to. `ok` turns false once the database has not answered
 * for a minute and a half, and is false on a server that has just started until it answers once: a
 * new server that cannot reach the database is never given requests, and one hiccup does not take a
 * running server out. A database without writes and a sign-in service that is down leave `ok` alone: another
 * server could do no better, and this may be the only one. /healthz takes no sign-in, so each is asked at most
 * once in a while however often it is called, and never waited for longer than three seconds.
 */
export function databaseHealth(ask: () => Promise<{ readonly readOnly: boolean }>, now: () => number = Date.now, askSignIn?: () => Promise<unknown>): () => Promise<Health> {
  const database = probe<Health["database"]>(async () => (await ask()).readOnly ? "READ_ONLY" : "UP", "DOWN", DATABASE_EVERY_MS, now);
  const signIn = askSignIn && probe<"UP" | "DOWN">(async () => { await askSignIn(); return "UP"; }, "DOWN", SIGN_IN_EVERY_MS, now);
  let answeredAt: number | undefined;
  return async () => {
    const [found, letsIn] = await Promise.all([database(), signIn?.()]);
    if (found !== "DOWN") answeredAt = now();
    return { ok: answeredAt !== undefined && now() - answeredAt < DATABASE_GRACE_MS, database: found, ...(letsIn === undefined ? {} : { signIn: letsIn }) };
  };
}
