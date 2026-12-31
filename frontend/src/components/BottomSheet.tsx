import React, { useEffect, useRef, useState } from "react";
import { Animated, KeyboardAvoidingView, PanResponder, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "./SafeArea";
import { Modal } from "./AppModal";
import { Pressable } from "./TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { AmbientBackdrop } from "./AmbientBackdrop";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { motionTokens, MOTION_SPRING, resistedDrag, animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { createSheetDismissController } from "./sheetDismiss";
import { useModalDepthRegistration } from "../state/modalDepth";
import { hapticSoft, hapticSelection } from "../utils/haptics";

const { settledSpring } = motionTokens;

type SheetDismiss = (after?: () => void) => void;

export function BottomSheet({
  visible,
  title,
  badge,
  overlay,
  headerContent,
  glass = true,
  grouped = false,
  settled = false,
  onViewport,
  avoidKeyboard = false,
  onClose,
  onDismiss,
  onShow,
  actions,
  children,
}: {
  visible: boolean;
  title?: string;
  badge?: string;
  overlay?: React.ReactNode;
  headerContent?: React.ReactNode;
  glass?: boolean;
  grouped?: boolean;
  settled?: boolean;
  onViewport?: (viewport: { offset: number; height: number }) => void;
  avoidKeyboard?: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  onShow?: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode | ((dismiss: SheetDismiss) => React.ReactNode);
}) {
  const { skin, ui, typography } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const [keyboardInset, setKeyboardInset] = useState(0);
  const slideProgress = useRef(new Animated.Value(0)).current;
  const dragY = useRef(new Animated.Value(0)).current;
  const Backdrop = avoidKeyboard && Platform.OS !== "web" ? KeyboardAvoidingView : View;
  useModalDepthRegistration(visible);

  const dismissCtrlRef = useRef<ReturnType<typeof createSheetDismissController> | undefined>(undefined);
  const dismissDeps = useRef({ onClose, settled, reducedMotion, slideProgress, dragY });
  dismissDeps.current = { onClose, settled, reducedMotion, slideProgress, dragY };
  if (!dismissCtrlRef.current) {
    dismissCtrlRef.current = createSheetDismissController({
      isIOS: Platform.OS === "ios",
      onClose: () => dismissDeps.current.onClose(),
      runCloseAnimation: done => {
        const deps = dismissDeps.current;
        if (!deps.settled || deps.reducedMotion) {
          done(true);
          return;
        }
        Animated.spring(deps.slideProgress, { ...settledSpring, toValue: 0 }).start(({ finished }) => {
          if (!finished) {
            deps.dragY.setValue(0);
            deps.slideProgress.setValue(1);
          }
          done(finished);
        });
      },
    });
  }
  const afterDismiss = () => dismissCtrlRef.current?.afterDismiss();
  const dismiss: SheetDismiss = after => {
    if (dismissCtrlRef.current?.isClosing()) return;
    if (settled) {
      if (after) hapticSelection();
      else hapticSoft();
    }
    dismissCtrlRef.current?.dismiss(after);
  };
  const close = () => dismiss();
  const resetDrag = () => {
    if (reducedMotion) return dragY.setValue(0);
    Animated.spring(dragY, {
      ...(settled ? settledSpring : MOTION_SPRING.smooth),
      toValue: 0,
    }).start();
  };
  const gestures = useRef({ close, resetDrag, settled, reducedMotion });
  gestures.current = { close, resetDrag, settled, reducedMotion };
  const grabberPan = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderGrant: () => dragY.stopAnimation(),
    onPanResponderMove: (_, g) => {
      const { reducedMotion } = gestures.current;
      if (!reducedMotion) dragY.setValue(resistedDrag(g.dy));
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
    dismissCtrlRef.current?.reset();
    hapticSoft();
    dragY.setValue(0);
    slideProgress.setValue(0);
    const entrance = settled && !reducedMotion
      ? Animated.spring(slideProgress, { ...settledSpring, toValue: 1 })
      : animateWithMotion(slideProgress, 1, "smooth", reducedMotion);
    entrance.start();
    return () => {
      // iOS still owes onDismiss after the visible effect cleans up.
      dismissCtrlRef.current?.cancelAnimation();
      slideProgress.stopAnimation();
    };
  }, [visible, dragY, slideProgress, reducedMotion, settled]);

  useEffect(() => {
    setKeyboardInset(0);
    if (!visible || !avoidKeyboard || Platform.OS !== "web" || typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const editing = document.activeElement?.matches("input, textarea, [contenteditable=true]");
      // The sheet is as high as this; an iPhone counts its keyboard, or a part of it, out of innerHeight already.
      const overlap = Math.max(0, document.documentElement.clientHeight - viewport.height - viewport.offsetTop);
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

  // The sheet became lower: the field being typed in may be out of what is left of it.
  useEffect(() => {
    if (Platform.OS === "web" && keyboardInset > 0) document.activeElement?.scrollIntoView({ block: "nearest" });
  }, [keyboardInset]);

  const translateY = reducedMotion ? 0 : slideProgress.interpolate({ inputRange: [0, 1], outputRange: [36, 0] });

  return (
    <Modal visible={visible} transparent animationType={reducedMotion && !settled ? "fade" : "none"}
      onRequestClose={close} onShow={onShow} onDismiss={() => { afterDismiss(); onDismiss?.(); }}>
      <SafeAreaView style={styles.safe}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ui.scrim, opacity: slideProgress }]} />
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
                backgroundColor: glass ? "transparent" : grouped ? ui.background[2] : ui.background[0],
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
                variant="sheet"
                borderRadius={RADIUS.cardOuter}
                style={StyleSheet.absoluteFill}
              />
            ) : <AmbientBackdrop />}
            <View {...grabberPan.panHandlers} style={styles.grabberZone}>
              <View style={[styles.handle, { backgroundColor: skin.colors.border }]} />
              <View style={styles.header}>
                <View style={styles.headerTitleWrap}>
                  {headerContent}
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
        {overlay}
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
