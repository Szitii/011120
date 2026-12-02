import { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

const BAR_COUNT = 13;
const BAR_WIDTH = 3.2;
const BAR_GAP = 4.5;
const MAX_BAR_HEIGHT = 20;

// 钟形包络（中间高、两端渐收）
const BELL_ENVELOPE = Array.from({ length: BAR_COUNT }, (_, i) => {
  const t = (i / (BAR_COUNT - 1)) * Math.PI;
  return 0.42 + 0.58 * Math.sin(t);
});

/**
 * 13 根圆润液态水滴声纹微柱（3.2px 宽、全圆头、4.5px 间距）：
 * - 取消进度条硬切，播放时全柱按双频交错柔波 + 钟形包络连续上下起伏；
 * - 同步一道柔和亮白镜面波峰自左向右循环扫过，波峰经过处顺势抬升提亮；
 * - 停播时平滑回落至静止高度；Reduce Motion 下自动降级为柔和静态高亮。
 */
export function VoiceWaveLine({
  active,
  isMine = false,
}: {
  active: boolean;
  progress?: number;
  isMine?: boolean;
  color?: string;
  onSeek?: (fraction: number) => void;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  const energy = useRef(new Animated.Value(active ? 1 : 0)).current;
  const shouldAnimate = active && !reducedMotion;

  useEffect(() => {
    const native = Platform.OS !== "web";
    Animated.timing(energy, {
      toValue: active ? 1 : 0,
      duration: reducedMotion ? 120 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [active, energy, reducedMotion]);

  useEffect(() => {
    if (!shouldAnimate) {
      phase.setValue(0);
      return;
    }
    const native = Platform.OS !== "web";
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: 1500,
        easing: Easing.linear,
        useNativeDriver: native,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [phase, shouldAnimate]);

  const barColors = useMemo(() => {
    if (skin.isDark) {
      return isMine
        ? (["rgba(255,255,255,0.92)", "rgba(214,228,246,0.72)", "rgba(180,200,226,0.34)"] as const)
        : (["rgba(248,250,252,0.88)", "rgba(203,213,225,0.62)", "rgba(148,163,184,0.28)"] as const);
    }
    return isMine
      ? (["rgba(255,255,255,0.96)", "rgba(240,245,252,0.78)", "rgba(220,230,242,0.36)"] as const)
      : (["rgba(255,255,255,0.92)", ui.accentWash, "rgba(160,174,192,0.34)"] as const);
  }, [isMine, skin.isDark, ui.accentWash]);

  const idleColors = useMemo(() => {
    if (skin.isDark || isMine) {
      return ["rgba(255,255,255,0.72)", "rgba(226,232,240,0.46)", "rgba(203,213,225,0.24)"] as const;
    }
    return ["rgba(255,255,255,0.78)", "rgba(148,163,184,0.42)", "rgba(148,163,184,0.20)"] as const;
  }, [isMine, skin.isDark]);

  // 为每根微柱生成双频交错柔波采样表（0..1 周期闭环）
  const samples = useMemo(() => {
    const steps = 9; // 0, 0.125, ..., 1.0
    const inputs = Array.from({ length: steps }, (_, s) => s / (steps - 1));
    return BELL_ENVELOPE.map((env, index) => {
      const barShift = index / BAR_COUNT;
      const scaleOutputs = inputs.map((p) => {
        const w1 = Math.sin((p - barShift) * Math.PI * 2);
        const w2 = 0.42 * Math.sin((p * 2 + barShift * 1.3) * Math.PI * 2);
        const crest = Math.exp(-Math.pow(((p - barShift + 1.5) % 1) - 0.5, 2) / 0.04);
        const dynamic = 0.62 + 0.34 * (w1 * 0.65 + w2 * 0.35) + 0.24 * crest;
        return Math.max(0.38, Math.min(1.24, dynamic * (0.72 + 0.28 * env)));
      });
      const crestOpacity = inputs.map((p) => {
        const dist = Math.abs(((p - barShift + 1.5) % 1) - 0.5);
        const crest = Math.exp(-(dist * dist) / 0.035);
        return 0.54 + 0.46 * crest;
      });
      return { inputs, scaleOutputs, crestOpacity };
    });
  }, []);

  return (
    <View style={styles.row}>
      {BELL_ENVELOPE.map((env, index) => {
        const baseHeight = Math.round(MAX_BAR_HEIGHT * env);
        const sample = samples[index]!;
        const waveScale = shouldAnimate
          ? phase.interpolate({ inputRange: sample.inputs, outputRange: sample.scaleOutputs })
          : 1;
        const crestAlpha = shouldAnimate
          ? phase.interpolate({ inputRange: sample.inputs, outputRange: sample.crestOpacity })
          : active
            ? 0.92
            : 0.66;

        return (
          <Animated.View
            key={index}
            style={[
              styles.barWrap,
              {
                height: baseHeight,
                opacity: crestAlpha,
                transform: [{ scaleY: waveScale }],
              },
            ]}
          >
            <LinearGradient
              colors={active ? barColors : idleColors}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <View pointerEvents="none" style={styles.topSpec} />
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: BAR_GAP,
    height: 24,
    paddingHorizontal: 2,
  },
  barWrap: {
    width: BAR_WIDTH,
    borderRadius: 999,
    overflow: "hidden",
  },
  topSpec: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
  },
});
