import type { ChatReminder } from "../../../contracts/chat.ts";

/** iOS keeps the 64 soonest notifications an app has scheduled and drops the rest without a word. */
export const MAX_PENDING_NOTICES = 64;
const PREFIX = "reminder:";

export type CompanionReminders = {
  companionId: string;
  name: string;
  /** Left out when they could not be read: what is already scheduled for this Companion stays. */
  items?: readonly ChatReminder[];
};
export type PendingNotice = { identifier: string; title?: string | null; body?: string | null; exact?: unknown };
export type ReminderNotice = { identifier: string; companionId: string; title: string; body: string; at: number };

/**
 * Makes what the phone has scheduled match the waiting reminders. Times are instants, so a phone that
 * travels rings at the same moment as the server. A Companion that is not listed, and any other
 * account, loses its notices. `exact`: whether the phone rings on the minute now. One scheduled when that
 * was otherwise is scheduled again.
 */
export function planReminderNotices({ ownerId, companions, pending, now, showContent, exact }: {
  ownerId: string;
  companions: readonly CompanionReminders[];
  pending: readonly PendingNotice[];
  now: number;
  showContent: boolean;
  exact: boolean;
}): { cancel: string[]; schedule: ReminderNotice[] } {
  const scope = (companionId: string) => `${PREFIX}${ownerId}:${companionId}:`;
  const unread = companions.filter(companion => !companion.items).map(companion => scope(companion.companionId));
  const ours = pending.filter(notice => notice.identifier.startsWith(PREFIX));
  const kept = new Set(ours.filter(notice => unread.some(prefix => notice.identifier.startsWith(prefix))).map(notice => notice.identifier));
  const room = Math.max(0, MAX_PENDING_NOTICES - (pending.length - ours.length) - kept.size);
  const wanted = companions.flatMap(({ companionId, name, items = [] }) => items.flatMap((reminder): ReminderNotice[] => {
    const at = Date.parse(reminder.dueAt);
    if (reminder.status !== "WAITING" || !Number.isFinite(at) || at <= now) return [];
    return [{
      identifier: `${scope(companionId)}${reminder.id}:${at}`, companionId, at,
      ...(showContent ? { title: name, body: `提醒你：${reminder.note}` }
        : { title: "到点提醒", body: "你设的提醒到时间了，打开看看。" }),
    }];
  })).sort((a, b) => a.at - b.at).slice(0, room);
  const identifiers = new Set(wanted.map(notice => notice.identifier));
  return {
    cancel: ours.map(notice => notice.identifier).filter(identifier => !kept.has(identifier) && !identifiers.has(identifier)),
    schedule: wanted.filter(notice => !ours.some(item =>
      item.identifier === notice.identifier && item.title === notice.title && item.body === notice.body && item.exact === exact)),
  };
}

export type ReminderNoticeSettings = {
  /** The note may stand on the lock screen. */
  showContent: boolean;
  /** The Owner said "not now" to the question; settings can still turn it on. */
  declined: boolean;
  /** The same about messages (PushQuestion). A reminder set later is still asked about. */
  pushDeclined?: boolean;
};

export function reminderSettingsKey(ownerId: string): string {
  return `companion:reminder-notices:v1:${encodeURIComponent(ownerId)}`;
}

export function decodeReminderSettings(raw: string | null): ReminderNoticeSettings {
  let saved: Partial<ReminderNoticeSettings> | null = null;
  try { saved = raw === null ? null : JSON.parse(raw); } catch { /* The private choice is the default. */ }
  return { showContent: saved?.showContent === true, declined: saved?.declined === true,
    ...(saved?.pushDeclined === true && { pushDeclined: true }) };
}
