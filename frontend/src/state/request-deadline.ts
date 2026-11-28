export const STARTUP_TIMEOUT_MS = 15_000;

export class RequestTimeoutError extends Error {
  constructor() { super("Request timed out."); }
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
