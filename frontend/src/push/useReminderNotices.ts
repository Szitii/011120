import { useCallback, useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatClient } from "../chat/client";
import { formatReminderTime, onRemindersChanged } from "../chat/reminders";
import { createQueue } from "../state/in-order";
import { askExactNotices, askNoticePermission, canScheduleNotices, onNoticePermission, readExactNotices, readNoticePermission, scheduleReminderNotices,
  type NoticePermission } from "./reminder-notices";
import type { PushStatus } from "./usePush";
import { decodeReminderSettings, reminderSettingsKey, type ReminderNoticeSettings } from "./reminder-plan";

type Companion = { companionId: string; displayName: string };
type Delivery = "phone" | "push" | "off";
const PUSH_GRACE_MS = 10_000;

/** Who rings when a reminder is due; undefined while it is not known yet, and then nothing scheduled is touched. */
export function useReminderDelivery(messages: boolean | undefined, push: PushStatus): Delivery | undefined {
  // The phone is registering for push. If that does not work out, it rings itself.
  const registering = push === "pending";
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    setGaveUp(false);
    if (!registering) return;
    const timer = setTimeout(() => setGaveUp(true), PUSH_GRACE_MS);
    return () => clearTimeout(timer);
  }, [registering]);
  if (messages === undefined) return undefined;
  if (!messages) return "off";
  if (push === "on") return "push";
  return registering && !gaveUp ? undefined : "phone";
}

/**
 * Rings on this phone when a reminder is due, so it does not depend on the app being open or on push.
 * `delivery` "push": the server's notification covers it, and a second one would ring twice.
 * "off": the Owner turned the messages' notifications off.
 */
export function useReminderNotices({ client, ownerId, companions, active, delivery, signal }: {
  client: ChatClient | undefined;
  ownerId: string | undefined;
  companions: readonly Companion[] | undefined;
  active: boolean;
  delivery: Delivery | undefined;
  signal?: AbortSignal;
}) {
  const scope = canScheduleNotices && client?.listReminders ? ownerId : undefined;
  const [loaded, setLoaded] = useState<{ ownerId: string; value: ReminderNoticeSettings }>();
  const settings = loaded && loaded.ownerId === scope ? loaded.value : undefined;
  const [permission, setPermission] = useState<NoticePermission>();
  const [exact, setExact] = useState(true);
  /** The soonest reminder nobody will hear, for the question. */
  const [unheard, setUnheard] = useState<string>();

  useEffect(() => {
    if (!scope) return;
    let current = true;
    void AsyncStorage.getItem(reminderSettingsKey(scope)).catch(() => null).then(raw => {
      if (current) setLoaded({ ownerId: scope, value: decodeReminderSettings(raw) });
    });
    return () => { current = false; };
  }, [scope]);

  const showContent = settings?.showContent;
  const sync = useCallback(async (only?: string) => {
    if (!scope || !client?.listReminders || !companions || !delivery || showContent === undefined) return;
    const list = client.listReminders;
    const reminders = delivery !== "phone" ? [] : await Promise.all(companions.map(async ({ companionId, displayName }) => ({
      companionId, name: displayName,
      items: only !== undefined && only !== companionId ? undefined
        : await list(companionId).then(result => result.items, () => undefined),
    })));
    const [allowed, onTheMinute] = await Promise.all([readNoticePermission(), readExactNotices()]);
    if (signal?.aborted) return;
    setPermission(allowed);
    setExact(onTheMinute);
    if (allowed === "granted" || delivery !== "phone") {
      setUnheard(undefined);
      await scheduleReminderNotices({ ownerId: scope, companions: reminders, showContent, exact: onTheMinute, signal });
      return;
    }
    const now = Date.now();
    const next = reminders.flatMap(companion => companion.items ?? [])
      .filter(reminder => reminder.status === "WAITING" && Date.parse(reminder.dueAt) > now)
      .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))[0];
    if (next || only === undefined) setUnheard(next?.dueAt);
  }, [client, companions, delivery, scope, showContent, signal]);

  const latest = useRef(sync);
  latest.current = sync;
  // One at a time, each with the newest settings: a list read before a reminder was cancelled, or before
  // push took over, must not be the last one to set the phone's schedule.
  const [inOrder] = useState(createQueue);
  const run = useCallback((only?: string) => inOrder(() => latest.current(only)).catch(() => undefined), [inOrder]);
  useEffect(() => {
    if (active) void run();
  }, [active, run, sync]);
  useEffect(() => scope ? onRemindersChanged(companionId => { void run(companionId); }) : undefined, [run, scope]);
  useEffect(() => scope ? onNoticePermission(() => { void run(); }) : undefined, [run, scope]);

  const save = useCallback((patch: Partial<ReminderNoticeSettings>) => {
    if (!scope || !settings) return;
    const value = { ...settings, ...patch };
    setLoaded({ ownerId: scope, value });
    void AsyncStorage.setItem(reminderSettingsKey(scope), JSON.stringify(value)).catch(() => undefined);
  }, [scope, settings]);

  const allow = useCallback(async () => {
    const allowed = await askNoticePermission().catch(() => "denied" as const);
    setPermission(allowed);
    // Android can be asked a second time: refusing the system's question is a "not now" as well.
    save({ declined: allowed !== "granted" });
  }, [save]);
  const allowExact = useCallback(async () => {
    await askExactNotices().catch(() => undefined);
    await run();
  }, [run]);

  if (!scope || !settings || !delivery || !permission) return undefined;
  return {
    delivery, permission, exact, showContent: settings.showContent,
    /** The app being closed, a reminder set now would pass unheard. */
    silent: delivery === "off" || (delivery === "phone" && permission !== "granted"),
    /** Ask now: a reminder waits, and the system's own question was never shown or answered with "not now". */
    question: delivery === "phone" && permission === "ask" && !settings.declined && unheard ? formatReminderTime(unheard) : undefined,
    /** Whether to ask about messages is still open. While a reminder waits, that question comes first. */
    askAboutPush: !settings.declined && !settings.pushDeclined && !unheard,
    allow, allowExact,
    declinePush: () => save({ pushDeclined: true }),
    decline: () => save({ declined: true }),
    setShowContent: (value: boolean) => save({ showContent: value }),
  };
}

export type ReminderNotices = NonNullable<ReturnType<typeof useReminderNotices>>;
