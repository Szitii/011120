import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated, Easing, Modal, PanResponder, Platform, Pressable, SafeAreaView, StyleSheet, Text, View,
  type GestureResponderEvent, type ViewStyle,
} from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSkin } from "../../theme/SkinProvider";
import { useReducedMotion } from "../../theme/motionTokens";
import { hapticImpactLight } from "../../utils/haptics";
import { SplashScene } from "./SplashScene";
import { SPLASH_CONFIG, splashColors } from "./splashConfig";
import { NO_WIPE, type WipePoint } from "./splashMotion";

export interface DreamcoreGlassSplashProps {
  ready?: boolean;
  preview?: boolean;
  onDismiss: () => void;
}

export function DreamcoreGlassSplash({ ready = false, preview = false, onDismiss }: DreamcoreGlassSplashProps) {
  const reduced = useReducedMotion(true);
  const { skin, skinPreference, isDynamicSkin } = useSkin();
  const tint = isDynamicSkin || skinPreference !== "default" ? skin.background : undefined;
  const colors = useMemo(() => splashColors(tint), [tint]);
  const backgroundColor = `rgb(${colors.mid.map(channel => Math.round(channel * 255)).join(",")})`;
  const wipe = useSharedValue<WipePoint>(NO_WIPE);
  const point = useRef(NO_WIPE);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fade = useRef(new Animated.Value(1)).current;

  const dismiss = useCallback(() => {
    if (closing.current || (!preview && !ready)) return;
    closing.current = true;
    clearTimeout(timer.current);
    setLeaving(true);
  }, [preview, ready]);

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
    const exit = Animated.timing(fade, {
      toValue: 0,
      duration: reduced ? SPLASH_CONFIG.timing.reducedFadeOutMs : SPLASH_CONFIG.timing.fadeOutMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    exit.start(({ finished }) => { if (finished) onDismiss(); });
    return () => exit.stop();
  }, [fade, leaving, onDismiss, reduced]);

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
    <Animated.View style={[styles.root, { opacity: fade, backgroundColor }]} accessibilityViewIsModal
      onLayout={({ nativeEvent: { layout: { width, height } } }) => {
        setSize(current => current.width === width && current.height === height ? current : { width, height });
      }}>
      {size.width > 0 && size.height > 0 && <SplashScene {...size} reduced={reduced} wipe={wipe} colors={colors} />}
      <View style={[StyleSheet.absoluteFill, Platform.OS === "web" && styles.webTouch]} {...pan.panHandlers} />
      <SafeAreaView pointerEvents="box-none" style={styles.hud}>
        <View pointerEvents="box-none" style={styles.hudRow}>
          <Text style={styles.status}>{ready || preview ? "小家已就绪" : "正在加载小家"}</Text>
          <Pressable accessibilityRole="button" disabled={!preview && !ready} onPress={dismiss}
            style={({ pressed }) => [styles.enter, { opacity: !preview && !ready ? 0.45 : pressed ? 0.78 : 1 }]}>
            <Text style={styles.enterText}>{preview ? "关闭预览" : "进入 ↗"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Animated.View>
  );

  return preview ? <Modal visible transparent animationType="none" onRequestClose={dismiss}>{content}</Modal> : content;
}

const webTouch: ViewStyle & { touchAction: "none" } = { touchAction: "none" };
const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 999 },
  webTouch,
  hud: { position: "absolute", left: 0, right: 0, bottom: 0 },
  hudRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 22, paddingBottom: 24 },
  status: { color: "rgba(255,255,255,0.92)", fontSize: 13, letterSpacing: 0.4 },
  enter: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.14)" },
  enterText: { color: "rgba(255,255,255,0.96)", fontSize: 13, fontWeight: "600" },
});
