import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Platform, StyleSheet, View } from "react-native";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { PageInFront } from "./KeptPage";

interface ModalDepthContextValue {
  active: boolean;
  register: () => () => void;
}

const ModalDepthContext = createContext<ModalDepthContextValue>({
  active: false,
  register: () => () => undefined,
});

export function ModalDepthProvider({ children }: { children: React.ReactNode }) {
  const [count, setCount] = useState(0);
  const register = useCallback(() => {
    setCount(c => c + 1);
    return () => setCount(c => Math.max(0, c - 1));
  }, []);
  const value = useMemo(() => ({ active: count > 0, register }), [count, register]);
  return <ModalDepthContext.Provider value={value}>{children}</ModalDepthContext.Provider>;
}

export function useModalDepthRegistration(open: boolean) {
  const { register } = useContext(ModalDepthContext);
  const visible = useContext(PageInFront) && open;
  const unregisterRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (visible && !unregisterRef.current) {
      unregisterRef.current = register();
    } else if (!visible && unregisterRef.current) {
      unregisterRef.current();
      unregisterRef.current = undefined;
    }
  }, [register, visible]);

  useEffect(() => () => {
    unregisterRef.current?.();
    unregisterRef.current = undefined;
  }, []);
}

export function SpatialDepthStage({ children }: { children: React.ReactNode }) {
  const { active } = useContext(ModalDepthContext);
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      Animated.timing(progress, {
        toValue: active ? 1 : 0,
        duration: REDUCED_MOTION_FADE_MS,
        useNativeDriver: native,
      }).start();
      return;
    }
    Animated.spring(progress, {
      toValue: active ? 1 : 0,
      ...MOTION_SPRING.smooth,
      useNativeDriver: native,
    }).start();
  }, [active, progress, reducedMotion]);

  useEffect(() => () => progress.stopAnimation(), [progress]);

  const scale = reducedMotion
    ? 1
    : progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.95] });
  const dimOpacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 0.08] });

  return (
    <View style={styles.root}>
      <Animated.View style={[styles.stage, { transform: [{ scale }] }]}>
        {children}
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.dim, { opacity: dimOpacity }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  stage: { flex: 1 },
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#000000",
  },
});
