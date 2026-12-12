/** How long the database may go without answering before /healthz says the server is not fit to serve. */
const DATABASE_GRACE_MS = 90_000;
const PROBE_EVERY_MS = 5_000;
const PROBE_TIMEOUT_MS = 3_000;

/**
 * Whether this server can reach its database, for /healthz. `ask` is one small question to it.
 * `database` is what the last question came to. `ok` turns false once the database has not answered
 * for a minute and a half, and is false on a server that has just started until it answers once: a
 * new server that cannot reach the database is never given requests, and one hiccup does not take a
 * running server out. /healthz takes no sign-in, so the database is asked at most once in five
 * seconds however often it is called, and never waited for longer than three.
 */
export function databaseHealth(ask: () => Promise<unknown>, now: () => number = Date.now): () => Promise<{ ok: boolean; database: "UP" | "DOWN" }> {
  let probe: { at: number; up: Promise<boolean> } | undefined;
  let answeredAt: number | undefined;
  return async () => {
    if (probe === undefined || now() - probe.at >= PROBE_EVERY_MS) {
      const late = new Promise<boolean>(resolve => { setTimeout(() => resolve(false), PROBE_TIMEOUT_MS).unref(); });
      probe = { at: now(), up: Promise.race([ask().then(() => true, () => false), late]) };
    }
    const up = await probe.up;
    if (up) answeredAt = now();
    return { ok: answeredAt !== undefined && now() - answeredAt < DATABASE_GRACE_MS, database: up ? "UP" : "DOWN" };
  };
}
