import React, { useEffect, useRef, useState } from "react";
import { Animated, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { AmbientBackdrop } from "./AmbientBackdrop";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { useModalDepthRegistration } from "../state/modalDepth";
import { hapticSoft, hapticSelection } from "../utils/haptics";

const settledSpring = {
  stiffness: 320, damping: 36, mass: 1, overshootClamping: true, useNativeDriver: true,
};

type SheetDismiss = (after?: () => void) => void;

export function BottomSheet({
  visible,
  title,
  badge,
  glass = true,
  grouped = false,
  settled = false,
  onViewport,
  avoidKeyboard = false,
  onClose,
  onDismiss,
  actions,
  children,
}: {
  visible: boolean;
  title?: string;
  badge?: string;
  glass?: boolean;
  grouped?: boolean;
  settled?: boolean;
  onViewport?: (viewport: { offset: number; height: number }) => void;
  avoidKeyboard?: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode | ((dismiss: SheetDismiss) => React.ReactNode);
}) {
  const { skin, ui, typography } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const [keyboardInset, setKeyboardInset] = useState(0);
  const slideProgress = useRef(new Animated.Value(0)).current;
  const dragY = useRef(new Animated.Value(0)).current;
  const Backdrop = avoidKeyboard && Platform.OS === "ios" ? KeyboardAvoidingView : View;
  useModalDepthRegistration(visible);

  const closing = useRef(false);
  const pending = useRef<(() => void) | undefined>(undefined);
  const afterDismiss = () => {
    const action = pending.current;
    pending.current = undefined;
    action?.();
  };
  const dismiss: SheetDismiss = after => {
    if (closing.current) return;
    const finish = () => {
      pending.current = after;
      onClose();
      if (Platform.OS !== "ios") afterDismiss();
    };
    if (!settled) return finish();
    closing.current = true;
    if (after) hapticSelection();
    else hapticSoft();
    if (reducedMotion) return finish();
    Animated.spring(slideProgress, { ...settledSpring, toValue: 0 }).start(({ finished }) => {
      if (finished) finish();
    });
  };
  const close = () => dismiss();
  const resetDrag = () => {
    if (settled && reducedMotion) return dragY.setValue(0);
    Animated.spring(dragY, {
      ...(settled ? settledSpring : { tension: 220, friction: 22, useNativeDriver: Platform.OS !== "web" }),
      toValue: 0,
    }).start();
  };
  const gestures = useRef({ close, resetDrag, settled, reducedMotion });
  gestures.current = { close, resetDrag, settled, reducedMotion };
  const grabberPan = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => {
      const { settled, reducedMotion } = gestures.current;
      if (!settled || !reducedMotion) dragY.setValue(Math.max(0, g.dy));
    },
    onPanResponderRelease: (_, g) => {
      if (g.dy > 64 || g.vy > 0.8) {
        if (!gestures.current.settled) dragY.setValue(0);
        gestures.current.close();
      } else gestures.current.resetDrag();
    },
    onPanResponderTerminate: () => gestures.current.resetDrag(),
  }), [dragY]);

  useEffect(() => {
    if (!visible) return;
    closing.current = false;
    hapticSoft();
    dragY.setValue(0);
    slideProgress.setValue(0);
    const entrance = settled && !reducedMotion
      ? Animated.spring(slideProgress, { ...settledSpring, toValue: 1 })
      : animateWithMotion(slideProgress, 1, "smooth", reducedMotion);
    entrance.start();
    return () => slideProgress.stopAnimation();
  }, [visible, dragY, slideProgress, reducedMotion, settled]);

  useEffect(() => {
    setKeyboardInset(0);
    if (!visible || !avoidKeyboard || Platform.OS !== "web" || typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const editing = document.activeElement?.matches("input, textarea, [contenteditable=true]");
      const overlap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      if (viewport.scale !== 1) setKeyboardInset(0);
      else if (editing || overlap === 0) setKeyboardInset(overlap);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      window.removeEventListener("resize", update);
    };
  }, [visible, avoidKeyboard]);

  const translateY = reducedMotion ? 0 : slideProgress.interpolate({ inputRange: [0, 1], outputRange: [36, 0] });

  return (
    <Modal visible={visible} transparent animationType={reducedMotion && !settled ? "fade" : "none"}
      onRequestClose={close} onDismiss={() => { afterDismiss(); onDismiss?.(); }}>
      <SafeAreaView style={[styles.safe, { backgroundColor: ui.scrim }]}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ui.scrim, opacity: 0.38 }]} />
        <Backdrop
          behavior={Backdrop === KeyboardAvoidingView ? "padding" : undefined}
          style={[styles.backdrop, avoidKeyboard && keyboardInset > 0 ? { paddingBottom: keyboardInset } : undefined]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} />
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.panel,
              {
                backgroundColor: grouped ? ui.background[2] : ui.background[0],
                borderColor: skin.colors.border,
                borderTopWidth: glass ? 0 : StyleSheet.hairlineWidth,
                opacity: slideProgress,
                transform: [{ translateY: Animated.add(translateY, dragY) }],
              },
            ]}
          >
            {glass ? (
              <LiquidGlassSurface
                glass
                silverRim={settled}
                variant={grouped ? "chrome" : "sheet"}
                borderRadius={RADIUS.cardOuter}
                style={StyleSheet.absoluteFill}
              />
            ) : <AmbientBackdrop />}
            <View {...grabberPan.panHandlers} style={styles.grabberZone}>
              <View style={[styles.handle, { backgroundColor: skin.colors.border }]} />
              <View style={styles.header}>
                <View style={styles.headerTitleWrap}>
                  {title ? (
                    <Text accessibilityRole="header" style={[typography.title, styles.title, { color: skin.colors.ink }]}>{title}</Text>
                  ) : null}
                  {badge ? (
                    <Text style={[typography.micro, styles.badge, { color: skin.colors.inkSub, backgroundColor: skin.colors.surface }]}>{badge}</Text>
                  ) : null}
                </View>
                <PressableScale
                  hitSlop={settled ? 6 : undefined}
                  haptic={settled ? "none" : "selection"}
                  accessibilityRole="button"
                  accessibilityLabel="关闭弹层"
                  onPress={close}
                  style={[
                    styles.closeCircle,
                    { borderColor: skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.86)" },
                  ]}
                  contentStyle={styles.closeCircleInner}
                >
                  <LiquidGlassSurface glass variant="capsule" borderRadius={17} style={StyleSheet.absoluteFill} />
                  <Ionicons name="close" size={17} color={skin.colors.ink} />
                </PressableScale>
              </View>
            </View>
            <ScrollView style={styles.body}
              onLayout={onViewport && (event => onViewport({ offset: 0, height: event.nativeEvent.layout.height }))}
              onScroll={onViewport && (({ nativeEvent }) => onViewport({
                offset: nativeEvent.contentOffset.y, height: nativeEvent.layoutMeasurement.height,
              }))} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {typeof children === "function" ? children(dismiss) : children}
            </ScrollView>
            {actions ? (
              <View style={[styles.footer, styles.footerWithActions]}>
                <View style={styles.actions}>{actions}</View>
              </View>
            ) : <View style={{ height: 12 }} />}
          </Animated.View>
        </Backdrop>
      </SafeAreaView>
    </Modal>
  );
}

const createStyles = () => StyleSheet.create({
  safe: { flex: 1 },
  backdrop: { flex: 1, justifyContent: "flex-end", paddingTop: CHROME.screenInset },
  panel: {
    borderTopLeftRadius: RADIUS.cardOuter,
    borderTopRightRadius: RADIUS.cardOuter,
    maxHeight: "100%",
    flexShrink: 1,
    paddingHorizontal: CHROME.screenInset,
    paddingTop: CHROME.screenInset,
    overflow: "hidden",
  },
  body: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  grabberZone: { width: "100%" },
  handle: { width: 38, height: 4, borderRadius: RADIUS.micro, alignSelf: "center", marginBottom: 10 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 },
  headerTitleWrap: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, minWidth: 0 },
  title: { flexShrink: 1 },
  closeCircle: { width: 34, height: 34, borderRadius: 17, borderWidth: 0.5, overflow: "hidden" },
  closeCircleInner: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  footer: { flexShrink: 0 },
  footerWithActions: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 10 },
  actions: { flex: 1, minWidth: 0 },
  badge: { maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.chip, overflow: "hidden" },
});
