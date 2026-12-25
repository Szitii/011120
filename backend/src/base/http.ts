/** A request and its answer as every module sees them, and the errors a route throws for the caller to hear of. */

export interface MvpHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  /**
   * Takes the body off the wire. Called once the request has shown who it is from (`who`) and that they
   * may ask; what it gives takes the place of `body`. Left out where the body is already here.
   */
  readonly read?: (who: string) => Promise<unknown>;
  /** The network address it came from (addressOf), for the limit on requests nobody has signed. */
  readonly address?: string;
  /** Aborted when the caller hung up before it was answered: a request that waits (a long poll) stops waiting. */
  readonly gone?: AbortSignal;
}

export interface MvpHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** 404 as every route says it: what is asked for is not there, or not the caller's. */
export const NOT_FOUND = [404, "RESOURCE_NOT_FOUND", "The requested resource was not found."] as const;

/** A request refused for what it is, before any route's own answer. `retryAfter`: seconds, for a 429. */
export class RequestProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly retryAfter: number | undefined;

  constructor(status: number, code: string, title: string, retryAfter?: number) {
    super(code);
    this.name = "RequestProblem";
    this.status = status;
    this.code = code;
    this.title = title;
    this.retryAfter = retryAfter;
  }
}

export class ApiAuthenticationError extends Error {
  readonly code: "AUTHENTICATION_REQUIRED" | "INVALID_TOKEN";

  constructor(code: "AUTHENTICATION_REQUIRED" | "INVALID_TOKEN") {
    super(code);
    this.name = "ApiAuthenticationError";
    this.code = code;
  }
}

export class OwnerSessionError extends Error {
  readonly code: "FORBIDDEN" | "SERVICE_UNAVAILABLE";

  /** `cause`: why the sign-in could not be checked, for the server log alone. */
  constructor(code: "FORBIDDEN" | "SERVICE_UNAVAILABLE", cause?: unknown) {
    super(code, { cause });
    this.code = code;
    this.name = "OwnerSessionError";
  }
}

export interface ApiProblem {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly messageClass: "AUTH" | "PERMISSION" | "VALIDATION" | "CONFLICT" | "RATE_LIMIT" | "AVAILABILITY" | "CAPABILITY" | "INTERNAL";
  readonly retryHint: "DO_NOT_RETRY" | "RETRY_SAME_REQUEST" | "RETRY_AFTER" | "REFRESH_AND_RETRY";
  readonly traceId: string;
}
