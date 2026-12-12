import { forwardRef, type ComponentRef, useCallback, useState } from "react";
import { Pressable as NativePressable, type PressableProps } from "react-native";

const minimum = 44;

// Preserve visual dimensions and any larger caller-provided insets.
export const Pressable = forwardRef<ComponentRef<typeof NativePressable>, PressableProps>(function TouchTarget(
  { hitSlop, onLayout, ...props }, ref,
) {
  const [extra, setExtra] = useState<{ x: number; y: number }>();
  const measure = useCallback<NonNullable<PressableProps["onLayout"]>>(event => {
    onLayout?.(event);
    const { width, height } = event.nativeEvent.layout;
    const x = Math.max(0, (minimum - width) / 2);
    const y = Math.max(0, (minimum - height) / 2);
    setExtra(prev => x || y ? prev?.x === x && prev.y === y ? prev : { x, y } : undefined);
  }, [onLayout]);
  const inset = (side: "top" | "bottom" | "left" | "right", needed: number) =>
    Math.max(needed, typeof hitSlop === "number" ? hitSlop : hitSlop?.[side] ?? 0);
  return <NativePressable {...props} ref={ref} onLayout={measure} hitSlop={extra ? {
    top: inset("top", extra.y), bottom: inset("bottom", extra.y),
    left: inset("left", extra.x), right: inset("right", extra.x),
  } : hitSlop} />;
});
