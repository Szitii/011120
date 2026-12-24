import { useEffect, useRef } from "react";
import { Animated, Easing, Image, Platform, StyleSheet, View } from "react-native";
export type RoomBookFrame = { x: number; y: number; width: number; height: number };
import { REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";

const LIFT_DURATION_MS = 280;
const PEAK_HOLD_MS = 180;
const FADE_DURATION_MS = 140;

/**
 * 小家茶几日记本“前半段轻浮起”转场：
 * - 零白底、零 tintColor 染色，直接复用房间内透明 PNG 日记本素材；
 * - 使用三段显式 Animated.sequence（280ms 缓出上浮放大至 1.15x -> 180ms 顶点停顿 -> 140ms 柔和淡出），
 *   避免整体 cubic easing 压缩上浮时间；Reduce Motion 下保持 150ms 淡出。
 */
export function RoomDiaryTransition({
  frame,
  reducedMotion,
  onFinish,
}: {
  frame: RoomBookFrame;
  reducedMotion: boolean;
  onCancel?: () => void;
  onFinish: () => void;
}) {
  const lift = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  useEffect(() => {
    const useNative = Platform.OS !== "web";
    let anim: Animated.CompositeAnimation | undefined;
    if (reducedMotion) {
      anim = Animated.timing(fade, {
        toValue: 0,
        duration: REDUCED_MOTION_FADE_MS,
        useNativeDriver: useNative,
      });
    } else {
      anim = Animated.sequence([
        Animated.timing(lift, {
          toValue: 1,
          duration: LIFT_DURATION_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.delay(PEAK_HOLD_MS),
        Animated.parallel([
          Animated.timing(lift, {
            toValue: 1.08,
            duration: FADE_DURATION_MS,
            easing: Easing.out(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(fade, {
            toValue: 0,
            duration: FADE_DURATION_MS,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: useNative,
          }),
        ]),
      ]);
    }
    anim.start(({ finished }) => {
      if (finished) finishRef.current();
    });

    return () => {
      anim?.stop();
    };
  }, [fade, lift, reducedMotion]);

  const { x, y, width: w, height: h } = frame;

  if (reducedMotion) {
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.overlay]}>
        <Animated.View style={{ position: "absolute", left: x, top: y, width: w, height: h, opacity: fade, backgroundColor: "transparent" }}>
          <Image source={require("../../assets/room_v2/slot_diary.png")} style={{ width: w, height: h }} resizeMode="contain" />
        </Animated.View>
      </View>
    );
  }

  const liftY = lift.interpolate({ inputRange: [0, 1, 1.08], outputRange: [0, -28, -32] });
  const scale = lift.interpolate({ inputRange: [0, 1, 1.08], outputRange: [1, 1.15, 1.16] });

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.overlay]}>
      <Animated.View
        style={{
          position: "absolute",
          left: x,
          top: y,
          width: w,
          height: h,
          opacity: fade,
          backgroundColor: "transparent",
          transform: [{ translateY: liftY }, { scale }],
        }}
      >
        <Image
          source={require("../../assets/room_v2/slot_diary.png")}
          style={{ width: w, height: h }}
          resizeMode="contain"
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: 100,
    elevation: 16,
    backgroundColor: "transparent",
  },
});
