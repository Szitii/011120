import React, { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { CHROME, RADIUS } from "../theme/layoutTokens";

export function BottomSheet({
  visible,
  title,
  badge,
  glass = false,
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
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const Backdrop = avoidKeyboard && Platform.OS === "ios" ? KeyboardAvoidingView : View;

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

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: ui.scrim }]}>
        <Backdrop behavior={Backdrop === KeyboardAvoidingView ? "padding" : undefined}
          style={[styles.backdrop, avoidKeyboard && keyboardInset > 0 ? { paddingBottom: keyboardInset } : undefined]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
          <View accessibilityViewIsModal
            style={[styles.panel, { backgroundColor: glass ? skin.chatBubbles.aiFill : ui.background[0], borderColor: skin.colors.border }]}>
            {glass && <LiquidGlassSurface glass blur={Platform.OS !== "android"} borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />}
            <View style={[styles.handle, { backgroundColor: skin.colors.border }]} />
            {title && (
              <View style={styles.header}>
                <Text accessibilityRole="header" style={[styles.title, { color: skin.colors.ink }]}>{title}</Text>
                {badge && (
                  <Text style={[styles.badge, { color: skin.colors.inkSub, backgroundColor: skin.colors.surface }]}>{badge}</Text>
                )}
              </View>
            )}
            <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {children}
            </ScrollView>
            <View style={[styles.footer, actions ? styles.footerWithActions : undefined]}>
              {actions && <View style={styles.actions}>{actions}</View>}
              <Pressable accessibilityRole="button" accessibilityLabel="关闭弹层" onPress={onClose} style={styles.close}>
                <Text style={[styles.closeLabel, { color: skin.colors.ink }]}>关闭</Text>
              </Pressable>
            </View>
          </View>
        </Backdrop>
      </SafeAreaView>
    </Modal>
  );
}

const createStyles = () => StyleSheet.create({
  safe: { flex: 1 },
  backdrop: { flex: 1, justifyContent: "flex-end", paddingTop: CHROME.screenInset },
  panel: { borderTopLeftRadius: RADIUS.roomFrame, borderTopRightRadius: RADIUS.roomFrame, borderTopWidth: 1,
    maxHeight: "100%", flexShrink: 1, paddingHorizontal: CHROME.screenInset, paddingTop: CHROME.screenInset },
  body: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  handle: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 14 },
  header: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 12 },
  title: { fontSize: 17, fontWeight: "700", flexShrink: 1 },
  footer: { flexShrink: 0 },
  footerWithActions: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  actions: { flex: 1, minWidth: 0 },
  close: { minHeight: 44, justifyContent: "center", alignSelf: "flex-end", paddingHorizontal: 12 },
  closeLabel: { fontSize: 14 },
  badge: { maxWidth: "100%", fontSize: 10.5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.pill, overflow: "hidden" },
});
