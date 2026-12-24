/** One stretch of continuous use: time in front, across absences too short to be a break. */
export interface UsageStretch {
  usedMs: number;
  /** How many of the marks passed so far the person has answered. */
  answered: number;
  /** The last moment that was counted. */
  seenAt: number;
}

export const REMIND_EVERY_MS = 2 * 60 * 60_000;
export const BREAK_MS = 10 * 60_000;

/** `inFront`: whether the app was in the foreground since the last count. Time away is never counted as use. */
export function countUsage(stretch: UsageStretch | undefined, now: number, inFront: boolean): UsageStretch {
  // A clock set back must not end the stretch, and one set forward looks like a break.
  const passed = stretch ? Math.max(0, now - stretch.seenAt) : 0;
  if (!stretch || passed >= BREAK_MS) return { usedMs: 0, answered: 0, seenAt: now };
  return { ...stretch, usedMs: stretch.usedMs + (inFront ? passed : 0), seenAt: now };
}

const marksPassed = (stretch: UsageStretch) => Math.floor(stretch.usedMs / REMIND_EVERY_MS);

export function reminderDue(stretch: UsageStretch): boolean {
  return marksPassed(stretch) > stretch.answered;
}

/** The next reminder comes at the next mark, even when this one had to wait past its own. */
export function answerReminder(stretch: UsageStretch): UsageStretch {
  return { ...stretch, answered: marksPassed(stretch) };
}

export function usageText(usedMs: number): string {
  const minutes = Math.floor(usedMs / 60_000);
  return `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ""}`;
}

/** What an earlier run of the app left on the phone; anything unreadable starts a new stretch. */
export function readStretch(saved: string | null): UsageStretch | undefined {
  try {
    const value = JSON.parse(saved ?? "null") as UsageStretch | null;
    return value && [value.usedMs, value.answered, value.seenAt].every(part => Number.isFinite(part) && part >= 0)
      ? { usedMs: value.usedMs, answered: value.answered, seenAt: value.seenAt } : undefined;
  } catch { return undefined; }
}
