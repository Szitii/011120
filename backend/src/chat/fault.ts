/**
 * Why a call to a model came to nothing, in fixed words: what the log and the console may say of it.
 * Never an error's message: a provider's answer that could not be read is quoted there, words of the Owner and all.
 */
import { networkCode, statusOf } from "./providers.ts";
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { Trace } from "./replies.ts";

/** The database says that the turn is no longer this server's to write (recalled, deleted, taken over). */
export class StaleTurn extends Error {
  constructor() {
    super("the turn moved on");
    this.name = "StaleTurn";
  }
}

const NAMED: Readonly<Record<string, string>> = { ModelTimeout: "TIMEOUT", CutOffError: "CUT_OFF", StaleTurn: "STALE" };

/** The first line of our own code in the stack ("replies.ts:812"). The message stands before the stack, and may look like it. */
function placeOf({ message, stack = "" }: Error): string {
  const at = stack.indexOf(message);
  const place = at < 0 ? null : /^\s+at .*?([\w.-]+\.ts:\d+)/m.exec(stack.slice(at + message.length));
  return place === null ? "" : `@${place[1]}`;
}

/** HTTP_429, TIMEOUT, CUT_OFF, STALE, NETWORK (with Node's code for it), DATABASE_57014; or the error's name and the line it came from. */
export function faultOf(error: unknown): string {
  if (!(error instanceof Error)) return "UNKNOWN";
  const status = statusOf(error);
  if (status !== undefined) return `HTTP_${status}`;
  if (error.name === "ConnectionFailed") return String((error as { reason?: unknown }).reason);
  // (Not found: the Owner deleted the chat or the Companion while something was being written for it.)
  if (error instanceof PostgresPersistenceError) return error.code === "NOT_FOUND" ? NAMED.StaleTurn! : `DATABASE_${error.sqlState ?? error.code}`;
  const code = networkCode(error);
  if (code !== undefined || error.message === "fetch failed") return ["NETWORK", code].filter(Boolean).join("_");
  return NAMED[error.name] ?? `${/^\w{1,40}$/.test(error.name) ? error.name : "Error"}${placeOf(error)}`;
}

/** No fault of anybody's: the day's budget, a switch, no model set up, a turn that is gone. */
const EXPECTED = new Set(["QUOTA", "DISABLED", "UNAVAILABLE", "STALE"]);

/** What the console counts of a trace (App 崩溃): a call of the platform's own that failed. An Owner's key or agent is theirs to look at. */
export const platformFault = (trace: Trace): string | undefined => {
  if (trace.fault === undefined || EXPECTED.has(trace.fault) || (trace.channel ?? "PLATFORM") !== "PLATFORM") return undefined;
  return `platform model, ${trace.event === "chat_reply" ? "reply" : trace.event === "chat_memory" ? "memory" : trace.what}: ${trace.fault}`;
};

/** The model company cannot be used at all: it turns our key away, holds us back, fails, or does not answer. */
const OUT = /^(?:HTTP_(?:40[123]|429|5\d\d)|TIMEOUT|NETWORK.*)$/;
const OUT_IN_A_ROW = 3;

/**
 * Whether the platform's models answer, as far as the last calls show: DOWN after three in a row that the
 * company did not answer, until one is answered. For /healthz: in few hands an hour without a reply is an
 * hour nobody talked, so nothing is made of time passing.
 */
export class ModelHealth {
  #out = 0;

  see(trace: Trace): void {
    if ((trace.channel ?? "PLATFORM") !== "PLATFORM") return;
    if (trace.fault === undefined) this.#out = 0;
    else if (OUT.test(trace.fault)) this.#out += 1;
  }

  get state(): "UP" | "DOWN" { return this.#out >= OUT_IN_A_ROW ? "DOWN" : "UP"; }
}
