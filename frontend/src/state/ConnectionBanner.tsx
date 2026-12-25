import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { TopGlassToast } from "../components/TopGlassToast";
import { hasConnectionIssue, subscribeToConnectionStatus } from "./connection-status";
import { wakePolling } from "./polling";

export function useConnectionIssue() {
  return useSyncExternalStore(subscribeToConnectionStatus, hasConnectionIssue, () => false);
}

// Announce each outage once, without resizing the navigation or keyboard surface.
export function ConnectionBanner({ active }: { active: boolean }) {
  const connectionIssue = useConnectionIssue();
  const [browserOffline, setBrowserOffline] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const hide = useCallback(() => setDismissed(true), []);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const update = () => setBrowserOffline(window.navigator.onLine === false);
    const online = () => { update(); wakePolling(); };
    window.addEventListener("online", online);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", update);
    };
  }, []);
  const issue = browserOffline || connectionIssue;
  useEffect(() => { if (!issue) setDismissed(false); }, [issue]);
  if (!active || !issue || dismissed) return null;
  return <TopGlassToast icon="cloud-offline-outline" onHide={hide}
    message={browserOffline ? "当前离线，联网后自动更新" : "网络不稳定，稍后自动重试"} />;
}
