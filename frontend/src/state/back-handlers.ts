// What Back does on the page in front, where the system does not say it by itself: in a browser and on an iPhone.
type BackHandler = () => unknown;

const handlers: BackHandler[] = [];
const listeners = new Set<() => void>();
const changed = () => { for (const listener of [...listeners]) listener(); };

export function addBackHandler(handler: BackHandler) {
  handlers.push(handler);
  changed();
  let added = true;
  return { remove: () => {
    if (!added) return;
    added = false;
    handlers.splice(handlers.lastIndexOf(handler), 1);
    changed();
  } };
}

/** As on Android, the one added last is asked first, until one has done something. */
export const runBack = () => [...handlers].reverse().some(handler => !!handler());
export const hasBackHandler = () => handlers.length > 0;

export function onBackHandlersChanged(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const BACK_SWIPE_DISTANCE = 80;
/** A finger that came from the left edge and is lifted now. One that was brought back, or went mostly up or down, meant no Back. */
export const isBackSwipe = (dx: number, dy: number) => dx >= BACK_SWIPE_DISTANCE && dx >= Math.abs(dy) * 1.5;
