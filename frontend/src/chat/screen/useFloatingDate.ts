import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Platform } from "react-native";
import { floatingDateDuringScroll } from "../chat-viewport";

const native = Platform.OS !== "web";

/** The day of the uppermost message, shown while a finger scrolls through the chat and for a moment after. */
export function useFloatingDate(appActive: boolean, reducedMotion: boolean) {
  const [label, setLabel] = useState<string>();
  const until = useRef(0);
  const motion = useRef<"idle" | "drag" | "momentum">("idle");
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** When the uppermost message on the screen was sent. */
  const topSentAt = useRef<string | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (appActive) return;
    clearTimeout(timer.current);
    until.current = 0;
    motion.current = "idle";
    opacity.setValue(0);
    setLabel(undefined);
  }, [appActive, opacity]);

  function scrolled(previous: number, offset: number) {
    if (!appActive || (native && motion.current === "idle")) return;
    const now = Date.now();
    const next = floatingDateDuringScroll(previous, offset, topSentAt.current, now);
    if (!next) return;
    if (now >= until.current) {
      opacity.stopAnimation();
      if (reducedMotion) opacity.setValue(1);
      else Animated.timing(opacity, { toValue: 1, duration: 130, useNativeDriver: native }).start();
    }
    until.current = next.expiresAt;
    setLabel(next.label);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const hide = () => { if (until.current === next.expiresAt) setLabel(undefined); };
      if (reducedMotion) { opacity.setValue(0); hide(); }
      else Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: native })
        .start(({ finished }) => { if (finished) hide(); });
    }, next.expiresAt - now);
  }

  return {
    label, opacity, topSentAt, scrolled,
    dragged: useCallback(() => { motion.current = "drag"; }, []),
    list: {
      onScrollEndDrag: useCallback(() => { if (motion.current === "drag") motion.current = "idle"; }, []),
      onMomentumScrollBegin: useCallback(() => { motion.current = "momentum"; }, []),
      onMomentumScrollEnd: useCallback(() => { motion.current = "idle"; }, []),
    },
  };
}
