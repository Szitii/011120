// What a sheet that opens by itself has to wait for. One phone, one person: module state is enough.
const holds = new Set<symbol>();
let composer: { text: string; focused: boolean; changedAt: number } | undefined;

const TYPING_PAUSE_MS = 60_000;
/** The field is empty for a moment between one short message and the next. */
const SENT_PAUSE_MS = 10_000;

/** A recording under way, or anything else on top of the page. Returns the release. */
export function holdInterruptions(): () => void {
  const hold = Symbol();
  holds.add(hold);
  return () => { holds.delete(hold); };
}

/** The turn of a sheet that opens by itself; undefined while it has to wait. Until it is given back no other one opens. */
export function takeTurn(inputFocused: boolean, now = Date.now()): (() => void) | undefined {
  return canInterrupt(inputFocused, now) ? holdInterruptions() : undefined;
}

/** What the chat composer on the page holds and whether it has the cursor; undefined once it is gone. */
export function noteComposer(text?: string, focused = false, now = Date.now()): void {
  composer = text === undefined ? undefined
    : { text, focused, changedAt: composer?.text === text ? composer.changedAt : now };
}

export function canInterrupt(inputFocused: boolean, now = Date.now()): boolean {
  if (holds.size) return false;
  // Counts without the cursor too: emoji are picked from a panel.
  if (composer && now - composer.changedAt < (composer.text ? TYPING_PAUSE_MS : SENT_PAUSE_MS)) return false;
  // In a chat the cursor stays in the field for hours. In any other field it means someone is writing.
  return !inputFocused || !!composer?.focused;
}
