import type { AppErrorInput } from "../../../contracts/chat.ts";

export const ERROR_QUEUE_KEY = "companion:app-errors:v1";
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A page that breaks every time says the same thing every time; a broken loop would never stop saying it. */
const MOST_AN_HOUR = 5, MOST_WAITING = 10, WAITS_DAYS = 14;

interface Stored {
  waiting: AppErrorInput[];
  /** What was noted in the last day and when. */
  noted: { what: string; at: number }[];
}

type Storage = Pick<typeof import("@react-native-async-storage/async-storage").default, "getItem" | "setItem">;
/** done: the server has it, or will never take it. later: ask again another time. */
export type SendErrorReport = (report: AppErrorInput) => Promise<"done" | "later">;

/** The same error, whichever numbers it carries this time. */
const signature = (report: AppErrorInput) =>
  `${report.message}\n${report.stack?.split("\n", 1)[0] ?? ""}`.replace(/\d+/g, "0").slice(0, 300);

/**
 * Errors wait on the phone until there is an account to send them with. What is stored is read again each
 * time: signing out empties the phone's storage, and nothing kept in memory may bring it back.
 */
export function createErrorQueue(storage: Storage, now: () => number = Date.now) {
  let turn: Promise<unknown> = Promise.resolve();
  let sending = false;

  function change<T>(work: (stored: Stored) => T): Promise<T> {
    const next = turn.then(async () => {
      let stored: Stored = { waiting: [], noted: [] };
      try {
        const read = JSON.parse(await storage.getItem(ERROR_QUEUE_KEY) ?? "null") as Partial<Stored> | null;
        if (read) stored = {
          waiting: read.waiting!.filter(report => now() - Date.parse(report.at ?? "") < WAITS_DAYS * DAY),
          noted: read.noted!.filter(entry => now() - entry.at < DAY),
        };
      } catch { /* Unreadable: start again. */ }
      const before = JSON.stringify(stored);
      const result = work(stored);
      const after = JSON.stringify(stored);
      if (after !== before) await storage.setItem(ERROR_QUEUE_KEY, after);
      return result;
    });
    turn = next.catch(() => undefined);
    return next;
  }

  return {
    /** False when it was not kept: said already today, or one too many this hour. */
    add: (report: AppErrorInput): Promise<boolean> => change(stored => {
      const what = signature(report), at = now();
      if (stored.noted.some(entry => entry.what === what)
        || stored.noted.filter(entry => at - entry.at < HOUR).length >= MOST_AN_HOUR
        || stored.waiting.length >= MOST_WAITING) return false;
      stored.noted.push({ what, at });
      stored.waiting.push(report);
      return true;
    }),

    /** Sends what waits, oldest first, and stops at the first one the server cannot take now. */
    async flush(send: SendErrorReport): Promise<void> {
      if (sending) return;
      sending = true;
      try {
        for (let sent = 0; sent < MOST_WAITING; sent++) {
          const report = await change(stored => stored.waiting[0]);
          if (!report || await send(report) === "later") return;
          await change(stored => { stored.waiting = stored.waiting.filter(entry => entry.at !== report.at || entry.message !== report.message); });
        }
      } finally {
        sending = false;
      }
    },
  };
}
