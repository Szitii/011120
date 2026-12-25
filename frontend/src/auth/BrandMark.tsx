import { useSkin } from "../theme/SkinProvider";
import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";

/**
 * 顶部品牌 Logo 图形占位（68×68 液态玻璃微光圆环 + 下方字标位）。
 * 后续定名后可直接替换内部图标/字标为正式品牌资产。
 */
export function BrandLogoSlot({
  wordmark,
  keyboardProgress,
  reducedMotion,
}: {
  wordmark?: string;
  keyboardProgress: Animated.Value;
  reducedMotion: boolean;
}) {
  const { skin, ui } = useSkin();
  const bodyAnim = useRef(new Animated.Value(0)).current;
  const haloAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      bodyAnim.setValue(0.5);
      haloAnim.setValue(0.5);
      return;
    }
    const native = Platform.OS !== "web";
    const createBuoyancyLoop = (val: Animated.Value) =>
      Animated.loop(
        Animated.sequence([
          // ~38% rise (ease-out)
          Animated.timing(val, {
            toValue: 1,
            duration: 1300,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: native,
          }),
          // Top hover (~180ms)
          Animated.delay(180),
          // ~57% air-damped slow descent
          Animated.timing(val, {
            toValue: 0,
            duration: 2000,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: native,
          }),
        ]),
      );

    const bodyLoop = createBuoyancyLoop(bodyAnim);
    const haloLoop = createBuoyancyLoop(haloAnim);
    bodyLoop.start();
    const haloTimer = setTimeout(() => haloLoop.start(), 150);

    return () => {
      clearTimeout(haloTimer);
      bodyLoop.stop();
      haloLoop.stop();
    };
  }, [bodyAnim, haloAnim, reducedMotion]);

  const floatY = reducedMotion ? 0 : bodyAnim.interpolate({ inputRange: [0, 1], outputRange: [2.8, -2.8] });
  const floatScale = reducedMotion ? 1 : bodyAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.025] });
  const haloY = reducedMotion ? 0 : haloAnim.interpolate({ inputRange: [0, 1], outputRange: [2.8, -2.8] });
  const haloScale = reducedMotion ? 1 : haloAnim.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1.06] });
  const kbScale = reducedMotion ? 1 : keyboardProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.76] });
  const kbY = reducedMotion ? 0 : keyboardProgress.interpolate({ inputRange: [0, 1], outputRange: [0, -14] });
  const kbOpacity = keyboardProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.55] });
  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.82)";
  const orbCore = skin.isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.65)";
  const haloGlow = skin.isDark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.38)";

  return (
    <Animated.View
      style={[
        brandStyles.logoSlot,
        {
          opacity: kbOpacity,
          transform: [{ translateY: kbY }, { scale: kbScale }],
        },
      ]}
    >
      <View style={brandStyles.orbStage}>
        <Animated.View
          pointerEvents="none"
          style={[
            brandStyles.logoHaloRing,
            {
              borderColor: silverRim,
              backgroundColor: haloGlow,
              transform: [{ translateY: haloY }, { scale: haloScale }],
            },
          ]}
        />
        <Animated.View
          style={[
            brandStyles.logoOrb,
            {
              borderColor: silverRim,
              transform: [{ translateY: floatY }, { scale: floatScale }],
            },
          ]}
        >
          <LiquidGlassSurface glass variant="capsule" borderRadius={34} style={StyleSheet.absoluteFill} />
          <View style={[brandStyles.logoInnerRing, { borderColor: silverRim, backgroundColor: orbCore }]}>
            <View style={[brandStyles.logoCoreDot, { backgroundColor: skin.isDark ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.95)" }]} />
          </View>
        </Animated.View>
      </View>
      {wordmark ? <Text style={[brandStyles.wordmark, { color: ui.ink }]}>{wordmark}</Text> : <View style={brandStyles.wordmarkSpacer} />}
    </Animated.View>
  );
}

/**
 * 页面底部极淡品牌水印 / Slogan 占位区（opacity: 0.35）。
 */
export function BrandWatermarkSlot({ text }: { text?: string }) {
  const { ui } = useSkin();
  return (
    <View style={brandStyles.watermarkWrap} pointerEvents="none">
      {text ? <Text style={[brandStyles.watermarkText, { color: ui.muted }]}>{text}</Text> : null}
    </View>
  );
}

const brandStyles = StyleSheet.create({
  logoSlot: {
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  orbStage: {
    width: 82,
    height: 82,
    alignItems: "center",
    justifyContent: "center",
  },
  logoHaloRing: {
    position: "absolute",
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 0.5,
  },
  logoOrb: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 0.75,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  logoInnerRing: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 0.5,
    alignItems: "center",
    justifyContent: "center",
  },
  logoCoreDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  wordmark: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: 1.4,
  },
  wordmarkSpacer: {
    height: 4,
  },
  watermarkWrap: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 24,
    opacity: 0.35,
  },
  watermarkText: {
    fontSize: 11.5,
    letterSpacing: 0.8,
  },
});
