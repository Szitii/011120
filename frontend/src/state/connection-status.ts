import { requestTimeoutMs, RequestTimeoutError, UnreachableError, withRequestDeadline } from "./request-deadline.ts";

const FAILURE_WINDOW_MS = 15_000;
const listeners = new Set<() => void>();
let lastFailureAt: number | undefined;
let connectionIssue = false;

/** No answer came, so nobody here knows whether the server did what it was asked. UnreachableError is a TypeError. */
export function isConnectionError(error: unknown): boolean {
  return error instanceof RequestTimeoutError || error instanceof TypeError;
}

export function hasConnectionIssue() {
  return connectionIssue;
}

export function subscribeToConnectionStatus(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setConnectionIssue(next: boolean) {
  if (next === connectionIssue) return;
  connectionIssue = next;
  for (const listener of listeners) listener();
}

export function fetchWithConnectionStatus(url: string, init: RequestInit): Promise<Response>;
export function fetchWithConnectionStatus<T>(url: string, init: RequestInit, consume: (response: Response) => Promise<T>, requestSignal?: AbortSignal): Promise<T>;
export async function fetchWithConnectionStatus<T>(
  url: string,
  init: RequestInit,
  consume?: (response: Response) => Promise<T>,
  requestSignal?: AbortSignal,
): Promise<Response | T> {
  const read = async (signal: AbortSignal) => {
    const response = await fetch(url, { ...init, signal }).catch(error => { throw new UnreachableError(error); });
    return consume ? consume(response) : response;
  };
  let result: Response | T;
  try {
    result = await withRequestDeadline(read, requestTimeoutMs(init.method, url), init.signal ?? undefined, requestSignal);
  } catch (error) {
    if (!init.signal?.aborted && !requestSignal?.aborted && error instanceof Error && error.name !== "AbortError") {
      const now = Date.now();
      if (lastFailureAt !== undefined && now - lastFailureAt <= FAILURE_WINDOW_MS) setConnectionIssue(true);
      lastFailureAt = now;
    }
    throw error;
  }

  if (!init.signal?.aborted && !requestSignal?.aborted) {
    lastFailureAt = undefined;
    setConnectionIssue(false);
  }
  return result;
}
