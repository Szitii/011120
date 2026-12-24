import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { Modal } from "./AppModal";
import { Pressable } from "./TouchTarget";
import { LinearGradient } from "expo-linear-gradient";
import { useSkin } from "../theme/SkinProvider";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { RADIUS } from "../theme/layoutTokens";
import { hapticImpactLight } from "../utils/haptics";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";

const CLEAR = "rgba(220,232,255,0)";
const SILVER = "rgba(242,248,255,0.7)";
const NO_TOUCH_SCROLL = Platform.OS === "web" ? ({ touchAction: "none" } as ViewStyle) : undefined;

export function ProfileIdentityMotion({ name, identity, onSwitchIdentity, children }: {
  name: string; identity: string; onSwitchIdentity?: () => void; children: ReactNode;
}) {
  const { skin, ui } = useSkin();
  const capsuleRim = skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.86)";
  const reduced = useReducedMotion();
  const [opened, setOpened] = useState(false);
  const pull = useRef(new Animated.Value(0)).current;
  const x = useRef(new Animated.Value(0)).current;
  const y = useRef(new Animated.Value(0)).current;
  const pullGesture = useMemo(() => {
    const release = () => animateWithMotion(pull, 0, "gentle", false).start();
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => !reduced && g.dy > 12 && g.dy > Math.abs(g.dx) * 1.4,
      onPanResponderGrant: () => pull.stopAnimation(),
      onPanResponderMove: (_, g) => pull.setValue(Math.min(1, Math.max(0, g.dy / 85))),
      onPanResponderRelease: release,
      onPanResponderTerminate: release,
    });
  }, [pull, reduced]);
  const tiltGesture = useMemo(() => {
    const release = () => {
      hapticImpactLight();
      Animated.parallel([animateWithMotion(x, 0, "gentle", false), animateWithMotion(y, 0, "gentle", false)]).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => !reduced && Math.hypot(g.dx, g.dy) > 5,
      onPanResponderGrant: () => { x.stopAnimation(); y.stopAnimation(); },
      onPanResponderMove: (_, g) => {
        x.setValue(Math.max(-1, Math.min(1, -g.dy / 75)));
        y.setValue(Math.max(-1, Math.min(1, g.dx / 75)));
      },
      onPanResponderRelease: release,
      onPanResponderTerminate: release,
    });
  }, [reduced, x, y]);
  const lift = pull.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12], extrapolate: "clamp" });
  const degrees = (axis: Animated.Value) => axis.interpolate({ inputRange: [-1, 1], outputRange: ["-16deg", "16deg"], extrapolate: "clamp" });
  const sweep = y.interpolate({ inputRange: [-1, 1], outputRange: [-115, 115], extrapolate: "clamp" });
  function open() {
    pull.stopAnimation();
    pull.setValue(0);
    x.setValue(0);
    y.setValue(0);
    hapticImpactLight();
    setOpened(true);
  }

  return <>
    <View style={[styles.hero, reduced ? undefined : NO_TOUCH_SCROLL]} {...pullGesture.panHandlers}>
      {!reduced && <Animated.View pointerEvents="none" style={[styles.curtain, { opacity: pull, transform: [
        { translateY: pull.interpolate({ inputRange: [0, 1], outputRange: [-38, 8] }) },
        { scaleY: pull.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) },
      ] }]}>
        <LinearGradient colors={[CLEAR, ui.iceBlue, SILVER, CLEAR]} style={StyleSheet.absoluteFill} />
      </Animated.View>}
      <View style={styles.identityTrigger}>
        <View style={styles.avatarAnchor}>
          <Pressable accessibilityRole="button" accessibilityLabel={`查看 ${name} 的身份铭牌`} onPress={open} onLongPress={open}>
            <Animated.View style={!reduced && { transform: [{ scale: lift }] }}>
              {!reduced && <Animated.View pointerEvents="none" style={[styles.ring, { opacity: pull, borderColor: SILVER }]} />}
              {children}
            </Animated.View>
          </Pressable>
          {onSwitchIdentity && (
            <PressableScale
              variant="capsule"
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel="切换社区身份"
              onPress={onSwitchIdentity}
              style={[styles.switchBtn, { borderColor: capsuleRim }]}
              contentStyle={styles.switchBtnInner}
            >
              <LiquidGlassSurface glass variant="capsule" borderRadius={17} style={StyleSheet.absoluteFill} />
              <Ionicons name="swap-horizontal" size={17} color={ui.ink} />
            </PressableScale>
          )}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`查看 ${name} 的身份铭牌`} onPress={open} onLongPress={open}>
          <Text accessibilityRole="header" style={[styles.name, { color: ui.ink }]}>{name}</Text>
        </Pressable>
      </View>
    </View>
    {opened && <Modal visible transparent animationType={reduced ? "none" : "fade"} onRequestClose={() => setOpened(false)}>
      <View style={[styles.overlay, { backgroundColor: ui.scrim }]} accessibilityViewIsModal>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="关闭身份铭牌" onPress={() => setOpened(false)} />
        <Animated.View {...tiltGesture.panHandlers} style={[styles.plate, NO_TOUCH_SCROLL,
          !reduced && { transform: [{ perspective: 820 }, { rotateX: degrees(x) }, { rotateY: degrees(y) }] }]}>
          <LiquidGlassSurface glass variant="popover" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
          {!reduced && <View pointerEvents="none" style={styles.clipped}>
            <Animated.View style={[styles.beam, { transform: [{ translateX: sweep }, { rotate: "-24deg" }] }]}>
              <LinearGradient colors={[CLEAR, SILVER, CLEAR]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
          </View>}
          {children}
          <Text style={[styles.name, { color: ui.ink }]}>{name}</Text>
          <Text style={{ color: ui.muted }}>{identity}</Text>
          <PressableScale haptic="selection" accessibilityRole="button" onPress={() => setOpened(false)}
            style={styles.transparent}><Text style={{ color: ui.accentInk }}>收起</Text></PressableScale>
        </Animated.View>
      </View>
    </Modal>}
  </>;
}

const styles = StyleSheet.create({
  identityTrigger: { backgroundColor: "transparent", alignItems: "center", gap: 7 },
  avatarAnchor: { position: "relative", alignItems: "center", justifyContent: "center" },
  switchBtn: { position: "absolute", right: -44, top: 12, width: 34, height: 34, borderRadius: 17, borderWidth: 0.5, overflow: "hidden", backgroundColor: "transparent" },
  switchBtnInner: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  transparent: { backgroundColor: "transparent" },
  hero: { alignItems: "center", justifyContent: "center", width: "100%", backgroundColor: "transparent" },
  curtain: { position: "absolute", top: -18, width: "100%", height: 136, borderRadius: RADIUS.cardOuter, overflow: "hidden" },
  ring: { ...StyleSheet.absoluteFill, margin: -4, borderRadius: RADIUS.chip, borderWidth: 2 },
  overlay: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  plate: { alignItems: "center", width: "100%", maxWidth: 300, padding: 24, gap: 12, borderRadius: RADIUS.cardOuter, backgroundColor: "transparent" },
  clipped: { ...StyleSheet.absoluteFill, alignItems: "center", overflow: "hidden", borderRadius: RADIUS.cardOuter },
  beam: { position: "absolute", top: -40, bottom: -40, width: 90 },
  name: { fontSize: 21, fontWeight: "700", textAlign: "center" },
});
