import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { RADIUS } from "../theme/layoutTokens";
import { MOTION_SPRING, resistedDrag, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { createStyles } from "./styles";

export type OpenSwipeRow = { id: string; close: () => void };

const SWIPE_WIDTH = 174;
const BACK_EDGE_WIDTH = 24;

export function ConversationSwipeRow({ id, children, glassTint, readLabel, readDisabled, onToggleUnread, onMore, onDelete,
  ownSwipe, releaseSwipe, closeOther, onSwipeLockChange }: {
  id: string;
  children: ReactNode;
  glassTint: "light" | "dark";
  readLabel: string;
  readDisabled: boolean;
  onToggleUnread: () => void;
  onMore: () => void;
  onDelete?: () => void;
  ownSwipe: (row: OpenSwipeRow) => void;
  releaseSwipe: (id: string) => void;
  closeOther: (id: string) => void;
  onSwipeLockChange?: (locked: boolean) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const styles = useThemedStyles(createStyles);
  const swipeWidth = onDelete ? SWIPE_WIDTH : 118;
  const translateX = useRef(new Animated.Value(0)).current;
  const settledOpen = useRef(false);
  const drag = useRef<{ start: number; crossed: boolean } | null>(null);
  const lockCb = useRef(onSwipeLockChange);
  lockCb.current = onSwipeLockChange;
  const [exposed, setExposed] = useState(false);
  const [showActions, setShowActions] = useState(false);

  const snap = useCallback((open: boolean) => {
    drag.current = null;
    lockCb.current?.(false);
    settledOpen.current = open;
    setExposed(open);
    if (!open) releaseSwipe(id);
    const toValue = open ? -swipeWidth : 0;
    if (reducedMotion) {
      translateX.setValue(toValue);
      setShowActions(open);
    }
    else Animated.spring(translateX, {
      toValue, ...MOTION_SPRING.snappy, useNativeDriver: Platform.OS !== "web", isInteraction: false,
    }).start(({ finished }) => {
      if (finished && !open && !drag.current && !settledOpen.current) setShowActions(false);
    });
  }, [id, reducedMotion, releaseSwipe, swipeWidth, translateX]);

  useEffect(() => () => {
    if (drag.current) lockCb.current?.(false);
    releaseSwipe(id);
    translateX.stopAnimation();
  }, [id, releaseSwipe, translateX]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, moveX }) =>
      Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy) * 1.1
      && (dx < 0 || (settledOpen.current && moveX - dx > BACK_EDGE_WIDTH)),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: () => {
      const gesture = { start: settledOpen.current ? -swipeWidth : 0, crossed: false };
      drag.current = gesture;
      lockCb.current?.(true);
      setShowActions(true);
      ownSwipe({ id, close: () => snap(false) });
      translateX.stopAnimation(value => {
        if (drag.current === gesture) gesture.start = value;
      });
    },
    onPanResponderMove: (_, { dx }) => {
      const gesture = drag.current;
      if (!gesture) return;
      const value = -resistedDrag(-gesture.start - dx, swipeWidth);
      translateX.setValue(value);
      if (value <= -swipeWidth / 2 && !gesture.crossed) {
        gesture.crossed = true;
        if (!settledOpen.current) hapticImpactLight();
      }
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      const gesture = drag.current;
      lockCb.current?.(false);
      if (gesture) {
        const currentX = gesture.start + dx;
        const shouldOpen = settledOpen.current
          ? !(vx > 0.2 || dx > 24 || currentX > -swipeWidth * 0.65)
          : vx < -0.25 || currentX < -swipeWidth * 0.35;
        snap(shouldOpen);
      }
    },
    onPanResponderTerminate: () => {
      lockCb.current?.(false);
      if (drag.current) snap(settledOpen.current);
    },
  }), [id, ownSwipe, snap, swipeWidth, translateX]);

  const actionsOpacity = translateX.interpolate({ inputRange: [-swipeWidth, -16, 0], outputRange: [1, 0.35, 0], extrapolate: "clamp" });
  const actionsOffset = useMemo(() => Animated.add(translateX, swipeWidth), [swipeWidth, translateX]);
  const actions = [
    { label: readLabel, icon: "mail-outline" as const, onPress: onToggleUnread, disabled: readDisabled },
    { label: "更多", icon: "ellipsis-horizontal" as const, onPress: onMore },
    ...(onDelete ? [{ label: "删除", icon: "trash-outline" as const, onPress: onDelete, danger: true }] : []),
  ];
  return (
    <View style={styles.swipeContainer} onTouchStart={() => closeOther(id)}>
      {showActions && <Animated.View pointerEvents={exposed ? "auto" : "none"} accessibilityElementsHidden={!exposed}
        importantForAccessibility={exposed ? "auto" : "no-hide-descendants"}
        style={[styles.swipeActions, { opacity: actionsOpacity, transform: [{ translateX: actionsOffset }] }]}>
        {actions.map(action => (
          <PressableScale key={action.icon} haptic="selection" accessibilityRole="button" accessibilityLabel={action.label}
            disabled={"disabled" in action && action.disabled}
            onPress={() => { snap(false); action.onPress(); }} style={styles.swipeOrbWrap} contentStyle={styles.swipeOrbInner}>
            <LiquidGlassSurface glass blur={false} tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name={action.icon} size={16} color={"danger" in action ? ui.danger : ui.accentInk} />
            <Text style={[styles.swipeLabel, "danger" in action && styles.danger]} numberOfLines={1} adjustsFontSizeToFit>{action.label}</Text>
          </PressableScale>
        ))}
      </Animated.View>}
      <Animated.View style={{ transform: [{ translateX }] }} {...pan.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}
