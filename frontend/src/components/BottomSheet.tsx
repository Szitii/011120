import React, { useEffect, useRef, useState } from "react";
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { AmbientBackdrop } from "./AmbientBackdrop";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { useModalDepthRegistration } from "../state/modalDepth";
import { hapticSoft } from "../utils/haptics";

export function BottomSheet({
  visible,
  title,
  badge,
  glass = true,
  avoidKeyboard = false,
  onClose,
  actions,
  children,
}: {
  visible: boolean;
  title?: string;
  badge?: string;
  glass?: boolean;
  avoidKeyboard?: boolean;
  onClose: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { skin, ui, typography } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const [keyboardInset, setKeyboardInset] = useState(0);
  const slideProgress = useRef(new Animated.Value(0)).current;
  const Backdrop = avoidKeyboard && Platform.OS === "ios" ? KeyboardAvoidingView : View;
  useModalDepthRegistration(visible);

  useEffect(() => {
    if (!visible) return;
    hapticSoft();
    slideProgress.setValue(0);
    animateWithMotion(slideProgress, 1, "smooth", reducedMotion).start();
  }, [visible, slideProgress, reducedMotion]);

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
    <Modal visible={visible} transparent animationType={reducedMotion ? "fade" : "none"} onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: ui.scrim }]}>
        <Backdrop
          behavior={Backdrop === KeyboardAvoidingView ? "padding" : undefined}
          style={[styles.backdrop, avoidKeyboard && keyboardInset > 0 ? { paddingBottom: keyboardInset } : undefined]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.panel,
              {
                backgroundColor: glass ? "transparent" : ui.background[0],
                borderColor: skin.colors.border,
                borderTopWidth: glass ? 0 : StyleSheet.hairlineWidth,
                opacity: slideProgress,
                transform: [{ translateY }],
              },
            ]}
          >
            {glass ? (
              <LiquidGlassSurface
                glass
                variant="sheet"
                borderRadius={RADIUS.cardOuter}
                style={StyleSheet.absoluteFill}
              />
            ) : <AmbientBackdrop />}
            <View style={[styles.handle, { backgroundColor: skin.colors.border }]} />
            {title && (
              <View style={styles.header}>
                <Text accessibilityRole="header" style={[typography.title, styles.title, { color: skin.colors.ink }]}>{title}</Text>
                {badge && (
                  <Text style={[typography.micro, styles.badge, { color: skin.colors.inkSub, backgroundColor: skin.colors.surface }]}>{badge}</Text>
                )}
              </View>
            )}
            <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {children}
            </ScrollView>
            <View style={[styles.footer, actions ? styles.footerWithActions : undefined]}>
              {actions && <View style={styles.actions}>{actions}</View>}
              <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="关闭弹层" onPress={onClose} style={styles.close}>
                <Text style={[typography.caption, styles.closeLabel, { color: skin.colors.ink }]}>关闭</Text>
              </PressableScale>
            </View>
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
  handle: { width: 38, height: 4, borderRadius: RADIUS.micro, alignSelf: "center", marginBottom: 14 },
  header: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 12 },
  title: { flexShrink: 1 },
  footer: { flexShrink: 0 },
  footerWithActions: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  actions: { flex: 1, minWidth: 0 },
  close: { minHeight: 44, justifyContent: "center", alignSelf: "flex-end", paddingHorizontal: 12 },
  closeLabel: { fontWeight: "600" },
  badge: { maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.chip, overflow: "hidden" },
});
