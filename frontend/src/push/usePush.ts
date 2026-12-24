import { useEffect, useRef, useState } from "react";
import type { PushPreferences } from "../../../contracts/chat";
import type { DevicePushToken } from "expo-notifications";
import { Platform } from "react-native";
import type { ChatClient } from "../chat/client";
import { hasConnectionIssue, subscribeToConnectionStatus } from "../state/connection-status";
import { withRequestDeadline } from "../state/request-deadline";
import { flushPushUnbindCompensation, installationId, pushProjectId, registerPushInstallation } from "./device";

export type PushStatus = "pending" | "off" | "unsupported" | "denied" | "on";

export function usePushRegistration(client: ChatClient | undefined, enabled: boolean | undefined, active: boolean, preferences?: PushPreferences) {
  const projectId = pushProjectId();
  const [status, setStatus] = useState<PushStatus>("pending");
  const prompted = useRef(false);
  useEffect(() => {
    if (!preferences || !active || !projectId || enabled !== true || !client?.savePushDevice) return;
    const save = client.savePushDevice;
    setStatus("pending");
    const platform = Platform.OS === "android" ? "android" : "ios";
    let current = true;
    let refreshing = false;
    let queuedToken: DevicePushToken | undefined;
    let subscription: { remove(): void } | undefined;
    void import("expo-notifications").then(async notifications => {
      const register = async (devicePushToken?: DevicePushToken) => {
        if (!current) return;
        if (refreshing) { queuedToken = devicePushToken; return; }
        refreshing = true;
        try {
          if (platform === "android") await notifications.setNotificationChannelAsync("default", {
            name: "消息通知", importance: notifications.AndroidImportance.DEFAULT,
          });
          let permissions = await notifications.getPermissionsAsync();
          if (!permissions.granted && permissions.canAskAgain && !prompted.current && current) {
            prompted.current = true;
            permissions = await notifications.requestPermissionsAsync();
          }
          if (!current) return;
          if (!permissions.granted) { setStatus("denied"); return; }
          const [id, result] = await Promise.all([
            installationId(), withRequestDeadline(() => notifications.getExpoPushTokenAsync({ projectId, devicePushToken })),
          ]);
          if (!current) return;
          await registerPushInstallation((id, input) => current ? save(id, input) : Promise.resolve(), id, {
            platform, token: result.data, preferences,
          });
          if (current) setStatus("on");
        } catch {
          if (current) setStatus("pending");
        } finally {
          refreshing = false;
          const next = queuedToken;
          queuedToken = undefined;
          if (next) void register(next);
        }
      };
      if (!current) return;
      subscription = notifications.addPushTokenListener(token => { void register(token); });
      await register();
    }).catch(() => undefined);
    return () => { current = false; subscription?.remove(); };
  }, [active, client, enabled, projectId, preferences]);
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
