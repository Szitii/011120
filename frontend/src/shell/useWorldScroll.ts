import { useCallback, useRef, type ComponentRef } from "react";
import type { ScrollView } from "react-native";
import { scrollKey } from "../state/navigation";
import { useReducedMotion } from "../theme/motionTokens";

/** Where each identity left the community's first page. Written while scrolling, so it draws nothing. */
export function useWorldScroll(identityId: string) {
  const reducedMotion = useReducedMotion();
  const offsets = useRef<Record<string, number>>({});
  /** The list of the preview's `WorldScreen`; the community keeps its own place. */
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const place = () => offsets.current[scrollKey(identityId, "world")] ?? 0;
  const restore = useCallback(() => {
    requestAnimationFrame(() => list.current?.scrollTo({ y: place(), animated: !reducedMotion }));
  }, [identityId, reducedMotion]);
  return {
    list, place, restore,
    onScroll(y: number) { offsets.current[scrollKey(identityId, "world")] = y; },
  };
}
