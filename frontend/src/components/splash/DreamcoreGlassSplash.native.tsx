import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  Blur,
  Canvas,
  ColorMatrix,
  Group,
  Image as SkiaImage,
  Paint,
  Rect,
  RuntimeShader,
  Skia,
  useImage,
} from "@shopify/react-native-skia";
import { VideoView, useVideoPlayer } from "expo-video";
import { useSkin } from "../../theme/SkinProvider";
import { useReducedMotion } from "../../theme/motionTokens";
import { hapticImpactLight } from "../../utils/haptics";
import { SPLASH_ASSETS, SPLASH_CONFIG } from "./splashConfig";
import { HEARTFELT_SKSL } from "./heartfeltShader";

export interface DreamcoreGlassSplashProps {
  ready?: boolean;
  preview?: boolean;
  onDismiss: () => void;
}

const heartfeltEffect = Skia.RuntimeEffect.Make(HEARTFELT_SKSL);

export function DreamcoreGlassSplash({ ready = false, preview = false, onDismiss }: DreamcoreGlassSplashProps) {
  const { width, height } = useWindowDimensions();
  const { skin } = useSkin();
  const reduced = useReducedMotion(true);
  const bgImage = useImage(SPLASH_ASSETS.background);

  const [leaving, setLeaving] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [wipePoints, setWipePoints] = useState<Array<{ x: number; y: number; alpha: number }>>([]);
  const fade = useRef(new Animated.Value(1)).current;
  const heroApproach = useRef(new Animated.Value(1)).current;
  const closingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Strictly 3 active video decoders max
  const farPlayer = useVideoPlayer(SPLASH_ASSETS.jellyFar, (p) => {
    p.loop = true;
    p.muted = true;
    p.playbackRate = SPLASH_CONFIG.layer2_jellyfish.globalSpeed;
    p.play();
  });
  const midPlayer = useVideoPlayer(SPLASH_ASSETS.jellyMid, (p) => {
    p.loop = true;
    p.muted = true;
    p.playbackRate = SPLASH_CONFIG.layer2_jellyfish.globalSpeed;
    p.play();
  });
  const heroPlayer = useVideoPlayer(SPLASH_ASSETS.jellyHero, (p) => {
    p.loop = true;
    p.muted = true;
    p.playbackRate = SPLASH_CONFIG.layer2_jellyfish.globalSpeed;
    p.play();
  });

  const dismiss = useCallback(() => {
    if (closingRef.current || (!preview && !ready)) return;
    closingRef.current = true;
    clearTimeout(timerRef.current);
    hapticImpactLight();
    setLeaving(true);
  }, [preview, ready]);

  const scheduleAutoDismiss = useCallback((delayMs: number) => {
    clearTimeout(timerRef.current);
    if (preview || !ready || closingRef.current) return;
    timerRef.current = setTimeout(dismiss, delayMs);
  }, [dismiss, preview, ready]);

  useEffect(() => {
    if (ready && !preview) scheduleAutoDismiss(SPLASH_CONFIG.timing.autoDismissMs);
    return () => clearTimeout(timerRef.current);
  }, [ready, preview, scheduleAutoDismiss]);

  useEffect(() => {
    if (!leaving) return;
    const anim = Animated.timing(fade, {
      toValue: 0,
      duration: reduced ? SPLASH_CONFIG.timing.reducedFadeOutMs : SPLASH_CONFIG.timing.fadeOutMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (finished) onDismiss();
    });
    return () => anim.stop();
  }, [leaving, fade, onDismiss, reduced]);

  // 60fps clock for Heartfelt shader & gentle refogging
  useEffect(() => {
    if (reduced) return;
    let active = true;
    const start = Date.now();
    let raf = 0;
    const tick = () => {
      if (!active) return;
      setElapsed((Date.now() - start) * 0.001);
      setWipePoints((prev) =>
        prev
          .map((pt) => ({ ...pt, alpha: pt.alpha - 0.004 * SPLASH_CONFIG.layer4_heartfeltGlass.refogSpeed }))
          .filter((pt) => pt.alpha > 0.02),
      );
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
    };
  }, [reduced]);

  const triggerApproach = useCallback((near: boolean) => {
    Animated.timing(heroApproach, {
      toValue: near ? SPLASH_CONFIG.layer2_jellyfish.approachScale : 1.0,
      duration: near ? 900 : 1400,
      delay: near ? SPLASH_CONFIG.layer2_jellyfish.approachDelayMs : 0,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [heroApproach]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          clearTimeout(timerRef.current);
          hapticImpactLight();
          triggerApproach(true);
          const { locationX, locationY } = evt.nativeEvent;
          setWipePoints((prev) => [...prev.slice(-48), { x: locationX, y: locationY, alpha: 1 }]);
        },
        onPanResponderMove: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          setWipePoints((prev) => [...prev.slice(-48), { x: locationX, y: locationY, alpha: 1 }]);
        },
        onPanResponderRelease: () => {
          scheduleAutoDismiss(SPLASH_CONFIG.timing.idleAfterWipeMs);
          setTimeout(() => triggerApproach(false), SPLASH_CONFIG.layer2_jellyfish.holdNearMs);
        },
      }),
    [scheduleAutoDismiss, triggerApproach],
  );

  const frostTint: [number, number, number] = skin.isDark ? [0.34, 0.31, 0.39] : [0.58, 0.54, 0.62];

  const content = (
    <Animated.View style={[styles.root, { opacity: fade }]} {...panResponder.panHandlers}>
      {/* Layer 1: Background */}
      <Canvas style={StyleSheet.absoluteFill}>
        {bgImage && (
          <SkiaImage image={bgImage} x={0} y={0} width={width} height={height} fit="cover">
            <ColorMatrix
              matrix={[
                0.9, 0, 0, 0, 0,
                0, 0.9, 0, 0, 0,
                0, 0, 0.9, 0, 0,
                0, 0, 0, 1, 0,
              ]}
            />
          </SkiaImage>
        )}
      </Canvas>

      {/* Layer 2: Jellyfish Video Layer (3 decoders max, pureApproach hero) */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <VideoView player={farPlayer} style={[styles.videoLayer, { opacity: 0.48 }]} contentFit="contain" nativeControls={false} />
        <VideoView player={midPlayer} style={[styles.videoLayer, { opacity: 0.85 }]} contentFit="contain" nativeControls={false} />
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale: heroApproach }] }]}>
          <VideoView player={heroPlayer} style={styles.videoLayer} contentFit="contain" nativeControls={false} />
        </Animated.View>
      </View>

      {/* Layer 4: Heartfelt SkSL Frosted Glass + Optical Refraction */}
      {heartfeltEffect && (
        <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Group>
            <Rect x={0} y={0} width={width} height={height}>
              <RuntimeShader
                source={heartfeltEffect}
                uniforms={{
                  uResolution: [width, height],
                  uTime: elapsed,
                  uFrostVeil: SPLASH_CONFIG.layer4_heartfeltGlass.frostVeil,
                  uRainAmount: SPLASH_CONFIG.layer4_heartfeltGlass.rainAmount,
                  uStaticDrops: SPLASH_CONFIG.layer4_heartfeltGlass.staticDrops,
                  uRefraction: SPLASH_CONFIG.layer4_heartfeltGlass.refraction,
                  uFrostTint: frostTint,
                }}
              >
                {/* Child shaders: sharpImage, blurImage, maskImage */}
                {bgImage && <SkiaImage image={bgImage} x={0} y={0} width={width} height={height} fit="cover" />}
                {bgImage && (
                  <Group layer={<Paint><Blur blur={18 * SPLASH_CONFIG.layer4_heartfeltGlass.fogBlur} /></Paint>}>
                    <SkiaImage image={bgImage} x={0} y={0} width={width} height={height} fit="cover" />
                  </Group>
                )}
                <Group>
                  <Rect x={0} y={0} width={width} height={height} color="#000000" />
                  {wipePoints.map((pt, idx) => (
                    <Rect
                      key={idx}
                      x={pt.x - SPLASH_CONFIG.layer4_heartfeltGlass.brushSize}
                      y={pt.y - SPLASH_CONFIG.layer4_heartfeltGlass.brushSize}
                      width={SPLASH_CONFIG.layer4_heartfeltGlass.brushSize * 2}
                      height={SPLASH_CONFIG.layer4_heartfeltGlass.brushSize * 2}
                      color={`rgba(255,255,255,${pt.alpha.toFixed(2)})`}
                    >
                      <Blur blur={12} />
                    </Rect>
                  ))}
                </Group>
              </RuntimeShader>
            </Rect>
          </Group>
        </Canvas>
      )}

      {/* Layer 5: Minimal HUD */}
      <SafeAreaView pointerEvents="box-none" style={styles.hud}>
        <View style={styles.hudRow}>
          <View style={styles.statusPill}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>{ready || preview ? "小家已就绪" : "正在加载小家"}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={!preview && !ready}
            onPress={dismiss}
            style={({ pressed }) => [styles.enterPill, (!preview && !ready) && styles.disabled, pressed && { opacity: 0.78 }]}
          >
            <Text style={styles.enterText}>{preview ? "关闭预览" : "进入 ↗"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Animated.View>
  );

  return preview ? <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={dismiss}>{content}</Modal> : content;
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 999, backgroundColor: "#141118" },
  videoLayer: { ...StyleSheet.absoluteFill },
  hud: { position: "absolute", left: 0, right: 0, bottom: 0 },
  hudRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 22, paddingBottom: 24 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.82)" },
  statusText: { color: "rgba(255,255,255,0.86)", fontSize: 13, letterSpacing: 0.4 },
  enterPill: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.24)",
  },
  disabled: { opacity: 0.45 },
  enterText: { color: "rgba(255,255,255,0.94)", fontSize: 13, fontWeight: "600" },
});
