import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Animated, Easing, Modal, PanResponder, Platform, SafeAreaView, StyleSheet, Text, View,
  type GestureResponderEvent, type ViewStyle,
} from "react-native";
import { Pressable } from "../TouchTarget";
import { useSharedValue } from "react-native-reanimated";
import { useReducedMotion } from "../../theme/motionTokens";
import { useSkin } from "../../theme/SkinProvider";
import { hapticImpactLight } from "../../utils/haptics";
import { SplashScene } from "./SplashScene";
import { SPLASH_CONFIG, splashFirstFrame, splashPaletteForSkin } from "./splashConfig";
import { NO_WIPE, type WipePoint } from "./splashMotion";

export interface DreamcoreGlassSplashProps {
  backdrop?: boolean;
  ready?: boolean;
  preview?: boolean;
  onExitStart?: () => void;
  onDismiss: () => void;
}

export function DreamcoreGlassSplash({ backdrop = false, ready = false, preview = false, onExitStart, onDismiss }: DreamcoreGlassSplashProps) {
  const reduced = useReducedMotion();
  const { skin, selectedPreset } = useSkin();
  const colors = splashPaletteForSkin(skin, selectedPreset);
  const wipe = useSharedValue<WipePoint>(NO_WIPE);
  const point = useRef(NO_WIPE);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [exitMotion, setExitMotion] = useState<"full" | "reduced" | null>(null);
  const leaving = exitMotion !== null;
  const exitScale = exitMotion === "full" ? 1.05 : 1;
  const closing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const container = useRef<ComponentRef<typeof View>>(null);
  const progress = useRef(new Animated.Value(0)).current;
  const opacity = useMemo(() => progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), [progress]);
  const scale = useMemo(() => progress.interpolate({ inputRange: [0, 1], outputRange: [1, exitScale] }), [exitScale, progress]);

  const dismiss = useCallback(() => {
    if (closing.current || (!preview && !ready)) return;
    closing.current = true;
    clearTimeout(timer.current);
    if (Platform.OS === "web" && document.activeElement instanceof HTMLElement
      && container.current instanceof HTMLElement && container.current.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    setExitMotion(reduced ? "reduced" : "full");
    onExitStart?.();
  }, [onExitStart, preview, ready, reduced]);

  const scheduleDismiss = useCallback((delay: number) => {
    clearTimeout(timer.current);
    if (!preview && ready && !closing.current && !point.current.active) {
      timer.current = setTimeout(dismiss, delay);
    }
  }, [dismiss, preview, ready]);

  useEffect(() => {
    scheduleDismiss(SPLASH_CONFIG.timing.autoDismissMs);
    return () => clearTimeout(timer.current);
  }, [scheduleDismiss]);

  useEffect(() => {
    if (!leaving) return;
    const duration = exitMotion === "reduced" ? 150 : SPLASH_CONFIG.timing.fadeOutMs;
    const element = container.current;
    if (Platform.OS === "web" && element instanceof HTMLElement && typeof element.animate === "function") {
      const exit = element.animate([
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: `scale(${exitScale})` },
      ], {
        duration,
        // This curve is y = 1 - (1 - t)^3, the same easing as on native.
        easing: "cubic-bezier(0.333333, 1, 0.666667, 1)",
        fill: "forwards",
      });
      exit.onfinish = onDismiss;
      return () => {
        exit.onfinish = null;
        exit.cancel();
      };
    }
    const exit = Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    });
    exit.start(({ finished }) => { if (finished) onDismiss(); });
    return () => exit.stop();
  }, [exitMotion, exitScale, leaving, onDismiss, progress]);

  const pan = useMemo(() => {
    const move = (event: GestureResponderEvent, start: boolean) => {
      if (size.width < 1 || size.height < 1) return;
      const { locationX, locationY } = event.nativeEvent;
      point.current = {
        x: locationX / size.width, y: 1 - locationY / size.height, active: true,
        stroke: point.current.stroke + (start ? 1 : 0),
      };
      wipe.value = point.current;
    };
    const release = () => {
      point.current = { ...point.current, active: false };
      wipe.value = point.current;
      scheduleDismiss(SPLASH_CONFIG.timing.idleAfterWipeMs);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !closing.current,
      onPanResponderGrant: event => {
        clearTimeout(timer.current);
        hapticImpactLight();
        move(event, true);
      },
      onPanResponderMove: event => move(event, false),
      onPanResponderRelease: release,
      onPanResponderTerminate: release,
    });
  }, [scheduleDismiss, size, wipe]);

  const content = (
    <View style={styles.clip} pointerEvents={leaving ? "none" : "box-none"}>
      <Animated.View ref={container} style={[styles.root, { backgroundColor: splashFirstFrame(colors), opacity, transform: [{ scale }] }]}
        pointerEvents={leaving ? "none" : "auto"} accessibilityViewIsModal={!backdrop && !leaving}
        accessibilityElementsHidden={backdrop || leaving} importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
        onLayout={({ nativeEvent: { layout: { width, height } } }) => {
          setSize(current => current.width === width && current.height === height ? current : { width, height });
        }}>
        {size.width > 0 && size.height > 0 && <SplashScene {...size} reduced={reduced} wipe={wipe} colors={colors} pureJellyfish={backdrop} />}
        {!backdrop && <>
        <View style={[StyleSheet.absoluteFill, Platform.OS === "web" && styles.webTouch]} {...pan.panHandlers} />
        <SafeAreaView pointerEvents={leaving ? "none" : "box-none"} style={styles.hud}>
          <View pointerEvents={leaving ? "none" : "box-none"} style={styles.hudRow}>
            <Text style={styles.status}>{ready || preview ? "小家已就绪" : "正在加载小家"}</Text>
            <Pressable accessibilityRole="button" disabled={leaving || (!preview && !ready)} onPress={dismiss}
              style={({ pressed }) => [styles.enter, { opacity: !preview && !ready ? 0.45 : pressed ? 0.78 : 1 }]}>
              <Text style={styles.enterText}>{preview ? "关闭预览" : "进入 ↗"}</Text>
            </Pressable>
          </View>
        </SafeAreaView>
        </>}
      </Animated.View>
    </View>
  );

  return preview ? <Modal visible transparent animationType="none" onRequestClose={dismiss}>{content}</Modal> : content;
}

const webTouch: ViewStyle & { touchAction: "none" } = { touchAction: "none" };
const styles = StyleSheet.create({
  clip: { ...StyleSheet.absoluteFill, zIndex: 999, overflow: "hidden" },
  root: { ...StyleSheet.absoluteFill },
  webTouch,
  hud: { position: "absolute", left: 0, right: 0, bottom: 0 },
  hudRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 22, paddingBottom: 24 },
  status: { color: "rgba(255,255,255,0.92)", fontSize: 13, letterSpacing: 0.4 },
  enter: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.14)" },
  enterText: { color: "rgba(255,255,255,0.96)", fontSize: 13, fontWeight: "600" },
});
