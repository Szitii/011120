import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from "react";
import { AppState, Keyboard, Platform, type KeyboardEvent, type TextInput, type View } from "react-native";
import { keyboardOverlap, shouldAnchorAfterKeyboard } from "./chat-viewport";

export function useChatKeyboard(
  root: RefObject<ComponentRef<typeof View> | null>,
  input: RefObject<ComponentRef<typeof TextInput> | null>,
  offset: RefObject<number>,
  jump: RefObject<unknown>,
  anchor: () => void,
  reduceMotion: boolean,
) {
  const [layout, setLayout] = useState({ top: 0, overlap: 0, visible: false });
  const measureVersion = useRef(0);
  const frame = useRef<number | undefined>(undefined);
  const active = useRef(AppState.currentState === null || AppState.currentState === "active");
  const behind = useRef(false);
  const anchorFrame = useRef<number | undefined>(undefined);

  const measure = useCallback(() => {
    const version = ++measureVersion.current;
    root.current?.measureInWindow((_x, y, _width, height) => {
      if (version !== measureVersion.current || height <= 0) return;
      const top = Math.max(0, Math.round(y));
      const visible = active.current && frame.current !== undefined;
      const overlap = visible ? keyboardOverlap(y + height, frame.current) : 0;
      setLayout(previous => previous.top === top && previous.overlap === overlap && previous.visible === visible
        ? previous : { top, overlap, visible });
    });
  }, [root]);

  /** Behind another page, the keyboard belongs to that page. */
  const setVisible = useCallback((visible: boolean) => {
    behind.current = !visible;
    frame.current = undefined;
    measure();
  }, [measure]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    function anchorIfNearBottom() {
      if (anchorFrame.current !== undefined) cancelAnimationFrame(anchorFrame.current);
      anchorFrame.current = requestAnimationFrame(() => {
        anchorFrame.current = undefined;
        if (active.current && shouldAnchorAfterKeyboard(offset.current, !!jump.current)) anchor();
      });
    }

    function update(event?: KeyboardEvent) {
      if (!active.current || behind.current) return;
      const before = frame.current;
      frame.current = event?.endCoordinates.height && Number.isFinite(event.endCoordinates.screenY)
        ? event.endCoordinates.screenY : undefined;
      if (event && !reduceMotion && Platform.OS === "ios") Keyboard.scheduleLayoutAnimation(event);
      measure();
      if (before === undefined && frame.current !== undefined) anchorIfNearBottom();
    }

    const ios = Platform.OS === "ios";
    const changed = Keyboard.addListener(ios ? "keyboardWillChangeFrame" : "keyboardDidShow", update);
    const hidden = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => update());
    const appState = AppState.addEventListener("change", state => {
      active.current = state === "active";
      if (!active.current) {
        frame.current = undefined;
        measureVersion.current++;
        setLayout(previous => previous.overlap || previous.visible ? { ...previous, overlap: 0, visible: false } : previous);
        if (state === "background") input.current?.blur();
        return;
      }
      frame.current = input.current?.isFocused() ? Keyboard.metrics()?.screenY : undefined;
      measure();
      anchorIfNearBottom();
    });

    frame.current = input.current?.isFocused() ? Keyboard.metrics()?.screenY : undefined;
    measure();
    return () => {
      changed.remove();
      hidden.remove();
      appState.remove();
      measureVersion.current++;
      if (anchorFrame.current !== undefined) cancelAnimationFrame(anchorFrame.current);
    };
  }, [anchor, input, jump, measure, offset, reduceMotion]);

  return { ...layout, measure, setVisible };
}
