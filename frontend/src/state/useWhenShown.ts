import { useRef } from "react";

/** A page kept behind another one hears of a change when it is in front again: until then it asks the server for nothing. */
export function useWhenShown<T>(value: T, shown: boolean): T {
  const held = useRef(value);
  if (shown) held.current = value;
  return held.current;
}
