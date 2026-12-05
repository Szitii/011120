import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated, Easing, Modal, PanResponder, Pressable, SafeAreaView, StyleSheet, Text, View,
  useWindowDimensions, type GestureResponderEvent,
} from "react-native";
import { Asset } from "expo-asset";
import {
  BackdropFilter, Blur, BlurMask, Canvas, Circle, ColorMatrix, DashPathEffect, Fill, Group,
  Image as SkiaImage, ImageFilter, Line, Path, Rect, Skia, TileMode, useClock, useImage, useVideo,
} from "@shopify/react-native-skia";
import { cancelAnimation, useAnimatedReaction, useDerivedValue, useSharedValue, withDelay, withRepeat, withTiming } from "react-native-reanimated";
import { useSkin } from "../../theme/SkinProvider";
import { useReducedMotion } from "../../theme/motionTokens";
import { hapticImpactLight } from "../../utils/haptics";
import { HEARTFELT_SAMPLE_RADIUS, HEARTFELT_SKSL } from "./heartfeltShader";
import { SPLASH_ASSETS, SPLASH_CONFIG } from "./splashConfig";

export interface DreamcoreGlassSplashProps {
  ready?: boolean;
  preview?: boolean;
  onDismiss: () => void;
}

const { layer1_background: backdrop, layer2_jellyfish: jelly, layer3_constellationTracking: stars,
  layer4_heartfeltGlass: glass, timing } = SPLASH_CONFIG;
const VIDEO_ASSETS = { far: SPLASH_ASSETS.jellyFar, mid: SPLASH_ASSETS.jellyMid, hero: SPLASH_ASSETS.jellyHero };
const FROST_BLUR = 22;
const WIPE_FEATHER = 18;
const LIGHT_FROST_TINT = "#c3b9d1";
const DARK_FROST_TINT = "#a4a0b9";
const MAX_WIPE_SEGMENTS = 96;
const REFOG_INTERVAL_MS = 80;

function rgbMatrix(scale: number, bias: number) {
  return [scale, 0, 0, 0, bias, 0, scale, 0, 0, bias, 0, 0, scale, 0, bias, 0, 0, 0, 1, 0];
}

const backgroundMatrix = rgbMatrix(backdrop.brightness * backdrop.contrast, backdrop.brightness * (1 - backdrop.contrast) / 2);
const videoMatrix = rgbMatrix(1 / (1 - jelly.blackFloor), -jelly.blackFloor / (1 - jelly.blackFloor));
type Point = { x: number; y: number };
type WipeSegment = { from: Point; to: Point; at: number; id: number };

type VideoLayer = keyof typeof VIDEO_ASSETS;
type VideoFrame = ReturnType<typeof useVideo>["currentFrame"];

function LocalVideo({ layer, reduced, onFrame }: {
  layer: VideoLayer;
  reduced: boolean;
  onFrame: (layer: VideoLayer, frame: VideoFrame) => void;
}) {
  const [uri, setUri] = useState<string>();
  useEffect(() => {
    let active = true;
    async function download() {
      try {
        const { localUri } = await Asset.fromModule(VIDEO_ASSETS[layer]).downloadAsync();
        if (!active) return;
        if (localUri?.startsWith("file://")) {
          setUri(localUri);
        } else if (localUri?.startsWith("/")) {
          setUri(`file://${localUri}`);
        } else {
          console.warn(`Dreamcore splash: no local file for the ${layer} video`);
        }
      } catch {
        if (active) console.warn(`Dreamcore splash: could not download the ${layer} video`);
      }
    }
    void download();
    return () => { active = false; };
  }, [layer]);

  return uri ? <VideoFrames uri={uri} layer={layer} reduced={reduced} onFrame={onFrame} /> : null;
}

function VideoFrames({ uri, layer, reduced, onFrame }: {
  uri: string;
  layer: VideoLayer;
  reduced: boolean;
  onFrame: (layer: VideoLayer, frame: VideoFrame) => void;
}) {
  const paused = useSharedValue(false);
  const { currentFrame } = useVideo(uri, { looping: true, volume: 0, paused });
  useAnimatedReaction(
    () => reduced && currentFrame.value !== null,
    shouldPause => {
      // AVPlayer needs to play long enough to decode the first still.
      if (paused.value !== shouldPause) paused.value = shouldPause;
    },
  );
  useEffect(() => onFrame(layer, currentFrame), [currentFrame, layer, onFrame]);
  return null;
}

function HeartfeltBackdrop({ width, height, tint, reduced }: {
  width: number;
  height: number;
  tint: string;
  reduced: boolean;
}) {
  const effect = useMemo(() => Skia.RuntimeEffect.Make(HEARTFELT_SKSL), []);
  const blur = useMemo(() => Skia.ImageFilter.MakeBlur(FROST_BLUR, FROST_BLUR, TileMode.Clamp), []);
  const frostTint = useMemo(() => Array.from(Skia.Color(tint)).slice(0, 3), [tint]);
  const clock = useClock();
  const { frostVeil, rainAmount, staticDrops, refraction } = glass;
  const filter = useDerivedValue(() => {
    if (!effect || width < 1 || height < 1) return blur;

    const builder = Skia.RuntimeShaderBuilder(effect);
    builder.setUniform("uResolution", [width, height]);
    builder.setUniform("uTime", [reduced ? 0 : clock.value / 1000]);
    builder.setUniform("uFrostVeil", [frostVeil]);
    builder.setUniform("uRainAmount", [rainAmount]);
    builder.setUniform("uStaticDrops", [staticDrops]);
    builder.setUniform("uRefraction", [refraction]);
    builder.setUniform("uFrostTint", frostTint);
    // null binds the live backdrop. The second input blurs that same backdrop.
    return Skia.ImageFilter.MakeRuntimeShaderWithChildren(
      builder, HEARTFELT_SAMPLE_RADIUS, ["sharpImage", "blurImage"], [null, blur],
    );
  });

  return (
    <BackdropFilter filter={effect ? <ImageFilter filter={filter} /> : <Blur blur={FROST_BLUR} mode="clamp" />}
      clip={{ x: 0, y: 0, width, height }}>
      {!effect && <Fill color={tint} opacity={frostVeil * 0.52} />}
    </BackdropFilter>
  );
}

export function DreamcoreGlassSplash({ ready = false, preview = false, onDismiss }: DreamcoreGlassSplashProps) {
  const { width, height } = useWindowDimensions();
  const { skin, ui } = useSkin();
  const reduced = useReducedMotion(true);
  const bgImage = useImage(SPLASH_ASSETS.background);
  const [videoFrames, setVideoFrames] = useState<Partial<Record<VideoLayer, VideoFrame>>>({});
  const registerVideoFrame = useCallback((layer: VideoLayer, frame: VideoFrame) => {
    setVideoFrames(current => current[layer] === frame ? current : { ...current, [layer]: frame });
  }, []);
  const { far: farFrame, mid: midFrame, hero: heroFrame } = videoFrames;
  const approach = useSharedValue(1);
  const starPhase = useSharedValue(0);
  const starPulse = useDerivedValue(() => reduced ? 0.55 : 0.44 + 0.36 * (1 - Math.cos(starPhase.value * Math.PI * 2)) / 2);

  const [leaving, setLeaving] = useState(false);
  const [wipeSegments, setWipeSegments] = useState<WipeSegment[]>([]);
  const [refogTime, setRefogTime] = useState(Date.now);
  const lastPoint = useRef<Point | null>(null);
  const segmentId = useRef(0);
  const dragging = useRef(false);
  const closing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retreatTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fade = useRef(new Animated.Value(1)).current;

  const dismiss = useCallback(() => {
    if (closing.current || (!preview && !ready)) return;
    closing.current = true;
    clearTimeout(timer.current);
    clearTimeout(retreatTimer.current);
    hapticImpactLight();
    setLeaving(true);
  }, [preview, ready]);

  const scheduleDismiss = useCallback((delay: number) => {
    clearTimeout(timer.current);
    if (preview || !ready || closing.current || dragging.current) return;
    timer.current = setTimeout(dismiss, delay);
  }, [dismiss, preview, ready]);

  useEffect(() => {
    scheduleDismiss(timing.autoDismissMs);
    return () => clearTimeout(timer.current);
  }, [scheduleDismiss]);

  useEffect(() => () => {
    clearTimeout(retreatTimer.current);
    cancelAnimation(approach);
  }, [approach]);

  useEffect(() => {
    if (reduced) {
      clearTimeout(retreatTimer.current);
      cancelAnimation(approach);
      approach.value = 1;
      return;
    }
    starPhase.value = 0;
    starPhase.value = withRepeat(withTiming(1, { duration: stars.breathPeriodSec * 1000 }), -1);
    return () => cancelAnimation(starPhase);
  }, [approach, reduced, starPhase]);

  useEffect(() => {
    if (!leaving) return;
    const exit = Animated.timing(fade, {
      toValue: 0,
      duration: reduced ? timing.reducedFadeOutMs : timing.fadeOutMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    exit.start(({ finished }) => { if (finished) onDismiss(); });
    return () => exit.stop();
  }, [fade, leaving, onDismiss, reduced]);

  const hasWipe = wipeSegments.length > 0;
  useEffect(() => {
    if (reduced || !hasWipe) return;
    const id = setInterval(() => {
      const now = Date.now();
      setRefogTime(now);
      setWipeSegments(current => current.filter(segment => now - segment.at < 2200 + 2500 / glass.refogSpeed));
    }, REFOG_INTERVAL_MS);
    return () => clearInterval(id);
  }, [hasWipe, reduced]);

  const recordWipe = useCallback((event: GestureResponderEvent) => {
    const { locationX: x, locationY: y } = event.nativeEvent;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const to = { x, y };
    const from = lastPoint.current ?? to;
    if (lastPoint.current && Math.hypot(to.x - from.x, to.y - from.y) < 4) return;
    lastPoint.current = to;
    const segment = { from, to, at: Date.now(), id: segmentId.current++ };
    setWipeSegments(current => [...current.slice(-(MAX_WIPE_SEGMENTS - 1)), segment]);
  }, []);

  const pan = useMemo(() => {
    const release = () => {
      dragging.current = false;
      lastPoint.current = null;
      scheduleDismiss(timing.idleAfterWipeMs);
      if (!reduced) retreatTimer.current = setTimeout(() => {
        approach.value = withTiming(1, { duration: 1400 });
      }, jelly.holdNearMs);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !closing.current,
      onPanResponderGrant: event => {
        dragging.current = true;
        clearTimeout(timer.current);
        clearTimeout(retreatTimer.current);
        hapticImpactLight();
        if (!reduced) approach.value = withDelay(jelly.approachDelayMs, withTiming(jelly.approachScale, { duration: 900 }));
        recordWipe(event);
      },
      onPanResponderMove: recordWipe,
      onPanResponderRelease: release,
      onPanResponderTerminate: release,
    });
  }, [approach, recordWipe, reduced, scheduleDismiss]);

  const heroWidth = width * jelly.hero.scale;
  const heroTransform = useDerivedValue(() => [{ scale: reduced ? 1 : approach.value }]);
  const constellation = useMemo(() => {
    const nodes = Array.from({ length: stars.nodeDensity }, (_, index) => {
      const aroundHero = index < 11;
      const center = aroundHero ? jelly.hero : jelly.mid;
      const angle = ((aroundHero ? index : index - 11) / (aroundHero ? 11 : Math.max(1, stars.nodeDensity - 11))) * Math.PI * 2;
      return {
        x: width * (center.x + Math.cos(angle) * (aroundHero ? 0.14 + index % 3 * 0.035 : 0.08)),
        y: height * (center.y + Math.sin(angle) * (aroundHero ? 0.11 + index % 2 * 0.05 : 0.05)),
      };
    });
    const path = nodes.map((point, index) =>
      `${index === 0 || index === 11 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
    return { nodes, path };
  }, [height, width]);

  const scene = <>
    <Fill color={ui.background[0]} />
    <SkiaImage image={bgImage} x={0} y={0} width={width} height={height} fit="cover">
      <ColorMatrix matrix={backgroundMatrix} />
    </SkiaImage>
    <Group blendMode="screen">
      {jelly.farInstances.map((item, index) => {
        const size = width * item.scale;
        const center = { x: width * item.x, y: height * item.y };
        return <Group key={index} origin={center} transform={item.flipX ? [{ scaleX: -1 }] : undefined}>
          <SkiaImage image={farFrame ?? null} x={center.x - size / 2} y={center.y - size / 2}
            width={size} height={size} fit="contain" opacity={item.opacity}>
            <ColorMatrix matrix={videoMatrix} />
          </SkiaImage>
        </Group>;
      })}
      <SkiaImage image={midFrame ?? null} x={width * (jelly.mid.x - jelly.mid.scale / 2)}
        y={height * jelly.mid.y - width * jelly.mid.scale / 2}
        width={width * jelly.mid.scale} height={width * jelly.mid.scale} fit="contain" opacity={0.88}>
        <ColorMatrix matrix={videoMatrix} />
      </SkiaImage>
      <Group origin={{ x: width * jelly.hero.x, y: height * jelly.hero.y }} transform={heroTransform}>
        <SkiaImage image={heroFrame ?? null} x={width * jelly.hero.x - heroWidth / 2} y={height * jelly.hero.y - heroWidth / 2}
          width={heroWidth} height={heroWidth} fit="contain">
          <ColorMatrix matrix={videoMatrix} />
        </SkiaImage>
      </Group>
    </Group>
    {stars.enabled && width > 0 && height > 0 && <Group opacity={starPulse}>
      <Path path={constellation.path} style="stroke" strokeWidth={0.8} color="#ffffff" opacity={stars.webOpacity * 0.65}>
        <DashPathEffect intervals={[3, 4]} />
      </Path>
      <Rect x={width * (jelly.hero.x - 0.21)} y={height * (jelly.hero.y - 0.14)} width={width * 0.42} height={height * 0.29}
        style="stroke" strokeWidth={1} color="#b52f46" opacity={stars.boxOpacity} />
      <Rect x={width * (jelly.mid.x - 0.10)} y={height * (jelly.mid.y - 0.07)} width={width * 0.20} height={height * 0.14}
        style="stroke" strokeWidth={1} color="#b52f46" opacity={stars.boxOpacity} />
      {constellation.nodes.map((point, index) => <Circle key={index} cx={point.x} cy={point.y} r={1.6} color="#8ff3bc" />)}
    </Group>}
  </>;

  const content = (
    <Animated.View style={[styles.root, { opacity: fade, backgroundColor: ui.background[0] }]} accessibilityViewIsModal>
      <LocalVideo layer="far" reduced={reduced} onFrame={registerVideoFrame} />
      <LocalVideo layer="mid" reduced={reduced} onFrame={registerVideoFrame} />
      <LocalVideo layer="hero" reduced={reduced} onFrame={registerVideoFrame} />
      <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
        {scene}
        {glass.enabled && <Group layer>
          {/* Give the backdrop filter the complete scene within this offscreen layer. */}
          {scene}
          <HeartfeltBackdrop width={width} height={height} reduced={reduced}
            tint={skin.isDark ? DARK_FROST_TINT : LIGHT_FROST_TINT} />
          <Group blendMode="dstOut">
            {wipeSegments.map(segment => {
              const opacity = reduced ? 1 : 1 - Math.min(1, Math.max(0, refogTime - segment.at - 2200) * glass.refogSpeed / 2500);
              return segment.from === segment.to
                ? <Circle key={segment.id} cx={segment.to.x} cy={segment.to.y} r={glass.brushSize} color="white" opacity={opacity}>
                    <BlurMask blur={WIPE_FEATHER} style="solid" />
                  </Circle>
                : <Line key={segment.id} p1={segment.from} p2={segment.to} strokeWidth={glass.brushSize * 2}
                    strokeCap="round" color="white" opacity={opacity}>
                    <BlurMask blur={WIPE_FEATHER} style="solid" />
                  </Line>;
            })}
          </Group>
        </Group>}
      </Canvas>
      <View style={StyleSheet.absoluteFill} {...pan.panHandlers} />
      <SafeAreaView pointerEvents="box-none" style={styles.hud}>
        <View pointerEvents="box-none" style={styles.hudRow}>
          <View pointerEvents="none" style={styles.statusPill}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>{ready || preview ? "小家已就绪" : "正在加载小家"}</Text>
          </View>
          <Pressable accessibilityRole="button" disabled={!preview && !ready} onPress={dismiss}
            style={({ pressed }) => [styles.enterPill, { opacity: !preview && !ready ? 0.45 : pressed ? 0.78 : 1 }]}>
            <Text style={styles.enterText}>{preview ? "关闭预览" : "进入 ↗"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Animated.View>
  );

  return preview ? <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={dismiss}>{content}</Modal> : content;
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 999 },
  hud: { position: "absolute", left: 0, right: 0, bottom: 0 },
  hudRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 22, paddingBottom: 24 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.82)" },
  statusText: { color: "rgba(255,255,255,0.86)", fontSize: 13, letterSpacing: 0.4 },
  enterPill: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)", borderWidth: 1, borderColor: "rgba(255,255,255,0.24)" },
  enterText: { color: "rgba(255,255,255,0.94)", fontSize: 13, fontWeight: "600" },
});
