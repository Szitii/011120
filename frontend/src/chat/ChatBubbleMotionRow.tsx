import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Animated, PanResponder, Platform, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SpecularSweep } from "../components/SpecularSweep";
import { motionTokens, MOTION_SPRING, resistedDrag, useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";

const SWIPE_THRESHOLD = 34;
const MAX_SWIPE_DISTANCE = 52;

/**
 * 聊天气泡动效容器：
 * - 发送消息轻弹簧上浮入场 + 镜面扫光（floatIn，Reduce Motion 下跳过）；
 * - 跟手轻滑快捷引用（带阻尼回弹与 hapticImpactLight）；
 * - 长按微缩反馈（pulseKey）与双击轻贴心弹跳（heartKey）。
 */
export function ChatBubbleMotionRow({
  children,
  isMine,
  floatIn = false,
  pulseKey = 0,
  heartKey = 0,
  onSwipeQuote,
}: {
  children: ReactNode;
  isMine: boolean;
  floatIn?: boolean;
  pulseKey?: number;
  heartKey?: number;
  onSwipeQuote?: () => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const native = Platform.OS !== "web";

  const enterY = useRef(new Animated.Value(floatIn && !reducedMotion ? 10 : 0)).current;
  const enterScale = useRef(new Animated.Value(floatIn && !reducedMotion ? 0.96 : 1)).current;
  const enterOpacity = useRef(new Animated.Value(floatIn && !reducedMotion ? 0 : 1)).current;
  const swipeX = useRef(new Animated.Value(0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const crossed = useRef(false);
  const swipeCb = useRef(onSwipeQuote);
  swipeCb.current = onSwipeQuote;
  const lastPulse = useRef(pulseKey);
  const lastHeart = useRef(heartKey);

  useEffect(() => {
    if (!floatIn || reducedMotion) {
      enterY.setValue(0);
      enterScale.setValue(1);
      enterOpacity.setValue(1);
      return;
    }
    Animated.parallel([
      Animated.spring(enterY, {
        toValue: 0,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: native,
      }),
      Animated.spring(enterScale, {
        toValue: 1,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: native,
      }),
      Animated.timing(enterOpacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: native,
      }),
    ]).start();
  }, [enterOpacity, enterScale, enterY, floatIn, native, reducedMotion]);

  useEffect(() => {
    if (pulseKey === lastPulse.current) return;
    lastPulse.current = pulseKey;
    if (reducedMotion) return;
    pressScale.stopAnimation();
    Animated.sequence([
      Animated.timing(pressScale, { toValue: 0.97, duration: 90, useNativeDriver: native }),
      Animated.spring(pressScale, {
        toValue: 1,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: native,
      }),
    ]).start();
  }, [native, pressScale, pulseKey, reducedMotion]);

  useEffect(() => {
    if (heartKey === lastHeart.current) return;
    lastHeart.current = heartKey;
    hapticImpactLight();
    const timer = setTimeout(() => hapticImpactLight(), 70);
    if (!reducedMotion) {
      pressScale.stopAnimation();
      Animated.sequence([
        Animated.spring(pressScale, { toValue: 1.045, ...MOTION_SPRING.snappy, useNativeDriver: native }),
        Animated.spring(pressScale, { toValue: 1, ...MOTION_SPRING.snappy, useNativeDriver: native }),
      ]).start();
    }
    return () => clearTimeout(timer);
  }, [heartKey, native, pressScale, reducedMotion]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) => {
          if (!swipeCb.current) return false;
          const directional = isMine ? gesture.dx < -8 : gesture.dx > 8;
          return directional && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4;
        },
        onPanResponderGrant: () => {
          swipeX.stopAnimation();
          crossed.current = false;
        },
        onPanResponderMove: (_evt, gesture) => {
          const raw = isMine ? -gesture.dx : gesture.dx;
          const clamped = resistedDrag(raw * 0.65, MAX_SWIPE_DISTANCE);
          swipeX.setValue(isMine ? -clamped : clamped);
          if (clamped >= SWIPE_THRESHOLD && !crossed.current) {
            crossed.current = true;
            hapticImpactLight();
          } else if (clamped < SWIPE_THRESHOLD) {
            crossed.current = false;
          }
        },
        onPanResponderRelease: () => {
          if (crossed.current) {
            swipeCb.current?.();
          }
          crossed.current = false;
          if (reducedMotion) return swipeX.setValue(0);
          Animated.spring(swipeX, { toValue: 0, ...MOTION_SPRING.snappy, useNativeDriver: native }).start();
        },
        onPanResponderTerminate: () => {
          crossed.current = false;
          if (reducedMotion) return swipeX.setValue(0);
          Animated.spring(swipeX, { toValue: 0, ...MOTION_SPRING.snappy, useNativeDriver: native }).start();
        },
      }),
    [isMine, native, reducedMotion, swipeX],
  );

  const hintOpacity = swipeX.interpolate({
    inputRange: isMine ? [-SWIPE_THRESHOLD, -10, 0] : [0, 10, SWIPE_THRESHOLD],
    outputRange: isMine ? [0.95, 0.25, 0] : [0, 0.25, 0.95],
    extrapolate: "clamp",
  });

  return (
    <View style={styles.container} {...(onSwipeQuote ? panResponder.panHandlers : undefined)}>
      {onSwipeQuote && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.quoteHint,
            isMine ? styles.quoteHintRight : styles.quoteHintLeft,
            { opacity: hintOpacity },
          ]}
        >
          <Ionicons name="arrow-undo-outline" size={16} color={ui.accentInk} />
        </Animated.View>
      )}
      <Animated.View
        style={{
          opacity: enterOpacity,
          transform: [
            { translateX: swipeX },
            { translateY: enterY },
            { scale: Animated.multiply(enterScale, pressScale) },
          ],
        }}
      >
        {children}
        {floatIn && <SpecularSweep triggerKey="enter" borderRadius={20} />}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "relative",
  },
  quoteHint: {
    position: "absolute",
    top: "50%",
    marginTop: -12,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  quoteHintLeft: {
    left: 4,
  },
  quoteHintRight: {
    right: 4,
  },
});
