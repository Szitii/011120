/**
 * Reading what a request carries: headers, the JSON in it, and single values. What will not do ends the request with
 * 400 INVALID_REQUEST; the title is for whoever writes a client, the app goes by the code.
 */
import { sha256 } from "./canonical.ts";
import { NOT_FOUND, RequestProblem, type MvpHttpRequest } from "./http.ts";

export const JSON_TYPE = "application/json";
export type ObjectValue = Record<string, unknown>;

export const invalid = (title = "The request is invalid."): never => { throw new RequestProblem(400, "INVALID_REQUEST", title); };
export const notFound = (): never => { throw new RequestProblem(...NOT_FOUND); };

export const header = (request: Pick<MvpHttpRequest, "headers">, name: string): string | undefined =>
  Object.entries(request.headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
export const isJson = (request: MvpHttpRequest): boolean =>
  header(request, "content-type")?.split(";", 1)[0]?.trim().toLowerCase() === JSON_TYPE;
export const isObject = (value: unknown): value is ObjectValue => value !== null && typeof value === "object" && !Array.isArray(value);

/** A JSON object body with only the allowed keys. */
export function body(request: MvpHttpRequest, allowed: readonly string[]): ObjectValue {
  const value = request.body;
  return isJson(request) && isObject(value) && Object.keys(value).every(key => allowed.includes(key)) ? value : invalid();
}

/** The same, saying what is wrong with it. */
export function requireObject(request: MvpHttpRequest, allowed?: readonly string[]): ObjectValue {
  if (!isJson(request)) throw new RequestProblem(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.");
  if (!isObject(request.body)) return invalid("Request body must be a JSON object.");
  return allowed === undefined || Object.keys(request.body).every(key => allowed.includes(key)) ? request.body : invalid("Request contains unsupported fields.");
}

export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
// In lower case, as the database writes ids: a secret sealed for a Companion is bound to its id letter for letter.
export const id = (value: unknown): string => isUuid(value) ? value.toLowerCase() : invalid();
export const ids = (value: unknown, min: number): string[] =>
  Array.isArray(value) && value.length >= min && value.length <= 8 ? value.map(id) : invalid();
export const requireUuid = (value: unknown, name: string): string => isUuid(value) ? value : invalid(`${name} must be a UUID.`);

/** Text the way the database counts it: trimmed, in characters (an emoji is one). */
export function text(value: unknown, max: number): string {
  if (typeof value !== "string") return invalid();
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  return length >= 1 && length <= max ? trimmed : invalid();
}
/** The same, on one line: no control characters. */
export function line(value: unknown, max: number): string {
  const trimmed = text(value, max);
  return /[\p{Cc}\u2028\u2029]/u.test(trimmed) ? invalid() : trimmed;
}
export const requireString = (value: unknown, name: string, minimum: number, maximum: number): string =>
  typeof value === "string" && value.length >= minimum && value.length <= maximum ? value : invalid(`${name} is invalid.`);
export const oneOf = <T extends string>(value: unknown, allowed: readonly T[], name: string): T =>
  allowed.includes(value as T) ? value as T : invalid(`${name} is invalid.`);

/** A day, "2026-12-25"; the database checks that there is one. */
export const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
// PostgreSQL accepts UTC offsets only up to 15:59.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;
/**
 * A moment as the API writes it. Passed on unchanged: it carries PostgreSQL's microseconds, and a JS Date would cut them
 * to milliseconds, so rows inside that sub-millisecond gap would drop out of the next page.
 */
export const isDateTime = (value: unknown): value is string => typeof value === "string" && DATE_TIME.test(value) && Number.isFinite(Date.parse(value));
export const requireDateTime = (value: unknown, name: string): string => isDateTime(value) ? value : invalid(`${name} must be an ISO date-time.`);

/** `?cursor=createdAt|id`, where the next page goes on; both null without one. */
export function cursor(url: URL): [at: string | null, id: string | null] {
  const value = url.searchParams.get("cursor");
  if (value === null) return [null, null];
  const [at, last, ...rest] = value.split("|");
  if (!at || !last || rest.length > 0 || !Number.isFinite(Date.parse(at))) return invalid();
  return [at, id(last)];
}
/** The same in two parameters of their own. */
export const cursorParam = (query: URLSearchParams, atName: string, idName: string, label: string) => {
  const at = query.get(atName);
  const last = query.get(idName);
  if ((at === null) !== (last === null)) return invalid(`Both ${label}cursor fields are required together.`);
  return at === null ? undefined : { at: requireDateTime(at, atName), id: requireUuid(last, idName) };
};
export const limitParam = (query: URLSearchParams, fallback: number): number => {
  const raw = query.get("limit");
  const limit = raw === null ? fallback : Number(raw);
  return Number.isSafeInteger(limit) && limit >= 1 && limit <= 50 ? limit : invalid("limit must be between 1 and 50.");
};
/** The body of a "read all" call: nothing, or { before } with the createdAt of the newest notice the app is showing. */
export function readBefore(request: MvpHttpRequest): string | null {
  if (request.body === undefined) return null;
  const { before } = body(request, ["before"]);
  return before === undefined ? null : isDateTime(before) ? before : invalid();
}

/** The caller's Idempotency-Key as the database keeps it, scoped (to the Owner, so two accounts never share it, and to what it is for). */
export function retryKey(request: MvpHttpRequest, ...scope: readonly string[]): string {
  const key = header(request, "idempotency-key");
  return key && key.length >= 16 && key.length <= 128 ? sha256([...scope, key].join(":")) : invalid("Idempotency-Key is invalid.");
}
export const requireRevision = (request: MvpHttpRequest): number => {
  const raw = header(request, "if-match");
  if (raw === undefined) throw new RequestProblem(400, "IF_MATCH_REQUIRED", "If-Match is required.");
  const match = raw.trim().match(/^"?([1-9][0-9]*)"?$/);
  if (match?.[1] === undefined) return invalid("If-Match must contain a positive revision.");
  const value = Number(match[1]);
  return Number.isSafeInteger(value) ? value : invalid("If-Match revision is invalid.");
};
