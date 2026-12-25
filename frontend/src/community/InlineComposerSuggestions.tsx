import { useCallback, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { Platform, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { BUILTIN_SKINS } from "../theme/skinTokens";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { inlineToken, replaceComposerRange, type ComposerSelection } from "./inline-token";

export function useInlineComposer(ref: RefObject<ComponentRef<typeof TextInput> | null>, text: string, onChange: (value: string) => void) {
  const current = useRef<ComposerSelection>({ start: text.length, end: text.length });
  const [selection, setSelection] = useState(current.current);
  const [forced, setForced] = useState<ComposerSelection>();
  const [completedPrefix, setCompletedPrefix] = useState<string>();
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    if (!forced) return;
    const frame = requestAnimationFrame(() => setForced(undefined));
    return () => cancelAnimationFrame(frame);
  }, [forced]);
  const candidate = focused && selection.start === selection.end ? inlineToken(text, selection.end) : undefined;
  // A selected Latin topic followed by more words is already committed.
  const token = candidate && completedPrefix && text.startsWith(completedPrefix)
    && candidate.start < completedPrefix.length && selection.end >= completedPrefix.length ? undefined : candidate;

  const onSelectionChange = useCallback<NonNullable<TextInputProps["onSelectionChange"]>>(({ nativeEvent }) => {
    const next = nativeEvent.selection;
    current.current = next;
    setSelection(next);
    setForced(value => value?.start === next.start && value.end === next.end ? undefined : value);
  }, []);

  function onChangeText(value: string) {
    if (completedPrefix && !value.startsWith(completedPrefix)) setCompletedPrefix(undefined);
    const next = Math.max(0, Math.min(value.length, current.current.end + value.length - text.length));
    current.current = { start: next, end: next };
    setSelection(current.current);
    setForced(undefined);
    onChange(value);
  }

  function insert(value: string, substitute = false) {
    const range = substitute && token ? token : current.current;
    const { text: next, selection } = replaceComposerRange(text, {
      start: Math.min(text.length, range.start), end: Math.min(text.length, range.end),
    }, value, substitute);
    current.current = selection;
    setSelection(selection);
    setCompletedPrefix(substitute ? next.slice(0, selection.end) : undefined);
    setForced(selection);
    ref.current?.focus();
    return next;
  }

  return { token, selection: forced, setFocused, onSelectionChange, onChangeText, insert };
}

// A browser takes the focus off the text field when the mouse goes down, and the suggestions go with it before the click arrives.
const KEEP_FOCUS = Platform.OS === "web" ? { onMouseDown: (event: { preventDefault(): void }) => event.preventDefault() } : undefined;

export type InlineSuggestion = { key: string; label: string; onPress: () => void };

export function InlineComposerSuggestions({ label, items, status }: {
  label: string; items: InlineSuggestion[]; status?: ReactNode;
}) {
  const { ui, skin } = useSkin();
  const tint = skin.isDark ? ui.accentInk : BUILTIN_SKINS.pearl.colors.accentSoftFg;
  return (
    <View {...KEEP_FOCUS} style={[styles.surface, { borderColor: ui.line }]}>
      <ScrollView horizontal accessibilityLabel={label} keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {items.map(item => (
          <Pressable key={item.key} onPress={item.onPress} accessibilityRole="button"
            style={({ pressed }) => [styles.chip, { opacity: pressed ? 0.6 : 1 }]}>
            <Text numberOfLines={1} style={{ color: tint, fontWeight: "600" }}>{item.label}</Text>
          </Pressable>
        ))}
        {status && <Text numberOfLines={1} style={{ color: ui.muted }}>{status}</Text>}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  surface: { borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 40 },
  row: { alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 4 },
  chip: { maxWidth: 220, paddingHorizontal: 10, paddingVertical: 7, borderRadius: RADIUS.pill },
});
