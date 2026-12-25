import { sha256 } from "./canonical.ts";
import { RequestProblem, type MvpHttpRequest } from "./http.ts";
import type { AuthenticatedOwnerSession } from "../http/types.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const JSON_TYPE = "application/json";

export type ObjectValue = Record<string, unknown>;

export const invalid = (title: string): RequestProblem => new RequestProblem(400, "INVALID_REQUEST", title);

export const header = (request: MvpHttpRequest, name: string): string | undefined => {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
};

export const requireUuid = (value: unknown, name: string): string => {
  if (typeof value !== "string" || !UUID.test(value)) throw invalid(`${name} must be a UUID.`);
  return value;
};

export const requireString = (value: unknown, name: string, minimum: number, maximum: number): string => {
  if (typeof value !== "string" || value.length < minimum || value.length > maximum) {
    throw invalid(`${name} is invalid.`);
  }
  return value;
};

// PostgreSQL accepts UTC offsets only up to 15:59.
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;

// Passed on unchanged: cursors carry PostgreSQL's microseconds, and a JS Date would cut them to
// milliseconds, so rows inside that sub-millisecond gap would drop out of the next page.
export const requireDateTime = (value: unknown, name: string): string => {
  const text = requireString(value, name, 1, 64);
  if (!ISO_DATE_TIME.test(text) || Number.isNaN(Date.parse(text))) throw invalid(`${name} must be an ISO date-time.`);
  return text;
};

export const oneOf = <T extends string>(value: unknown, allowed: readonly T[], name: string): T => {
  if (!allowed.includes(value as T)) throw invalid(`${name} is invalid.`);
  return value as T;
};

export const requireAnyObject = (request: MvpHttpRequest): ObjectValue => {
  const contentType = header(request, "content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== JSON_TYPE) {
    throw new RequestProblem(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.");
  }
  if (request.body === null || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw invalid("Request body must be a JSON object.");
  }
  return request.body as ObjectValue;
};

export const requireObject = (request: MvpHttpRequest, allowed: readonly string[]): ObjectValue => {
  const body = requireAnyObject(request);
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw invalid("Request contains unsupported fields.");
  }
  return body;
};

const requireIdempotency = (request: MvpHttpRequest): string => {
  const value = header(request, "idempotency-key");
  if (value === undefined) {
    throw new RequestProblem(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key is required.");
  }
  return requireString(value, "Idempotency-Key", 16, 128);
};

export const requireRevision = (request: MvpHttpRequest): number => {
  const raw = header(request, "if-match");
  if (raw === undefined) throw new RequestProblem(400, "IF_MATCH_REQUIRED", "If-Match is required.");
  const match = raw.trim().match(/^"?([1-9][0-9]*)"?$/);
  if (match?.[1] === undefined) throw invalid("If-Match must contain a positive revision.");
  const value = Number(match[1]);
  if (!Number.isSafeInteger(value)) throw invalid("If-Match revision is invalid.");
  return value;
};

export const limitParam = (query: URLSearchParams, fallback: number): number => {
  const raw = query.get("limit");
  const limit = raw === null ? fallback : Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw invalid("limit must be between 1 and 50.");
  }
  return limit;
};

export const cursorParam = (query: URLSearchParams, atName: string, idName: string, label: string) => {
  const at = query.get(atName);
  const id = query.get(idName);
  if ((at === null) !== (id === null)) throw invalid(`Both ${label}cursor fields are required together.`);
  return at === null ? undefined : { at: requireDateTime(at, atName), id: requireUuid(id, idName) };
};

export interface RouteContext {
  readonly request: MvpHttpRequest;
  readonly query: URLSearchParams;
  readonly params: readonly (string | undefined)[];
  readonly session: AuthenticatedOwnerSession;
  readonly id: () => string;
}

/** A handler returns [status, body]; an undefined body means the resource was not found. */
export type Handler = (context: RouteContext) => Promise<readonly [status: number, body: unknown]>;

export const idempotencyHash = ({ request, session }: RouteContext, scope: string): string =>
  sha256(`${scope}:${session.ownerId}:${requireIdempotency(request)}`);
