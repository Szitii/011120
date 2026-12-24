import { Platform } from "react-native";
import { noteError } from "./reporter";

type Handler = (error: unknown, fatal?: boolean) => void;
interface NativeGlobals {
  ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(handler: Handler): void };
  HermesInternal?: { enablePromiseRejectionTracker?(options: { allRejections: boolean; onUnhandled(id: number, reason: unknown): void }): void };
}

/** Longest a dying app waits for its last words to reach the disk. */
const LAST_WORDS_MS = 1_000;

function listen() {
  if (Platform.OS === "web") {
    if (typeof window === "undefined") return;
    window.addEventListener("error", event => { if (event.error) void noteError(event.error); });
    window.addEventListener("unhandledrejection", event => { void noteError(event.reason); });
    return;
  }
  // Developing, the red screen and its warnings do this better.
  if (__DEV__) return;
  const { ErrorUtils, HermesInternal } = globalThis as NativeGlobals;
  const usual = ErrorUtils?.getGlobalHandler();
  ErrorUtils?.setGlobalHandler((error, fatal) => {
    const written = noteError(error, { fatal });
    // The usual handler closes the app when the error is fatal.
    if (!fatal) return usual?.(error, fatal);
    void Promise.race([written, new Promise(resolve => setTimeout(resolve, LAST_WORDS_MS))]).finally(() => usual?.(error, fatal));
  });
  HermesInternal?.enablePromiseRejectionTracker?.({ allRejections: true, onUnhandled: (_id, reason) => { void noteError(reason); } });
}

listen();
