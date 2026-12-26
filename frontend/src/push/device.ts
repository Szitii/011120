import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import type { PushDeviceInput } from "../../../contracts/chat";
import { withRequestDeadline } from "../state/request-deadline";
import { createPushUnbindCompensation } from "./unbindCompensation";

const INSTALLATION_KEY = "companion-push-installation-v1";
const DEVICE_WRITE_TIMEOUT_MS = 3_000;
const SILENCE_TIMEOUT_MS = 10_000;
const idOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let pendingInstallation: Promise<string> | undefined;
let pendingWrite: Promise<unknown> = Promise.resolve();
export const pushUnbindCompensation = createPushUnbindCompensation(AsyncStorage);

function sequenceWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = pendingWrite.then(write, write);
  pendingWrite = result.catch(() => undefined);
  return result;
}

export function pushProjectId(): string | undefined {
  if ((Platform.OS !== "ios" && Platform.OS !== "android") || Constants.executionEnvironment === "storeClient") return;
  const id = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof id === "string" && id ? id : undefined;
}

export function installationId(): Promise<string> {
  pendingInstallation ??= SecureStore.getItemAsync(INSTALLATION_KEY, idOptions).then(async existing => {
    if (existing) return existing;
    const id = `installation-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    await SecureStore.setItemAsync(INSTALLATION_KEY, id, idOptions);
    return id;
  }).catch(error => { pendingInstallation = undefined; throw error; });
  return pendingInstallation;
}

export async function registerPushInstallation(save: (id: string, input: PushDeviceInput) => Promise<void>, id: string, input: PushDeviceInput) {
  await sequenceWrite(() => save(id, input));
  await pushUnbindCompensation.markDeviceBound(id).catch(() => undefined);
}

async function deletePushDevice(baseUrl: string, id: string, accessToken: string, signal?: AbortSignal): Promise<Response> {
  return fetch(`${baseUrl.replace(/\/$/, "")}/v0/push-devices/${encodeURIComponent(id)}`, {
    method: "DELETE",
    signal,
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

/**
 * Whatever the server still sends, nothing arrives on a phone that is not registered with the system. iOS does it
 * by itself, Android asks Google and needs the network. True when there is nothing left to do.
 */
export async function silencePhone(): Promise<boolean> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return true;
  return pushUnbindCompensation.silencePhone(async () => {
    const notifications = await import("expo-notifications");
    await withRequestDeadline(() => notifications.unregisterForNotificationsAsync(), SILENCE_TIMEOUT_MS);
  });
}

export async function unregisterPushInstallation(baseUrl: string, accessToken: string): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const id = await SecureStore.getItemAsync(INSTALLATION_KEY, idOptions);
  if (!id) return;
  try {
    await withRequestDeadline(
      signal => sequenceWrite(async () => {
        if (signal.aborted) throw new Error("Push removal timed out");
        const response = await deletePushDevice(baseUrl, id, accessToken, signal);
        if (!response.ok && response.status !== 404) throw new Error("Push registration removal failed");
      }),
      DEVICE_WRITE_TIMEOUT_MS,
    );
  } catch (error) {
    await pushUnbindCompensation.recordFailure({ installationId: id, baseUrl });
    if (!await silencePhone()) throw error;
  }
}

export async function flushPushUnbindCompensation(getAccessToken: () => Promise<string | undefined>): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  await silencePhone().catch(() => false);
  await pushUnbindCompensation.flush(async entry => {
    const token = await getAccessToken().catch(() => undefined);
    if (!token) return "retry";
    return withRequestDeadline(
      signal => sequenceWrite(async () => {
        if (signal.aborted) return "retry";
        const response = await deletePushDevice(entry.baseUrl, entry.installationId, token, signal);
        if (response.ok || response.status === 404) return "done";
        if (response.status === 401 || response.status === 403) return "drop";
        return "retry";
      }),
      DEVICE_WRITE_TIMEOUT_MS,
    );
  }).catch(() => undefined);
}
