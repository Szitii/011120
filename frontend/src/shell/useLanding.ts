import { useLayoutEffect, useState } from "react";
import { selectTab } from "../state/navigation";
import type { useIdentity } from "./useIdentity";
import type { useNavigation } from "./useNavigation";
import type { useRoster } from "./useRoster";

/** The app opens on the home. True as soon as the first page can be drawn. */
export function useLanding({ nav, setNav, initialNav }: Pick<ReturnType<typeof useNavigation>, "nav" | "setNav" | "initialNav">,
  { value, ownerId }: Pick<ReturnType<typeof useIdentity>, "value" | "ownerId">, { state: { kind } }: Pick<ReturnType<typeof useRoster>, "state">, tapped: unknown): boolean {
  const [landed, setLanded] = useState(false);
  useLayoutEffect(() => {
    if (landed || !value) return;
    if (nav === initialNav && !tapped && ownerId) {
      if (kind === "loading" || kind === "idle") {
        // A slow roster must not trap the user behind startup or steal focus later.
        const fallback = setTimeout(() => setLanded(true), 1200);
        return () => clearTimeout(fallback);
      }
      // Without a Companion too: the home is the page that says how to bring one.
      if (kind !== "error") setNav(current => current === initialNav ? selectTab(current, "home") : current);
    }
    setLanded(true);
  }, [landed, value, nav, initialNav, tapped, ownerId, kind]);
  return landed;
}
