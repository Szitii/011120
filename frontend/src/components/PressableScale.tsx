import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Animated, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { Pressable } from "./TouchTarget";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticSelection, hapticSoft } from "../utils/haptics";

export type PressableScaleVariant = "control" | "card" | "capsule";
export type PressableHaptic = "none" | "selection" | "impactLight" | "soft";

export interface PressableScaleProps extends Omit<PressableProps, "style"> {
  variant?: PressableScaleVariant;
  haptic?: PressableHaptic;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

function triggerHaptic(type: PressableHaptic): void {
  if (type === "selection") hapticSelection();
  else if (type === "impactLight") hapticImpactLight();
  else if (type === "soft") hapticSoft();
}

export function PressableScale({
  variant = "control",
  haptic = "none",
  disabled,
  style,
  contentStyle,
  onPressIn,
  onPressOut,
  onPress,
  children,
  ...rest
}: PressableScaleProps) {
  const reducedMotion = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const [gleam] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!disabled && !reducedMotion) return;
    scale.setValue(1);
    gleam.setValue(0);
  }, [disabled, reducedMotion, scale, gleam]);
  const pressedScale = variant === "card" ? 0.985 : variant === "capsule" ? 0.95 : 0.97;
  const resolvedRadius = useMemo(() => {
    const flat = StyleSheet.flatten([style, contentStyle]);
    return typeof flat?.borderRadius === "number" ? flat.borderRadius : undefined;
  }, [contentStyle, style]);

  const handlePressIn = useCallback<NonNullable<PressableProps["onPressIn"]>>((event) => {
    if (!disabled && !reducedMotion) {
      scale.stopAnimation();
      gleam.stopAnimation();
      scale.setValue(pressedScale);
      gleam.setValue(1);
    }
    onPressIn?.(event);
  }, [disabled, reducedMotion, scale, gleam, pressedScale, onPressIn]);

  const handlePressOut = useCallback<NonNullable<PressableProps["onPressOut"]>>((event) => {
    if (!disabled && !reducedMotion) {
      animateWithMotion(scale, 1, "snappy", false).start();
      animateWithMotion(gleam, 0, "snappy", false).start();
    }
    onPressOut?.(event);
  }, [disabled, reducedMotion, scale, gleam, onPressOut]);

  const handlePress = useCallback<NonNullable<PressableProps["onPress"]>>((event) => {
    if (disabled) return;
    triggerHaptic(haptic);
    onPress?.(event);
  }, [disabled, haptic, onPress]);

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      accessibilityState={{ ...rest.accessibilityState, disabled: disabled ?? rest.accessibilityState?.disabled }}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      style={[styles.base, style]}
    >
      <Animated.View
        style={[
          styles.base,
          contentStyle,
          resolvedRadius !== undefined && { borderRadius: resolvedRadius, overflow: "hidden" as const },
          !reducedMotion && { transform: [{ scale }] },
        ]}
      >
        {children}
        {!reducedMotion && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pressGleam,
              resolvedRadius !== undefined && { borderRadius: resolvedRadius },
              { opacity: gleam.interpolate({ inputRange: [0, 1], outputRange: [0, 0.14] }) },
            ]}
          />
        )}
      </Animated.View>
    </Pressable>
  );
}

const styles = {
  base: { backgroundColor: "transparent" as const },
  pressGleam: {
    position: "absolute" as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#FFFFFF",
  },
};
