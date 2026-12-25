/** What the app is told of an error a route threw, and which errors the log hears of. */
import { ImportPolicyError } from "../companion-import/errors.ts";
import { ContentNotAllowed } from "../content/guard.ts";
import { logFault } from "../errors/fault-log.ts";
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import { ApiAuthenticationError, NOT_FOUND, OwnerSessionError, RequestProblem, type ApiProblem, type MvpHttpResponse } from "../base/http.ts";
import { isObject, JSON_TYPE } from "../base/fields.ts";

const PROBLEM_TYPE = "application/problem+json";

const PROBLEM_CLASS: Readonly<Record<number, readonly [ApiProblem["messageClass"], ApiProblem["retryHint"]]>> = {
  400: ["VALIDATION", "DO_NOT_RETRY"],
  401: ["AUTH", "DO_NOT_RETRY"],
  403: ["PERMISSION", "DO_NOT_RETRY"],
  404: ["PERMISSION", "DO_NOT_RETRY"],
  409: ["CONFLICT", "REFRESH_AND_RETRY"],
  413: ["VALIDATION", "DO_NOT_RETRY"],
  415: ["VALIDATION", "DO_NOT_RETRY"],
  422: ["VALIDATION", "DO_NOT_RETRY"],
  429: ["RATE_LIMIT", "RETRY_AFTER"],
  501: ["AVAILABILITY", "DO_NOT_RETRY"],
  503: ["AVAILABILITY", "RETRY_SAME_REQUEST"],
};

const problemOf = (status: number, code: string, title: string, traceId: string): ApiProblem => {
  const [messageClass, retryHint] = PROBLEM_CLASS[status] ?? ["INTERNAL", "RETRY_SAME_REQUEST"];
  return { type: `urn:companion-social:problem:${code.toLowerCase().replaceAll("_", "-")}`, title, status, code, messageClass, retryHint, traceId };
};

export const problem = (status: number, code: string, title: string, traceId: string, retryAfter?: number): MvpHttpResponse =>
  ({ status, body: problemOf(status, code, title, traceId), headers: { "content-type": PROBLEM_TYPE, "x-trace-id": traceId,
    ...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }) } });

/** A refusal a route said with a code of its own and little else ({ code: "VOICE_LIMIT" }): it gets what every other error has, and keeps what it said. */
export const wholeProblem = (answer: MvpHttpResponse, traceId: string): MvpHttpResponse => {
  const { status, body } = answer;
  if (status < 400 || !isObject(body) || typeof body.code !== "string") return answer;
  const words = body.code.toLowerCase().replaceAll("_", " ");
  return { ...answer, body: { ...problemOf(status, body.code, `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}.`, traceId), ...body } };
};

export const json = (status: number, body: unknown, traceId: string): MvpHttpResponse => ({
  status,
  headers: { "content-type": JSON_TYPE, "x-trace-id": traceId },
  body,
});

/** The answer for an error a route threw. The log gets a line when it is the server's own doing; `route` is the method and path asked for. */
export const mapError = (error: unknown, traceId: string, route?: string): MvpHttpResponse => {
  const answer = answerFor(error, traceId);
  if (answer.status === 500 || answer.status === 503 || unforeseen(error)) logFault(error, { traceId, status: answer.status, route });
  return answer;
};

/**
 * Refused by a constraint or a missing grant, where a function should have said no first: the caller is told
 * that the input is wrong, or that they may not, and it may well be a migration of ours that is.
 */
const unforeseen = (error: unknown): boolean => error instanceof PostgresPersistenceError && error.byRule === false
  && ["23502", "23514", "42501"].includes(error.sqlState ?? "");

const answerFor = (error: unknown, traceId: string): MvpHttpResponse => {
  if (error instanceof RequestProblem) return problem(error.status, error.code, error.title, traceId, error.retryAfter);
  if (error instanceof ApiAuthenticationError) {
    return problem(401, error.code, "Authentication is required.", traceId);
  }
  if (error instanceof OwnerSessionError) {
    return error.code === "FORBIDDEN"
      ? problem(403, error.code, "This account has no active Owner access.", traceId)
      : problem(503, error.code, "Authentication is temporarily unavailable.", traceId);
  }
  if (error instanceof ContentNotAllowed) {
    return problem(400, error.code, "The text breaks the content rules.", traceId);
  }
  if (error instanceof ImportPolicyError) {
    return problem(400, error.code, "The Companion import is invalid.", traceId);
  }
  if (error instanceof PostgresPersistenceError) {
    // The one limit the app tells apart, so it can lead the Owner to delete a Companion first.
    if (error.code === "INVALID_STATE" && error.message === "companion limit reached") {
      return problem(409, "COMPANION_LIMIT", "The Owner already has the most Companions allowed.", traceId);
    }
    if (error.code === "INVALID_STATE" && error.message === "feature off") {
      return problem(403, "FEATURE_OFF", "The operators have switched this off.", traceId);
    }
    if (error.code === "INVALID_STATE" && error.message === "twin stays private") {
      return problem(409, "TWIN_PRIVATE", "A Companion made from a chat with a real person has no account in the community.", traceId);
    }
    // Refreshing does not help here, as it does with any other conflict: another account name does.
    if (error.code === "CONFLICT" && error.message === "Social handle is already in use") {
      return problem(409, "HANDLE_TAKEN", "This social handle has been used before.", traceId);
    }
    if (error.code === "INVALID_STATE" && error.message === "report limit reached") {
      return problem(429, "REPORT_LIMIT", "The most reports allowed in a day were sent.", traceId);
    }
    const mapped = {
      NOT_FOUND,
      INVALID_INPUT: [400, "INVALID_REQUEST", "The request is invalid."],
      CONFLICT: [409, "REQUEST_CONFLICT", "The request conflicts with current state."],
      FORBIDDEN: [403, "FORBIDDEN", "The authenticated Owner cannot perform this action."],
      INVALID_STATE: [409, "INVALID_STATE", "The resource is not in a valid state for this action."],
      DATABASE_UNAVAILABLE: [503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable."],
      DATABASE_ERROR: [500, "INTERNAL_ERROR", "The request could not be completed."],
    } as const;
    const [status, code, title] = mapped[error.code];
    return problem(status, code, title, traceId);
  }
  return problem(500, "INTERNAL_ERROR", "The request could not be completed.", traceId);
};
