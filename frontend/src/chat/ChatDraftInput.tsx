import { useEffect, useState, useSyncExternalStore, type ComponentRef, type RefObject } from "react";
import { Platform, TextInput, type StyleProp, type TextInputProps, type TextStyle } from "react-native";
import { INPUT_MAX_HEIGHT, INPUT_MIN_HEIGHT } from "./ChatSurface";
import type { DraftText } from "./draft-text";
import { useComposerNote } from "../state/useInterruption";

const webInputSizing = Platform.OS === "web" ? { fieldSizing: "content" } as TextStyle : undefined;

export function ChatDraftInput({ text, focused, inputRef, style, ...props }: Omit<TextInputProps, "value" | "style" | "onContentSizeChange"> & {
  text: DraftText;
  focused: boolean;
  inputRef: RefObject<ComponentRef<typeof TextInput> | null>;
  style: StyleProp<TextStyle>;
}) {
  const value = useSyncExternalStore(text.subscribe, text.get, text.get);
  useComposerNote(value, focused);
  const [contentHeight, setContentHeight] = useState(INPUT_MIN_HEIGHT);
  useEffect(() => {
    if (!value) setContentHeight(INPUT_MIN_HEIGHT);
  }, [value]);
  const height = value ? Math.max(INPUT_MIN_HEIGHT, Math.min(INPUT_MAX_HEIGHT, contentHeight)) : INPUT_MIN_HEIGHT;
  return <TextInput {...props} ref={inputRef} value={value}
    onContentSizeChange={({ nativeEvent }) => {
      if (value) setContentHeight(Math.ceil(nativeEvent.contentSize.height));
    }}
    style={[style, webInputSizing, Platform.OS !== "web" || !value ? { height } : undefined]} />;
}
