import { useRef, type RefObject } from "react";
import { Platform } from "react-native";

/** What is chosen in a sheet runs when the sheet is gone: iOS does not open one over another. `ran` belongs in its onDismiss. */
export function useAfterSheet(active: RefObject<boolean>) {
  const chosen = useRef<() => void>(undefined);
  function ran() {
    const run = chosen.current;
    chosen.current = undefined;
    if (active.current) run?.();
  }
  function choose(close: () => void, run: () => void) {
    chosen.current = run;
    close();
    if (Platform.OS !== "ios") requestAnimationFrame(ran);
  }
  return { choose, ran };
}
