import { useLayoutEffect, useRef } from "react";
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import type { CommunityCell } from "./feed-layout";

/**
 * A page left for another one stays drawn behind it, but the list loses its place there. `restore` puts it back when the
 * page is in front again (`list`: which one that is). Until then what the list says about its place does not count.
 */
export function useKeptScroll(visible: boolean, restore: () => void, list?: string) {
  const wasHidden = useRef(false);
  useLayoutEffect(() => {
    if (!visible) {
      wasHidden.current = true;
      return;
    }
    if (!wasHidden.current) return;
    const frame = requestAnimationFrame(() => {
      restore();
      wasHidden.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, list]);
  return wasHidden;
}

/** The same for a page with one list, which tells `onScroll` where it is. */
export function useKeptList(visible: boolean) {
  const ref = useRef<FlatList<CommunityCell>>(null);
  const offset = useRef(0);
  const wasHidden = useKeptScroll(visible, () => ref.current?.scrollToOffset({ offset: offset.current, animated: false }));
  return {
    ref, wasHidden,
    onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
      if (visible && !wasHidden.current) offset.current = nativeEvent.contentOffset.y;
    },
  };
}
