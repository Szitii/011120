import { useEffect, useState } from "react";
import { createFreshness } from "./freshness";

/**
 * Tells the server the time zone this phone is set to: the Companions live by it. Once after signing in, and again when it has
 * changed by the time the app is back in front (`ready`). Nothing waits for it. One that did not arrive is sent the next time.
 */
export function useTimeZoneReport(save: ((timeZone: string) => Promise<void>) | undefined, ready: boolean) {
  const [told] = useState(() => createFreshness(Infinity));
  useEffect(() => {
    const zone = ready && save ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
    if (!save || !zone || told.holds(save, zone)) return;
    void save(zone).then(() => told.mark(save, zone)).catch(() => undefined);
  }, [save, ready, told]);
}
