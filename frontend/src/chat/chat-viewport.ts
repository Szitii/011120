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
