import timers from "node:timers/promises";
import { persistenceError } from "../persistence/postgres/types.ts";

/** How long to wait before each further try: a connection that broke is usually back within seconds. */
const WAITS_MS = [500, 1_500, 4_000] as const;

/**
 * Asks the database again when it cannot be reached, a few times over six seconds. Only for what may be
 * asked twice: the answer to the first try can be what got lost. Any other error is not waited for.
 */
export async function patiently<T>(ask: () => Promise<T>, waitsMs: readonly number[] = WAITS_MS): Promise<T> {
  for (const ms of waitsMs) {
    try {
      return await ask();
    } catch (error) {
      if (persistenceError(error).code !== "DATABASE_UNAVAILABLE") throw error;
      await timers.setTimeout(ms);
    }
  }
  return ask();
}
