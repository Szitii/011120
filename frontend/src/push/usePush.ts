import { useEffect, useRef, useState } from "react";
import type { PushPreferences } from "../../../contracts/chat";
import type { DevicePushToken } from "expo-notifications";
import { Platform } from "react-native";
import type { ChatClient } from "../chat/client";
import { hasConnectionIssue, subscribeToConnectionStatus } from "../state/connection-status";
import { poll } from "../state/polling";
import { createFreshness } from "../state/freshness";
import { withRequestDeadline } from "../state/request-deadline";
import { flushPushUnbindCompensation, installationId, pushProjectId, registerPushInstallation, silencePhone } from "./device";
import { onNoticePermission } from "./reminder-notices";

/** "ask": the phone has not been asked yet. PushQuestion explains first; the system's own question comes only once. */
export type PushStatus = "pending" | "off" | "unsupported" | "ask" | "denied" | "on";
const REGISTER_AGAIN_MS = 86_400_000;
const RETRY_MS = 15_000;

export function usePushRegistration(client: ChatClient | undefined, enabled: boolean | undefined, active: boolean, preferences?: PushPreferences,
  mutedChats?: string[]) {
  const projectId = pushProjectId();
  const [status, setStatus] = useState<PushStatus>("pending");
  const [registered] = useState(() => createFreshness(REGISTER_AGAIN_MS));
  const muted = mutedChats && JSON.stringify(mutedChats);
  useEffect(() => {
    if (!preferences || !active || !projectId || enabled !== true || !client?.savePushDevice) return;
    const save = client.savePushDevice;
    const platform = Platform.OS === "android" ? "android" : "ios";
    let current = true;
    let refreshing = false;
    let queuedToken: DevicePushToken | undefined;
    let subscription: { remove(): void } | undefined;
    let stopListening: (() => void) | undefined;
    let stopTrying: (() => void) | undefined;
    void import("expo-notifications").then(notifications => {
      /** False when it has to be tried again: without it nothing arrives once the app is closed. */
      const register = async (devicePushToken?: DevicePushToken): Promise<boolean> => {
        if (!current) return true;
        if (refreshing) { queuedToken = devicePushToken; return false; }
        refreshing = true;
        try {
          if (platform === "android") await notifications.setNotificationChannelAsync("default", {
            name: "消息通知", importance: notifications.AndroidImportance.DEFAULT,
          });
          const permissions = await notifications.getPermissionsAsync();
          if (!current) return true;
          if (!permissions.granted) { setStatus(permissions.canAskAgain ? "ask" : "denied"); return true; }
          setStatus(known => known === "on" ? known : "pending");
          // What the last sign-out still owes takes this phone's token away: that comes first, not after the token was sent.
          if (!await silencePhone()) return false;
          const phone = devicePushToken ?? await withRequestDeadline(() => notifications.getDevicePushTokenAsync());
          const details = { platform, preferences, ...(muted ? { mutedChats: JSON.parse(muted) as string[] } : {}) } as const;
          const sent = JSON.stringify([phone.data, details]);
          if (registered.holds(sent)) { if (current) setStatus("on"); return true; }
          const [id, result] = await Promise.all([
            installationId(), withRequestDeadline(() => notifications.getExpoPushTokenAsync({ projectId, devicePushToken: phone })),
          ]);
          if (!current) return true;
          await registerPushInstallation((id, input) => current ? save(id, input).then(() => registered.mark(sent)) : Promise.resolve(), id, {
            ...details, token: result.data,
          });
          if (current) setStatus("on");
          return true;
        } catch {
          if (current) setStatus("pending");
          return false;
        } finally {
          refreshing = false;
          const next = queuedToken;
          queuedToken = undefined;
          if (next) void register(next);
        }
      };
      if (!current) return;
      const keepTrying = () => {
        stopTrying?.();
        const stop = stopTrying = poll(async () => {
          if (!await register()) return false;
          stop();
        }, RETRY_MS);
      };
      subscription = notifications.addPushTokenListener(token => { void register(token); });
      stopListening = onNoticePermission(keepTrying);
      keepTrying();
    }).catch(() => undefined);
    return () => { current = false; subscription?.remove(); stopListening?.(); stopTrying?.(); };
  }, [active, client, enabled, projectId, preferences, muted]);
  if (enabled === false) return "off";
  if (!projectId || !client?.savePushDevice) return "unsupported";
  return preferences ? status : "pending";
}

export function usePushResponses(ready: boolean, onResponse: (data: unknown) => void) {
  const callback = useRef(onResponse);
  callback.current = onResponse;
  useEffect(() => {
    // Reminders scheduled on the phone are tapped too, also in builds without push.
    if (!ready || (Platform.OS !== "ios" && Platform.OS !== "android")) return;
    let current = true;
    let subscription: { remove(): void } | undefined;
    const seen = new Set<string>();
    void import("expo-notifications").then(notifications => {
      if (!current) return;
      const handle = (response: ReturnType<typeof notifications.getLastNotificationResponse>) => {
        if (!current || !response || response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER) return;
        const request = response.notification.request;
        if (seen.has(request.identifier)) return;
        seen.add(request.identifier);
        notifications.clearLastNotificationResponse();
        callback.current(request.content.data);
      };
      subscription = notifications.addNotificationResponseReceivedListener(handle);
      handle(notifications.getLastNotificationResponse());
    }).catch(() => undefined);
    return () => { current = false; subscription?.remove(); };
  }, [ready]);
}

/** On the sign-in page: whoever has the phone now must not see what comes for the last account. */
export function useSilentPhone(signedOut: boolean) {
  useEffect(() => {
    if (!signedOut || (Platform.OS !== "ios" && Platform.OS !== "android")) return;
    const stop = poll(async () => {
      if (!await silencePhone()) return false;
      stop();
    }, 15_000);
    return stop;
  }, [signedOut]);
}

export function usePushUnbindCompensation(active: boolean, getAccessToken: () => Promise<string | undefined>) {
  const tokenRef = useRef(getAccessToken);
  tokenRef.current = getAccessToken;

  useEffect(() => {
    let mounted = true;
    const run = () => {
      if (!mounted || hasConnectionIssue()) return;
      void flushPushUnbindCompensation(() => tokenRef.current());
    };
    run();
    const unsubscribe = subscribeToConnectionStatus(() => {
      if (!hasConnectionIssue()) run();
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [active]);
}
