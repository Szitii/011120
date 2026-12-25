/** The person's own name, picture and birthday hardly ever change by themselves. */
export const OWN_DETAILS_MS = 300_000;

/** What was last read or sent for certain, and when: coming back to the app shortly after does not repeat it. */
export function createFreshness(maxAgeMs: number, now: () => number = Date.now) {
  let last: { of: readonly unknown[]; at: number } | undefined;
  return {
    holds: (...of: readonly unknown[]) => last !== undefined && last.of.length === of.length
      && of.every((part, index) => Object.is(part, last!.of[index])) && now() >= last.at && now() - last.at < maxAgeMs,
    mark: (...of: readonly unknown[]) => { last = { of, at: now() }; },
  };
}
