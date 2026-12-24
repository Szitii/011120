export function touchInset(size: number) {
  return Math.max(0, (44 - size) / 2);
}

/** How long a notice stays on the page, in ms: long enough to read it. */
export function noticeTime(message: string) {
  return Math.max(1800, message.length * 110);
}

type ControlState = { checked?: boolean | "mixed"; selected?: boolean; expanded?: boolean; busy?: boolean };

/** accessibilityState as attributes: the web version writes only these into the page, phones read both alike. */
export function stateAttributes(state: ControlState | undefined, role?: string) {
  return {
    "aria-checked": state?.checked, "aria-expanded": state?.expanded, "aria-busy": state?.busy,
    // A page has no selected buttons, only pressed ones.
    [role === "button" ? "aria-pressed" : "aria-selected"]: state?.selected,
  };
}

export function resistedDrag(distance: number, limit = 96) {
  const extra = Math.max(0, distance - limit);
  return Math.min(limit, Math.max(0, distance)) + extra / (1 + extra / limit);
}
