import { useEffect, useRef } from "react";
import { Animated, Easing, Image, Platform, StyleSheet, View } from "react-native";
import type { RoomBookFrame } from "../components/PearlInteractiveRoom";
import { REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";

const TOTAL_DURATION_MS = 520;

/**
 * 小家茶几日记本“前半段轻浮起”转场：
 * - 零白底、零 tintColor 染色，直接复用房间内透明 PNG 日记本素材；
 * - 使用 requestAnimationFrame 启动动画（不依赖 Web 端易失效的 Modal.onShow）；
 * - 0 -> 0.56 (~290ms) 原位轻盈上浮并放大至 1.15x，0.56 -> 0.86 (~156ms) 顶点定格，
 *   0.86 -> 1.0 (~74ms) 柔和淡出进入日记选择页；Reduce Motion 下保持 150ms 淡出。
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
  const progress = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  useEffect(() => {
    const useNative = Platform.OS !== "web";
    let anim: Animated.CompositeAnimation | undefined;
    const raf = requestAnimationFrame(() => {
      if (reducedMotion) {
        anim = Animated.timing(fade, {
          toValue: 0,
          duration: REDUCED_MOTION_FADE_MS,
          useNativeDriver: useNative,
        });
        anim.start(({ finished }) => {
          if (finished) finishRef.current();
        });
        return;
      }
      anim = Animated.timing(progress, {
        toValue: 1,
        duration: TOTAL_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      });
      anim.start(({ finished }) => {
        if (finished) finishRef.current();
      });
    });

    return () => {
      cancelAnimationFrame(raf);
      anim?.stop();
    };
  }, [fade, progress, reducedMotion]);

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

  const liftY = progress.interpolate({ inputRange: [0, 0.56, 0.86, 1], outputRange: [0, -24, -24, -26] });
  const scale = progress.interpolate({ inputRange: [0, 0.56, 0.86, 1], outputRange: [1, 1.15, 1.15, 1.16] });
  const opacity = progress.interpolate({ inputRange: [0, 0.86, 1], outputRange: [1, 1, 0] });

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.overlay]}>
      <Animated.View
        style={{
          position: "absolute",
          left: x,
          top: y,
          width: w,
          height: h,
          opacity,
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
    zIndex: 60,
    backgroundColor: "transparent",
  },
});
