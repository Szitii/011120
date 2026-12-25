/**
 * One line in the server log for an answer that is the server's own doing (500 and 503, and a refusal by
 * the database that no rule of ours made), under the trace id the client was given: without it the id leads
 * nowhere. What went wrong and where, never the request; private details in a message are masked. An error
 * that belongs to no request has a line of the same kind, `event` server_error.
 */
import { OwnerSessionError } from "../http/types.ts";
import { maskPrivate } from "./report.ts";

/** Lines a minute for one reason, 500 aside: while the database is away, every request has the same one. */
const LINES_A_MINUTE = 20;
const MAX_REASONS = 200;
const written = new Map<string, { since: number; lines: number; leftOut: number }>();

export interface FaultAbout { readonly event?: "server_error"; readonly traceId?: string; readonly status: number; readonly route?: string | undefined }

export function logFault(error: unknown, about: FaultAbout, now = Date.now()): void {
  // An error may stand for another: "fetch failed" for the refused connection. That the sign-in failed says nothing yet of why.
  const chain: Record<string, unknown>[] = [];
  let one = error instanceof OwnerSessionError ? error.cause ?? error : error;
  for (; one !== null && typeof one === "object" && chain.length < 4; one = chain.at(-1)!.cause) chain.push(one as Record<string, unknown>);
  const first = (field: string) => chain.map(link => link[field]).find(value => typeof value === "string" && value !== "") as string | undefined;
  const said = chain.map(link => link.message).filter(text => typeof text === "string" && text !== "").join(": ") || String(error);
  const message = maskPrivate(said.slice(0, 400)).slice(0, 200), sqlState = first("sqlState"), code = first("code");
  let leftOut = 0;
  if (about.status !== 500) {
    const reason = `${about.status} ${sqlState ?? code} ${message}`;
    let known = written.get(reason);
    if (known === undefined || now - known.since >= 60_000) {
      leftOut = known?.leftOut ?? 0;
      if (written.size >= MAX_REASONS) written.clear();
      written.set(reason, known = { since: now, lines: 0, leftOut: 0 });
    }
    if (known.lines >= LINES_A_MINUTE) { known.leftOut += 1; return; }
    known.lines += 1;
  }
  const { route, ...rest } = about, stack = first("stack");
  console.error(JSON.stringify({
    event: "api_error", ...rest, ...(route === undefined ? {} : { route: maskPrivate(route.slice(0, 400)) }),
    kind: first("name") ?? typeof error, ...(code === undefined ? {} : { code }), ...(sqlState === undefined ? {} : { sqlState }),
    message,
    // The database may say which of its functions it was in. Otherwise whoever asked, not where its error was read.
    at: first("where") ?? stack?.split("\n").find(line => /^\s+at (?!persistenceError )/.test(line))?.trim(),
    // How many of the same were not written in the minute before.
    ...(leftOut === 0 ? {} : { leftOut }),
  }));
}
