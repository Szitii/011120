import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  Animated, Easing, Modal, Platform, Pressable, SafeAreaView, StyleSheet, Text, View,
  type GestureResponderEvent,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSkin } from "../theme/SkinProvider";
import { useReducedMotion } from "../theme/motionTokens";
import { GLASS_MATERIAL } from "../theme/skinTokens";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { hapticImpactLight } from "../utils/haptics";
import { AmbientBackdrop } from "./AmbientBackdrop";
import { GlassRim, LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { RAINDROP_TIMING as TIMES, raindropGreeting, raindropRevealDelay } from "./raindrop-timing";

const NATIVE = Platform.OS !== "web";
const CLEAR = "rgba(234,245,255,0)";
const SILVER = "rgba(242,249,255,0.94)";
const SOFT_SILVER = "rgba(235,247,255,0.64)";
const DROP_SHEEN = ["rgba(242,249,255,0.62)", CLEAR, "rgba(229,241,255,0.25)"] as const;
const CONDENSATION = [
  { left: "19%", top: "25%", size: 17 },
  { left: "74%", top: "17%", size: 21 },
  { left: "79%", top: "59%", size: 15 },
  { left: "25%", top: "73%", size: 12 },
] as const;
const WINDOW_FOCUS = 0.38;
const WAVE_SIZE = 76;
const DROP_SIZE = 19;

function motion(value: Animated.Value, toValue: number, duration: number, easing = Easing.linear) {
  return Animated.timing(value, { toValue, duration, easing, useNativeDriver: NATIVE, isInteraction: false });
}

type RippleSlot = {
  phase: Animated.Value;
  x: Animated.Value;
  y: Animated.Value;
  animation?: Animated.CompositeAnimation;
  revision: number;
};

function createRippleSlot(): RippleSlot {
  return { phase: new Animated.Value(1), x: new Animated.Value(0), y: new Animated.Value(0), revision: 0 };
}

const Droplet = memo(function Droplet({ size }: { size: number }) {
  const { skin } = useSkin();
  return (
    <View pointerEvents="none" style={[styles.drop, {
      width: size, height: size * 1.16,
      boxShadow: `0px 2px 4px ${GLASS_MATERIAL.floatingShadow[skin.isDark ? "dark" : "light"]}`,
    }]}>
      <LinearGradient colors={DROP_SHEEN} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={styles.dropLens} />
      <GlassRim stops={skin.glass.rimStops} />
      <View style={styles.dropGlint} />
    </View>
  );
});

const Ripple = memo(function Ripple({ slot }: { slot: RippleSlot }) {
  const firstScale = slot.phase.interpolate({ inputRange: [0, 1], outputRange: [0.18, 3.1] });
  const secondScale = slot.phase.interpolate({
    inputRange: [0, 0.17, 1], outputRange: [0.14, 0.14, 2.55],
  });
  const firstAlpha = slot.phase.interpolate({ inputRange: [0, 0.13, 1], outputRange: [0.95, 0.78, 0] });
  const secondAlpha = slot.phase.interpolate({
    inputRange: [0, 0.17, 0.28, 1], outputRange: [0, 0, 0.6, 0],
  });
  const dropAlpha = slot.phase.interpolate({ inputRange: [0, 0.26, 0.82, 1], outputRange: [1, 0.94, 0.48, 0] });
  return (
    <Animated.View pointerEvents="none" style={[styles.rippleOrigin, { transform: [{ translateX: slot.x }, { translateY: slot.y }] }]}>
      <Animated.View style={[styles.wave, { opacity: firstAlpha, transform: [{ scale: firstScale }] }]} />
      <Animated.View style={[styles.wave, styles.secondWave, { opacity: secondAlpha, transform: [{ scale: secondScale }] }]} />
      <Animated.View style={[styles.touchDrop, { opacity: dropAlpha }]}><Droplet size={DROP_SIZE} /></Animated.View>
    </Animated.View>
  );
});

function WindowCondensation({ reduced, falling }: { reduced: boolean; falling: Animated.Value }) {
  return CONDENSATION.map((drop, index) => {
    const slide = index === 1 || index === 2;
    const phase = index === 1 ? [0, 0.06, 0.42, 0.8, 1] : [0, 0.19, 0.56, 0.9, 1];
    const y = falling.interpolate({ inputRange: phase, outputRange: [0, 0, 12, 54, 62] });
    const trail = falling.interpolate({ inputRange: phase, outputRange: [0, 0, 0.09, 0.23, 0] });
    const alpha = falling.interpolate({ inputRange: [0, 0.06, 0.9, 1], outputRange: [0, 1, 1, 0] });
    return (
      <View key={drop.left} pointerEvents="none" style={[styles.condensation, { left: drop.left, top: drop.top }]}>
        {slide && !reduced && <Animated.View style={[styles.trail, { opacity: trail }]} />}
        <Animated.View style={slide && !reduced ? { opacity: alpha, transform: [{ translateY: y }] } : undefined}>
          <Droplet size={drop.size} />
        </Animated.View>
      </View>
    );
  });
}

export function RaindropGlass({ ready = false, preview = false, onDismiss }: {
  ready?: boolean;
  preview?: boolean;
  onDismiss: () => void;
}) {
  const { ui, skin, typography } = useSkin();
  const reduced = useReducedMotion(true);
  const [greeting] = useState(() => raindropGreeting(new Date().getHours()));
  const [offerEntry, setOfferEntry] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [focus, setFocus] = useState<{ x: number; y: number }>();
  const size = useRef({ width: 0, height: 0 });
  const openedAt = useRef(Date.now());
  const firstTap = useRef<number | undefined>(undefined);
  const lastTap = useRef<number | undefined>(undefined);
  const lastPoint = useRef<{ x: number; y: number } | undefined>(undefined);
  const autoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const offerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closing = useRef(false);
  const [pool] = useState(() => Array.from({ length: TIMES.poolSize }, createRippleSlot));
  const rippleCursor = useRef(0);
  const falling = useRef(new Animated.Value(0)).current;
  const words = useRef(new Animated.Value(0)).current;
  const reveal = useRef(new Animated.Value(0)).current;
  const entryOpacity = useRef(new Animated.Value(0)).current;
  const showEntry = offerEntry && !preview;

  const close = useCallback(() => {
    if (closing.current || (!preview && !ready)) return;
    closing.current = true;
    clearTimeout(autoTimer.current);
    clearTimeout(offerTimer.current);
    setFocus(lastPoint.current);
    setLeaving(true);
  }, [preview, ready]);

  const schedule = useCallback(() => {
    clearTimeout(autoTimer.current);
    if (preview || !ready || closing.current) return;
    autoTimer.current = setTimeout(close, raindropRevealDelay(Date.now(), openedAt.current, lastTap.current));
  }, [close, preview, ready]);

  useEffect(() => {
    schedule();
    return () => clearTimeout(autoTimer.current);
  }, [schedule]);

  useEffect(() => {
    if (reduced) {
      for (const slot of pool) {
        slot.animation?.stop();
        slot.phase.setValue(1);
      }
      words.stopAnimation();
      words.setValue(0);
      return;
    }
    const slide = Animated.loop(motion(falling, 1, 3400));
    slide.start();
    return () => slide.stop();
  }, [falling, pool, reduced, words]);

  useEffect(() => () => {
    clearTimeout(offerTimer.current);
    for (const slot of pool) slot.animation?.stop();
    words.stopAnimation();
  }, [pool, words]);

  useEffect(() => {
    if (!showEntry) return;
    if (reduced) {
      entryOpacity.setValue(1);
      return;
    }
    const animation = motion(entryOpacity, 1, 190, Easing.out(Easing.cubic));
    animation.start();
    return () => animation.stop();
  }, [entryOpacity, reduced, showEntry]);

  useEffect(() => {
    if (!leaving) return;
    const exit = motion(reveal, 1, reduced ? TIMES.reducedReveal : TIMES.reveal, Easing.out(Easing.cubic));
    exit.start(({ finished }) => { if (finished) onDismiss(); });
    return () => exit.stop();
  }, [leaving, onDismiss, reduced, reveal]);

  function tap(event: GestureResponderEvent) {
    if (reduced || closing.current) return;
    const now = Date.now();
    const { locationX, locationY } = event.nativeEvent;
    const x = Math.max(0, Math.min(size.current.width, Number.isFinite(locationX) ? locationX : event.nativeEvent.pageX));
    const y = Math.max(0, Math.min(size.current.height, Number.isFinite(locationY) ? locationY : event.nativeEvent.pageY));
    lastPoint.current = { x, y };
    hapticImpactLight();
    if (!preview) {
      if (lastTap.current === undefined || now - lastTap.current > TIMES.interactionHold) {
        firstTap.current = now;
        clearTimeout(offerTimer.current);
        offerTimer.current = setTimeout(() => {
          if (firstTap.current === now && lastTap.current !== undefined && Date.now() - lastTap.current <= TIMES.interactionHold) {
            setOfferEntry(true);
          }
        }, TIMES.offerEntryAfter);
      }
      lastTap.current = now;
      schedule();
    }

    const slot = pool.find(item => !item.animation) ?? pool[rippleCursor.current++ % pool.length]!;
    const revision = ++slot.revision;
    slot.animation?.stop();
    slot.x.setValue(x);
    slot.y.setValue(y);
    slot.phase.setValue(0);
    const burst = motion(slot.phase, 1, TIMES.ripple, Easing.out(Easing.quad));
    slot.animation = burst;
    burst.start(() => { if (slot.revision === revision) slot.animation = undefined; });

    if (Math.hypot(x - size.current.width / 2, y - size.current.height * WINDOW_FOCUS) < WAVE_SIZE * 1.45) {
      words.stopAnimation();
      Animated.sequence([motion(words, 1, 115, Easing.out(Easing.cubic)), motion(words, 0, 255)]).start();
    }
  }

  const glass = (
    <View style={styles.window} accessibilityViewIsModal
      onLayout={({ nativeEvent }) => { size.current = nativeEvent.layout; }}>
      <Animated.View style={[StyleSheet.absoluteFill, {
        opacity: reveal.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
        transform: reduced ? undefined : [{ scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }) }],
        transformOrigin: focus ? `${focus.x}px ${focus.y}px` : undefined,
      }]}>
        <AmbientBackdrop />
        <View pointerEvents="none" style={[styles.haze, { opacity: skin.isDark ? 0.32 : 0.54 }]}>
          <LinearGradient colors={[CLEAR, ui.iceBlue, CLEAR]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill} />
        </View>
        <WindowCondensation reduced={reduced} falling={falling} />
        {!reduced && pool.map((slot, index) => <Ripple key={index} slot={slot} />)}
        <View pointerEvents="none" style={styles.editorial}>
          <Animated.View style={[styles.words, !reduced && {
            transform: [{ scale: words.interpolate({ inputRange: [0, 1], outputRange: [1, 1.016] }) }],
          }]}>
            <Text accessibilityRole="header" style={[typography.magazineTitle, { color: ui.ink }]}>{greeting}</Text>
            <Text style={[typography.micro, { color: ui.muted }]}>
              {preview || ready ? "家机社区" : "正在准备家机社区"}
            </Text>
            {!reduced && <Animated.View style={[styles.wordGlow, {
              backgroundColor: ui.highlight, opacity: words.interpolate({ inputRange: [0, 1], outputRange: [0, 0.14] }),
            }]} />}
          </Animated.View>
        </View>
      </Animated.View>
      <Pressable accessible={false} disabled={leaving || reduced} onPressIn={tap} style={StyleSheet.absoluteFill} />
      {(preview || showEntry) && !leaving && (
        <SafeAreaView pointerEvents="box-none" style={styles.actions}>
          <Animated.View style={!preview && { opacity: entryOpacity }}>
            <PressableScale accessibilityRole="button" haptic="selection" onPress={close}
              disabled={!preview && !ready} accessibilityHint={!preview && !ready ? "正在校验会话" : undefined}
              style={[styles.actionWrap, !preview && !ready && styles.pendingAction]} contentStyle={styles.actionContent}>
              <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />
              <Text style={[typography.caption, { color: ui.accentInk }]}>{preview ? "关闭预览" : "轻触进入"}</Text>
            </PressableScale>
          </Animated.View>
        </SafeAreaView>
      )}
    </View>
  );
  return preview ? <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent
    onRequestClose={close}>{glass}</Modal> : glass;
}

const styles = StyleSheet.create({
  window: { ...StyleSheet.absoluteFill, zIndex: 200, overflow: "hidden", backgroundColor: "transparent" },
  haze: { position: "absolute", top: "-18%", left: "-34%", right: "-18%", height: "94%" },
  condensation: { position: "absolute" },
  trail: { position: "absolute", top: 6, left: 9, height: 54, width: StyleSheet.hairlineWidth, backgroundColor: SOFT_SILVER },
  drop: { borderRadius: RADIUS.chip },
  dropLens: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.chip },
  dropGlint: { position: "absolute", top: "20%", left: "23%", width: "18%", height: "13%",
    borderRadius: RADIUS.chip, backgroundColor: SILVER },
  rippleOrigin: { position: "absolute", top: 0, left: 0 },
  wave: { position: "absolute", top: -WAVE_SIZE / 2, left: -WAVE_SIZE / 2, width: WAVE_SIZE, height: WAVE_SIZE,
    borderRadius: RADIUS.chip, borderWidth: 1, borderColor: SILVER },
  secondWave: { borderWidth: StyleSheet.hairlineWidth, borderColor: SOFT_SILVER },
  touchDrop: { position: "absolute", top: -DROP_SIZE * 0.58, left: -DROP_SIZE / 2 },
  editorial: { position: "absolute", top: "38%", left: CHROME.screenInset, right: CHROME.screenInset, alignItems: "center" },
  words: { alignItems: "center", gap: CHROME.gridGap / 2 },
  wordGlow: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.cardOuter },
  actions: { position: "absolute", bottom: 0, left: 0, right: 0, alignItems: "center" },
  actionWrap: { marginBottom: CHROME.sectionGap, borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  pendingAction: { opacity: 0.65 },
  actionContent: { minHeight: 44, paddingHorizontal: CHROME.sectionGap, justifyContent: "center", alignItems: "center" },
});
