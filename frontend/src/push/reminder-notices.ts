import { Platform } from "react-native";
import { createQueue } from "../state/in-order";
import { planReminderNotices, type CompanionReminders } from "./reminder-plan";

const CHANNEL = "reminders";
export const canScheduleNotices = Platform.OS === "ios" || Platform.OS === "android";
const load = () => import("expo-notifications");

// Signing out waits for a schedule that is under way, so nothing is added after everything was cancelled.
const inOrder = createQueue();

export type NoticePermission = "granted" | "ask" | "denied";
type Permissions = Awaited<ReturnType<Awaited<ReturnType<typeof load>>["getPermissionsAsync"]>>;
const permissionOf = (value: Permissions): NoticePermission => value.granted ? "granted" : value.canAskAgain ? "ask" : "denied";

export async function readNoticePermission(): Promise<NoticePermission> {
  return permissionOf(await (await load()).getPermissionsAsync());
}

async function ensureChannel(notifications: Awaited<ReturnType<typeof load>>) {
  if (Platform.OS === "android") await notifications.setNotificationChannelAsync(CHANNEL, {
    name: "到点提醒", importance: notifications.AndroidImportance.HIGH,
  });
}

export async function askNoticePermission(): Promise<NoticePermission> {
  const notifications = await load();
  // Android 13 shows its question only once a channel exists.
  await ensureChannel(notifications);
  return permissionOf(await notifications.requestPermissionsAsync());
}

export function scheduleReminderNotices(input: {
  ownerId: string; companions: readonly CompanionReminders[]; showContent: boolean; signal?: AbortSignal;
}): Promise<void> {
  return inOrder(async () => {
    if (input.signal?.aborted) return;
    const notifications = await load();
    const pending = (await notifications.getAllScheduledNotificationsAsync())
      .map(({ identifier, content }) => ({ identifier, title: content.title, body: content.body }));
    const { cancel, schedule } = planReminderNotices({ ...input, pending, now: Date.now() });
    for (const identifier of cancel) await notifications.cancelScheduledNotificationAsync(identifier);
    if (!schedule.length) return;
    await ensureChannel(notifications);
    for (const { identifier, companionId, title, body, at } of schedule) {
      if (input.signal?.aborted) return;
      // One the phone refuses (due this very moment) must not keep the later ones from ringing.
      await notifications.scheduleNotificationAsync({
        identifier,
        content: { title, body, sound: true, data: { kind: "LOCAL_REMINDER", ownerId: input.ownerId, companionId } },
        trigger: { type: notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
      }).catch(() => undefined);
    }
  });
}

/** The account leaves this phone: nothing rings any more, and nothing it said stays in the notification centre. */
export function clearReminderNotices(): Promise<void> {
  if (!canScheduleNotices) return Promise.resolve();
  return inOrder(async () => {
    const notifications = await load();
    await notifications.cancelAllScheduledNotificationsAsync();
    await notifications.dismissAllNotificationsAsync();
  });
}
