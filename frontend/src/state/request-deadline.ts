export const STARTUP_TIMEOUT_MS = 15_000;

const READ_TIMEOUT_MS = 20_000;
const WRITE_TIMEOUT_MS = 45_000;
const SLOW_TIMEOUT_MS = 120_000;
// Whole files on a phone's uplink, and routes where the server waits for a model or a speech service (up to 90 s).
const SLOW_WRITES = /\/v0\/(?:companion-imports|chat-logs|voices|chats\/[^/]+\/voice|companions\/[^/]+\/(?:diary|connection)|community\/agent)(?:[/?]|$)/;

// Android's HTTP client has no timeout of its own, so a request without one of these can wait forever.
export function requestTimeoutMs(method: string | undefined, url: string): number {
  if (/\/auth\/v1\//.test(url)) return STARTUP_TIMEOUT_MS;
  if (!method || method === "GET") return /\/v0\/export(?:\?|$)/.test(url) ? SLOW_TIMEOUT_MS : READ_TIMEOUT_MS;
  return SLOW_WRITES.test(url) ? SLOW_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

export class RequestTimeoutError extends Error {
  constructor() { super("Request timed out."); }
}

/** No answer came at all. A browser says so with a TypeError; the phone's own fetch with a plain Error. */
export class UnreachableError extends TypeError {
  constructor(cause: unknown) { super(cause instanceof Error ? cause.message : String(cause), { cause }); }
}

export async function withRequestDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = STARTUP_TIMEOUT_MS,
  accountSignal?: AbortSignal,
  requestSignal?: AbortSignal,
): Promise<T> {
  const accountError = () => new Error("Account session changed.");
  const requestError = () => new Error("Request cancelled.");
  if (accountSignal?.aborted) throw accountError();
  if (requestSignal?.aborted) throw requestError();
  const controller = new AbortController();
  let reject!: (reason: Error) => void;
  const interrupted = new Promise<never>((_, onReject) => { reject = onReject; });
  const interrupt = (error: Error) => {
    reject(error);
    controller.abort();
  };
  const cancelAccount = () => interrupt(accountError());
  const cancelRequest = () => interrupt(requestError());
  const timer = setTimeout(() => interrupt(new RequestTimeoutError()), timeoutMs);
  accountSignal?.addEventListener("abort", cancelAccount, { once: true });
  requestSignal?.addEventListener("abort", cancelRequest, { once: true });

  try {
    return await Promise.race([interrupted, Promise.resolve().then(() => operation(controller.signal))]);
  } finally {
    clearTimeout(timer);
    accountSignal?.removeEventListener("abort", cancelAccount);
    requestSignal?.removeEventListener("abort", cancelRequest);
  }
}
