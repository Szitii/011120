import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, TextInput } from "react-native";
import { takeTurn } from "./interruption";

const PRESENT_WITHIN_MS = 3_000;
/** Every try gives a haptic tick, whether the sheet is seen or not. */
const TRY_AGAIN_AFTER_MS = 15_000;

function inputFocused(): boolean {
  return Platform.OS === "web"
    ? !!document.activeElement?.matches("input, textarea, [contenteditable=true]")
    : TextInput.State.currentlyFocusedInput() != null;
}

/** A sheet that opens by itself. `open` does nothing while someone is busy: whoever wants it open calls it again later. */
export function useUnaskedSheet() {
  const [visible, setVisible] = useState(false);
  const turn = useRef<() => void>(undefined);
  const presented = useRef(false);
  const notBefore = useRef(0);

  const close = useCallback(() => {
    turn.current?.();
    turn.current = undefined;
    setVisible(false);
  }, []);
  const open = useCallback(() => {
    if (turn.current || Date.now() < notBefore.current) return false;
    turn.current = takeTurn(inputFocused());
    if (!turn.current) return false;
    presented.current = false;
    setVisible(true);
    return true;
  }, []);
  const onShow = useCallback(() => { presented.current = true; }, []);

  useEffect(() => close, [close]);
  useEffect(() => {
    // iOS drops a sheet, without a word, while a page of its own (photos, files, sharing) is on top.
    // Left open, it would dim the page behind it and never be seen.
    if (!visible || Platform.OS !== "ios") return;
    const timer = setTimeout(() => {
      if (presented.current) return;
      notBefore.current = Date.now() + TRY_AGAIN_AFTER_MS;
      close();
    }, PRESENT_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [visible, close]);

  return { visible, open, close, onShow };
}
