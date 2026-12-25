import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";

type Input = ReturnType<typeof TextInput.State.currentlyFocusedInput>;
const FormFocus = createContext<(() => void) | undefined>(undefined);
export const useKeyboardSafeFormFocus = () => useContext(FormFocus);
const FormShow = createContext<((part: ComponentRef<typeof View>) => void) | undefined>(undefined);

/** What opens in the form when something is picked: the page moves until it is in sight, or nobody would know that it is there. */
export function OpensInSight({ children }: { children: ReactNode }) {
  const show = useContext(FormShow);
  const part = useRef<ComponentRef<typeof View>>(null);
  const shown = useRef(false);
  return <View ref={part} collapsable={false} onLayout={() => {
    if (shown.current || !part.current) return;
    shown.current = true;
    show?.(part.current);
  }}>{children}</View>;
}

/** Above the keyboard, whatever is above this view: on Android too, the window does not get smaller for the keyboard. */
export function KeyboardSafeFormView({ children, header, fixedContent = false, contentContainerStyle }: {
  children: ReactNode;
  header?: ReactNode;
  fixedContent?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const frame = useRef<ComponentRef<typeof View>>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const focused = useRef<Input>(undefined);
  const [top, setTop] = useState(0);
  const reducedMotion = useReducedMotion();

  const scrollOffset = useRef(0);
  const reveal = useCallback(() => {
    const input = focused.current;
    const list = scroll.current;
    const viewport = list?.getNativeScrollRef();
    if (!input || !viewport || !Keyboard.isVisible()) return;
    viewport.measureInWindow((_x, top, _width, height) => {
      if (height <= 0) return;
      input.measureInWindow((_inputX, y, _inputWidth, inputHeight) => {
        if (input !== TextInput.State.currentlyFocusedInput() || inputHeight <= 0) return;
        const bottom = Math.min(top + height, Keyboard.metrics()?.screenY ?? top + height);
        const available = bottom - top - SPACING.concentricPadding;
        if (available <= 0) return;
        const shift = inputHeight >= available || y < top
          ? y - top
          : Math.max(0, y + inputHeight - bottom + SPACING.concentricPadding);
        if (Math.abs(shift) > 1) list?.scrollTo({ y: Math.max(0, scrollOffset.current + shift), animated: true });
      });
    });
  }, []);

  const show = useCallback((part: ComponentRef<typeof View>) => {
    const list = scroll.current;
    list?.getNativeScrollRef()?.measureInWindow((_x, top, _width, height) => part.measureInWindow((_partX, y, _partWidth, partHeight) => {
      const below = y + partHeight + SPACING.concentricPadding - top - height;
      if (below > 1) list.scrollTo({ y: scrollOffset.current + Math.min(below, y - top), animated: !reducedMotion });
    }));
  }, [reducedMotion]);

  const focus = useCallback(() => {
    // The browser scrolls by itself, and its TextInput.State does not know the focused input.
    if (Platform.OS === "web") return;
    // The focus event can precede TextInput.State's update on some platforms.
    requestAnimationFrame(() => {
      if (!scroll.current) return;
      focused.current = TextInput.State.currentlyFocusedInput();
      reveal();
    });
  }, [reveal]);

  useEffect(() => {
    if (fixedContent || Platform.OS === "web") return;
    const listener = Keyboard.addListener("keyboardDidShow", reveal);
    return () => listener.remove();
  }, [fixedContent, reveal]);

  const measure = () => {
    if (Platform.OS !== "web") frame.current?.measureInWindow((_x, y) => setTop(Math.max(0, y)));
  };

  return <View ref={frame} collapsable={false} onLayout={measure} style={styles.fill}>
    <KeyboardAvoidingView style={styles.fill} keyboardVerticalOffset={top} behavior={Platform.OS === "web" ? undefined : "padding"}>
      {header}
      {fixedContent ? children : <ScrollView ref={scroll} style={styles.fill}
        contentContainerStyle={[styles.content, contentContainerStyle]}
        onScroll={event => { scrollOffset.current = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}>
        <FormShow.Provider value={show}><FormFocus.Provider value={focus}>{children}</FormFocus.Provider></FormShow.Provider>
      </ScrollView>}
    </KeyboardAvoidingView>
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  content: { flexGrow: 1 },
});
