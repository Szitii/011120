export const DATE_LINGER_MS = 1200;
export const LATEST_KEYBOARD_ANCHOR = 120;

export function keyboardOverlap(windowBottom: number, screenY?: number): number {
  if (!Number.isFinite(windowBottom) || screenY === undefined || !Number.isFinite(screenY)) return 0;
  return Math.max(0, Math.round(windowBottom - screenY));
}

export function shouldAnchorAfterKeyboard(offset: number, jumpPending: boolean): boolean {
  return !jumpPending && Number.isFinite(offset) && Math.abs(offset) <= LATEST_KEYBOARD_ANCHOR;
}

export function floatingDateDuringScroll(previous: number, offset: number, sentAt: string | undefined, now: number) {
  if (!sentAt || !Number.isFinite(offset) || !Number.isFinite(previous) || Math.abs(offset - previous) < 0.5 || offset <= 48) return;
  const date = new Date(sentAt);
  if (!Number.isFinite(date.getTime())) return;
  return {
    label: `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`,
    expiresAt: now + DATE_LINGER_MS,
  };
}

/** The message the list is on its way to, for as long as it takes to get there. */
export type Jump = { id: string; attempts: number; stuck: number; measured: number; kind: "search" | "unread" };
export const jumpTo = (id: string, kind: Jump["kind"]): Jump => ({ id, attempts: 0, stuck: 0, measured: -1, kind });

/** The list could not get there. Rows are measured only as it reaches them: another try, as long as it gets further. */
export function tryJumpAgain(jump: Jump, highestMeasured: number): boolean {
  jump.stuck = highestMeasured > jump.measured ? 0 : jump.stuck + 1;
  jump.measured = Math.max(jump.measured, highestMeasured);
  if (jump.stuck >= 5) return false;
  jump.attempts++;
  return true;
}
