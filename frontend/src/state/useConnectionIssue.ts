import { useSyncExternalStore } from "react";
import { hasConnectionIssue, subscribeToConnectionStatus } from "./connection-status";

export function useConnectionIssue() {
  return useSyncExternalStore(subscribeToConnectionStatus, hasConnectionIssue, () => false);
}
