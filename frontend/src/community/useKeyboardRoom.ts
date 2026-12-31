import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Keyboard, Platform, type View } from "react-native";

/** For a page with a text field: whether the keyboard is up, and how far down the screen the page starts, which decides how much it has to give way. */
export function useKeyboardRoom() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [offset, setOffset] = useState(Platform.OS === "ios" ? 96 : 0);
  const [up, setUp] = useState(false);
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () => setUp(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setUp(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);
  function onLayout() {
    if (Platform.OS === "web") return;
    ref.current?.measureInWindow((_x, y) => {
      if (y > 0) setOffset(Math.round(y));
    });
  }
  return { ref, offset, up, onLayout };
}
