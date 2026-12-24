import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { APP_VERSION } from "../app-version";
import { createErrorQueue, type SendErrorReport } from "./queue";
import { errorReport, isExpected } from "./report";

const queue = createErrorQueue(AsyncStorage);
const noted = new WeakSet<object>();
let screen: string | undefined;
let send: SendErrorReport | undefined;

const platform = ({ ios: "IOS", android: "ANDROID" } as const)[Platform.OS as "ios" | "android"] ?? "WEB";
/** "iOS 18.2", "Android 35", "Chrome 143": never the whole user agent. */
function system(): string | undefined {
  if (platform === "IOS") return `iOS ${Platform.Version}`;
  if (platform === "ANDROID") return `Android ${Platform.Version}`;
  const found = /(Firefox|Edg|Chrome|Version)\/(\d+)/.exec(globalThis.navigator?.userAgent ?? "");
  return found ? `${found[1] === "Version" ? "Safari" : found[1]} ${found[2]}` : undefined;
}

const flush = () => send ? queue.flush(send).catch(() => undefined) : Promise.resolve();

/** The page the app is on: a name from its own list of routes. */
export function setErrorScreen(name: string) { screen = name; }

/**
 * Notes an error for the team: stored on this device without anything private, sent when there is an
 * account. It cannot fail and cannot be the reason for the next error, and is done as soon as it is stored.
 * While developing, the error is on the developer's own screen already.
 */
export async function noteError(error: unknown, details: { fatal?: boolean; componentStack?: string | null; screen?: string } = {}): Promise<void> {
  try {
    if (__DEV__ || isExpected(error)) return;
    if (typeof error === "object" && error !== null) {
      if (noted.has(error)) return;
      noted.add(error);
    }
    const kept = await queue.add(errorReport(error, {
      fatal: details.fatal === true, componentStack: details.componentStack,
      screen: details.screen ?? screen, appVersion: APP_VERSION, platform, osVersion: system(), at: new Date(),
    }));
    if (kept) void flush();
  } catch { /* The app goes on; this one is lost. */ }
}

/** From here on what waits, and what comes, goes out with this account. Returns a function that ends it. */
export function sendErrorsWith(report: SendErrorReport): () => void {
  send = report;
  void flush();
  return () => { if (send === report) send = undefined; };
}
