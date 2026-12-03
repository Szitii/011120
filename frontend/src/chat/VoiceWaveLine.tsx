import { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

const BAR_COUNT = 14;
const BAR_WIDTH = 2.5;
const BAR_GAP = 4;
const MAX_BAR_HEIGHT = 20;
const MIN_BAR_HEIGHT = 5;

/**
 * 基于消息 ID 确定性生成非对称、高低错落的真实自然人声包络（含主峰、次峰与呼吸谷，消除对称蜈蚣感）。
 */
function buildAsymmetricEnvelope(seed?: string): number[] {
  let hash = 2166136261;
  const source = seed || "voice-wave-default";
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const primaryCenter = 0.24 + ((hash >>> 0) % 24) / 100; // 主峰偏左/偏中 (0.24..0.47)
  const secondaryCenter = 0.64 + ((hash >>> 8) % 20) / 100; // 次峰偏右 (0.64..0.83)
  const phaseJitter = ((hash >>> 16) % 360) * (Math.PI / 180);

  return Array.from({ length: BAR_COUNT }, (_, i) => {
    const u = i / (BAR_COUNT - 1);
    const primary = Math.exp(-Math.pow((u - primaryCenter) / 0.21, 2)) * 0.68;
    const secondary = Math.exp(-Math.pow((u - secondaryCenter) / 0.19, 2)) * 0.48;
    const jitter = 0.16 * Math.sin(i * 2.15 + phaseJitter) + 0.08 * Math.cos(i * 3.4 - phaseJitter);
    const val = 0.28 + primary + secondary + jitter;
    return Math.max(0.24, Math.min(1, val));
  });
}

/**
 * 14 根锐利液态微柱（2.5px 宽、全圆头、4px 间距、无模糊外发光）：
 * - 非对称真实人声包络，播放时全柱按双频柔波连续上下水波起伏；
 * - 同步一道柔和亮白波峰自左向右循环掠过；
 * - 浅色模式用清晰低饱和主题中深色防隐身，深色模式用通透亮银白；
 * - Reduce Motion 下保持静态清晰轮廓。
 */
export function VoiceWaveLine({
  active,
  isMine = false,
  seed,
}: {
  active: boolean;
  progress?: number;
  isMine?: boolean;
  seed?: string;
  color?: string;
  onSeek?: (fraction: number) => void;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  const energy = useRef(new Animated.Value(active ? 1 : 0)).current;
  const shouldAnimate = active && !reducedMotion;

  const envelope = useMemo(() => buildAsymmetricEnvelope(seed), [seed]);

  useEffect(() => {
    const native = Platform.OS !== "web";
    Animated.timing(energy, {
      toValue: active ? 1 : 0,
      duration: reducedMotion ? 120 : 220,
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
        duration: 1450,
        easing: Easing.linear,
        useNativeDriver: native,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [phase, shouldAnimate]);

  const activeColors = useMemo(() => {
    if (skin.isDark) {
      return isMine
        ? (["#FFFFFF", "#DCE6F5", "#A6B9D3"] as const)
        : (["#F4F7FB", "#CBD7E8", "#94A5BD"] as const);
    }
    return isMine
      ? (["#FFFFFF", "rgba(255,255,255,0.92)", "rgba(235,242,250,0.78)"] as const)
      : ([ui.accentInk, ui.accent, ui.muted] as const);
  }, [isMine, skin.isDark, ui.accent, ui.accentInk, ui.muted]);

  const idleColors = useMemo(() => {
    if (skin.isDark) {
      return ["rgba(241,245,249,0.78)", "rgba(203,213,225,0.58)", "rgba(148,163,184,0.38)"] as const;
    }
    return isMine
      ? (["rgba(255,255,255,0.92)", "rgba(240,245,252,0.78)", "rgba(220,230,242,0.62)"] as const)
      : ([ui.accentInk, ui.accent, "rgba(110,124,142,0.55)"] as const);
  }, [isMine, skin.isDark, ui.accent, ui.accentInk]);

  const samples = useMemo(() => {
    const steps = 9;
    const inputs = Array.from({ length: steps }, (_, s) => s / (steps - 1));
    return envelope.map((env, index) => {
      const barShift = index / BAR_COUNT;
      const scaleOutputs = inputs.map((p) => {
        const w1 = Math.sin((p - barShift) * Math.PI * 2);
        const w2 = 0.44 * Math.sin((p * 2 + barShift * 1.35) * Math.PI * 2);
        const crest = Math.exp(-Math.pow(((p - barShift + 1.5) % 1) - 0.5, 2) / 0.04);
        const dynamic = 0.68 + 0.34 * (w1 * 0.62 + w2 * 0.38) + 0.22 * crest;
        return Math.max(0.45, Math.min(1.28, dynamic * (0.76 + 0.24 * env)));
      });
      const crestOpacity = inputs.map((p) => {
        const dist = Math.abs(((p - barShift + 1.5) % 1) - 0.5);
        const crest = Math.exp(-(dist * dist) / 0.035);
        return 0.68 + 0.32 * crest;
      });
      return { inputs, scaleOutputs, crestOpacity };
    });
  }, [envelope]);

  return (
    <View style={styles.row}>
      {envelope.map((env, index) => {
        const baseHeight = Math.max(MIN_BAR_HEIGHT, Math.round(MAX_BAR_HEIGHT * env));
        const sample = samples[index]!;
        const rawScale = shouldAnimate
          ? phase.interpolate({ inputRange: sample.inputs, outputRange: sample.scaleOutputs })
          : 1;
        const waveScale = shouldAnimate
          ? Animated.add(1, Animated.multiply(energy, Animated.subtract(rawScale, 1)))
          : 1;
        const crestAlpha = shouldAnimate
          ? phase.interpolate({ inputRange: sample.inputs, outputRange: sample.crestOpacity })
          : active
            ? 0.96
            : 0.78;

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
              colors={active ? activeColors : idleColors}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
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
});
