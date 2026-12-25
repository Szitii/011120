import type { AppErrorInput } from "../../../contracts/chat.ts";

const MESSAGE_CHARS = 500, STACK_CHARS = 8_000, STACK_LINES = 40, LINE_CHARS = 500;

const CODE_FILE = /([\w.-]+?)(?:-[0-9a-f]{16,})?\.(js|mjs|tsx?|bundle|jsbundle)(?:[?#].*?)?((?::\d+){0,2})$/;
/** A place in the program keeps its file and line; any other address or path says where somebody's things are. */
const place = (address: string) => {
  const found = CODE_FILE.exec(address.slice(address.lastIndexOf("/") + 1));
  return found ? `${found[1]}.${found[2]}${found[3]}` : "[address]";
};

const PRIVATE: readonly (readonly [RegExp, string | ((found: string) => string)])[] = [
  [/\b[a-z][\w+.-]*:\/\/[^\s"'<>()]+/gi, place],
  [/(?:\/[\w.%+@~-]+){2,}(?::\d+)*/g, place],
  [/[^\s@"'<>()]+@[\w-]+(?:\.[\w-]+)+/g, found => /\.(?:js|mjs|tsx?|bundle|jsbundle)$/.test(found) ? found : "[address]"],
  [/\b(?:bearer|basic)\s+\S+/gi, "[key]"],
  [/\b(?:eyJ|cak_|sb_secret_)[\w.-]+/g, "[key]"],
  [/((?:token|secret|password|api[_-]?key)["']?\s{0,9}[:=]\s{0,9}["']?)[^\s"',;&}]+/gi, "$1[key]"],
  [/\b[a-z]{2,12}[-_](?=[\w-]*\d)[\w-]{12,}/gi, "[key]"],
  [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, "[id]"],
  [/(?<![\w+/])(?=[\w+/-]*\d)(?=[\w+/-]*[a-z])[\w+/-]{16,}={0,2}/gi, "[id]"],
  // What a server sent instead of JSON, as Chrome and as Safari repeat it.
  [/(?:\.\.\.)?"[^\n]*"(?:\.\.\.)? is not valid JSON/g, "[text] is not valid JSON"],
  [/(JSON Parse error: Unexpected identifier ).+/g, "$1[text]"],
  // Whatever is quoted and reads like a sentence. Code is quoted too, and says what broke.
  [/(?<!\w)(?<!evaluating )(?:"[^"\n]*\s[^"\n]*"|'[^'\n]*\s[^'\n]*'|`[^`\n]*\s[^`\n]*`)/g, "[text]"],
  // A quote whose end was cut off.
  [/(?<=^|[\s([{:=,])(["'`])(?:(?!\1).)*$/g, "[text]"],
  // The code itself is ASCII: anything else may be what somebody wrote, with the English words in between.
  [/\S*[^\x00-\x7f](?:[^\n]*[^\x00-\x7f])?\S*/g, "[text]"],
  // Long numbers, phone numbers written in groups and dates; not a line and column behind a file name.
  [/(?<!\d|\.\w{2,8}:|\.\w{2,8}:\d{1,9}:)\d(?:[ -]?\d){4,}/g, "[number]"],
];

/** What an error says about the program, without what it says about a person. */
export function withoutPrivateText(text: string): string {
  return PRIVATE.reduce((value, [pattern, instead]) => typeof instead === "string"
    ? value.replace(pattern, instead) : value.replace(pattern, instead), text);
}

/** Only the lines that name a place in the code: the first ones repeat the message, however long it is. */
function places(stack: string): string[] {
  return stack.slice(0, STACK_CHARS * 2).split("\n").filter(line => line.length <= LINE_CHARS && /(?::\d+:\d+\)?|\((?:native|<anonymous>)\)|\[native code\])\s*$/.test(line))
    .slice(0, STACK_LINES).map(line => withoutPrivateText(line.trim()));
}

export interface ErrorContext {
  fatal: boolean;
  screen?: string;
  appVersion: string;
  platform: AppErrorInput["platform"];
  osVersion?: string;
  at: Date;
  /** Which components were being drawn, from React. */
  componentStack?: string | null;
}

export function errorReport(error: unknown, { at, componentStack, screen, osVersion, ...context }: ErrorContext): AppErrorInput {
  // The first line says what broke; what follows, if anything, is what it broke on.
  const [said] = (error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "").split("\n", 1);
  const stack = [...places(error instanceof Error ? error.stack ?? "" : ""), ...places(componentStack ?? "").slice(0, 12)];
  return {
    ...context,
    message: withoutPrivateText(said!.slice(0, MESSAGE_CHARS * 2)).trim().slice(0, MESSAGE_CHARS) || "(no message)",
    ...(stack.length ? { stack: stack.join("\n").slice(0, STACK_CHARS) } : {}),
    ...(screen ? { screen } : {}),
    ...(osVersion ? { osVersion } : {}),
    at: at.toISOString(),
  };
}

/** Things that happen to a program that works: the network went away, a page closed while it was loading. */
export function isExpected(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "AbortError" || error.name === "NotAllowedError"
    || /^(?:Failed to fetch|Load failed|NetworkError|Network request failed|fetch failed|Request timed out|Request cancelled|Storage request cancelled|Account session (?:changed|expired))/.test(error.message);
}
