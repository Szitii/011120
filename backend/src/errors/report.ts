/**
 * What an app says when something went wrong in it (POST /v0/app-errors), made fit to keep: private
 * details are masked and the texts are cut. A message or a stack is written by a program, but a program
 * puts all kinds of things into one: the text it could not parse, the address it called, a file name
 * with somebody's name in it.
 */
import { sha256 } from "../companion-import/canonical.ts";
import { maskCredentials, replacePhones } from "../companion-import/policy.ts";
import type { AppErrorInput } from "../../../contracts/chat.ts";

export interface AppErrorReport {
  /** The same error has the same group, whoever it happened to and with whatever version. */
  readonly group: string;
  readonly fatal: boolean;
  readonly message: string;
  readonly stack: string | null;
  readonly screen: string | null;
  readonly appVersion: string | null;
  readonly platform: AppErrorInput["platform"];
  readonly osVersion: string | null;
  /** ISO date-time; null: now. */
  readonly at: string | null;
}

const MESSAGE_CHARS = 500, STACK_CHARS = 8000, NAME_CHARS = 60, VERSION_CHARS = 40;

// In this order: the ones that take a whole stretch of text go before the ones that would cut it up.
const MASKS: readonly (readonly [RegExp, string])[] = [
  // JSON.parse quotes the text it stumbled over, which may be anybody's words.
  [/(?:\.\.\.)?"[^\n]{0,200}?"(?:\.\.\.)? is not valid JSON/g, '"…" is not valid JSON'],
  // Quoted words that are not a program's own (its names are plain ASCII), to the end of the line when the
  // text was cut before the quote ends. Where a quote opens, this either steps over plain ASCII or takes
  // everything up to its end: a pattern that looks for the end again and again takes minutes on a text
  // full of openers.
  [/(["'“‘`「])(?![^"'”’`」\n\x80-\uffff]*(?:["'”’`」\n]|$))[^"'”’`」\n]*(["'”’`」]?)/g, "$1…$2"],
  [/\b(?:bearer|basic)\s+[\w.~+/=-]{8,}/gi, "[token]"],
  // Named as one, in JSON or a query: "refresh_token":"…".
  [/\b((?:access|refresh|id|push)[_-]?token|secret|password|api[_-]?key)(["']?\s{0,9}[:=]\s{0,9}["']?)[^\s"',;&}]+/gi, "$1$2[token]"],
  // A sign-in, an Agent Key, Supabase's secret key: known by how they begin.
  [/\b(?:eyJ|cak_|sb_secret_)[\w-]+(?:\.[\w-]+)*/g, "[token]"],
  // A link keeps its host and path and, in a stack, its line; not a sign-in, a query or a fragment.
  [/\/\/[^\s/@]{1,200}@/g, "//"],
  [/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*?((?::\d+){0,2})(?=[\s"')]|$)/gi, "$1?…$2"],
  [/((?:\/Users|\/home|[A-Z]:\\Users)[\\/])[^\\/\s]+/g, "$1…"],
  [/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "[id]"],
  // An address, but not "render@main.jsbundle:1:234", which is how Safari's engine writes a line of a stack.
  [/[^\s@"'<>()]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?!\.[\w-]|[\w-]|:\d)/g, "[address]"],
  // Long runs of letters and digits mixed: a key, a hash. A program's own long names have no digits.
  [/(?<![\w+/])(?=[A-Za-z0-9+/]*\d)(?=[A-Za-z0-9+/]*[A-Z])[A-Za-z0-9+/]{40,}={0,2}/g, "[token]"],
  [/(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{20,}/g, "[token]"],
];

/** The text without what may be private in it. Its length must be bounded by the caller. */
export function maskPrivate(text: string): string {
  const masked = MASKS.reduce((value, [pattern, instead]) => value.replace(pattern, instead), maskCredentials(text));
  return replacePhones(masked, () => "[number]");
}

/** Masked and cut to `max` characters, without control characters; null when nothing is left. */
function kept(value: string, max: number): string | null {
  // Cut roughly first, so that the patterns never meet a text of a megabyte.
  const masked = maskPrivate(value.slice(0, max * 2).replace(/[^\P{Cc}\n\t]/gu, ""));
  return masked.trim().slice(0, max).toWellFormed().trim() || null;
}

/** The function an error was thrown in: "at render (index.bundle:1:2)" (Hermes, V8) or "render@main.jsbundle:1:2" (JavaScriptCore). */
const thrownIn = (stack: string): string => /^\s*(?:at (?:async )?([^\s(]+) \(|([^\s@]+)@)/m.exec(stack)?.slice(1).find(Boolean) ?? "";

/** One error, whatever ids and numbers its message carries this time and wherever the bundle put the function. */
const groupOf = (message: string, stack: string | null): string => sha256(`${message.replace(/\d+/g, "0")}\n${thrownIn(stack ?? "")}`);

const PLATFORMS: readonly string[] = ["IOS", "ANDROID", "WEB"];
const FIELDS: readonly string[] = ["fatal", "message", "stack", "screen", "appVersion", "platform", "osVersion", "at"];

/** The report as it is kept, or null when it is none. A text over its length is cut, not refused: the report would be lost. */
export function appErrorReport(input: Readonly<Record<string, unknown>>): AppErrorReport | null {
  const { fatal, message, platform, stack, screen, appVersion, osVersion, at } = input;
  if (Object.keys(input).some(key => !FIELDS.includes(key)) || typeof fatal !== "boolean" || typeof message !== "string"
    || !PLATFORMS.includes(platform as string) || [stack, screen, appVersion, osVersion, at].some(value => value !== undefined && typeof value !== "string")) return null;
  const text = (value: unknown, max: number) => value === undefined ? null : kept(value as string, max);
  const time = at === undefined ? NaN : Date.parse(at as string);
  const said = kept(message, MESSAGE_CHARS) ?? "(no message)", trace = text(stack, STACK_CHARS);
  return {
    group: groupOf(said, trace), fatal, message: said, stack: trace,
    screen: text(screen, NAME_CHARS), appVersion: text(appVersion, VERSION_CHARS), platform: platform as AppErrorInput["platform"],
    osVersion: text(osVersion, VERSION_CHARS), at: Number.isNaN(time) ? null : new Date(time).toISOString(),
  };
}
