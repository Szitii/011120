import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import Ionicons from "@expo/vector-icons/Ionicons";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { Pressable } from "../components/TouchTarget";
import { opticalIcon } from "../components/optical-icon";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";
import type { resolveChatThemeStyles } from "../theme/chatThemes";

export type ChatThemeStyles = ReturnType<typeof resolveChatThemeStyles>;
export const INPUT_RADIUS = 22;
export const INPUT_MIN_HEIGHT = 44;
export const INPUT_MAX_HEIGHT = 108;
const COMPOSER_TOOL_SIZE = 44;
const COMPOSER_TOOL_GAP = 6;
export const COMPOSER_TOOL_STEP = COMPOSER_TOOL_SIZE + COMPOSER_TOOL_GAP;
const BUBBLE_INSET = 14;
export const CHAT_BUBBLE_WIDTH_FRACTION = 0.72;
export const CHAT_HEADER_HEIGHT = 54;
const CHAT_HEADER_BUTTON = 38;
const CHAT_HEADER_FADE = 40;

function withAlpha(color: string, alpha: number): string {
  const hex = /^#([a-f0-9]{6})$/i.exec(color)?.[1];
  if (!hex) return alpha === 0 ? "transparent" : color;
  const value = Number.parseInt(hex, 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})`;
}

export function ChatBackdrop({ theme }: { theme: ChatThemeStyles }) {
  const styles = useThemedStyles(chatStyles);
  return <>
      <AmbientBackdrop colors={theme.background} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.orbLayer]}>
        <ExpoImage source={{ uri: theme.orbs[0] }} cachePolicy="memory" contentFit="contain" style={styles.orbTopLeft} />
        <ExpoImage source={{ uri: theme.orbs[1] }} cachePolicy="memory" contentFit="contain" style={styles.orbMidRight} />
        <ExpoImage source={{ uri: theme.orbs[2] }} cachePolicy="memory" contentFit="contain" style={styles.orbBottomLeft} />
      </View>
  </>;
}

export function ChatHeaderFade({ theme, top }: { theme: ChatThemeStyles; top: number }) {
  const styles = useThemedStyles(chatStyles);
  const headerBottom = top + CHAT_HEADER_HEIGHT;
  return (
      <View pointerEvents="none" style={[styles.headerFeather, { top: -top, height: headerBottom + CHAT_HEADER_FADE }]}>
        <LinearGradient
          colors={[theme.background[0], theme.background[0], withAlpha(theme.background[0], 0)]}
          locations={[0, headerBottom / (headerBottom + CHAT_HEADER_FADE), 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>
  );
}

export function ChatHeader({ label, onBack, onMore, disabled, children }: {
  label: string; onBack: () => void; onMore?: () => void; disabled?: boolean; children: ReactNode;
}) {
  const { ui, skin } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const styles = useThemedStyles(chatStyles);
  return (
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [styles.backCircle, { zIndex: 2 }, pressed && { opacity: 0.78 }]}
          accessibilityRole="button"
          accessibilityLabel={label}
        >
          <LiquidGlassSurface glass tint={glassTint} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={20} style={opticalIcon("chevron-back", 20)} color={ui.ink} />
        </Pressable>

        <View pointerEvents="box-none" style={styles.titleCenterOverlay}>
          {children}
        </View>

        {onMore ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="聊天设置"
            style={({ pressed }) => [styles.backCircle, { zIndex: 2 }, pressed && { opacity: 0.78 }]}
            disabled={disabled}
            onPress={onMore}
          >
            <LiquidGlassSurface glass tint={glassTint} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="ellipsis-horizontal" size={19} color={ui.ink} />
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>
  );
}

export function ChatInputPill({ children, focused, expanded = false }: { children: ReactNode; focused: boolean; expanded?: boolean }) {
  const { skin } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const styles = useThemedStyles(chatStyles);
  return (
    <View style={[styles.inputPill, expanded && styles.inputPillExpanded]}>
      {!expanded && <>
        <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={INPUT_RADIUS} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.inputSheen, focused && styles.inputSheenFocused]} />
      </>}
      {children}
    </View>
  );
}

export const chatStyles = (ui: UiPalette) => StyleSheet.create({
  orbLayer: { overflow: "hidden" },
  orbTopLeft: { position: "absolute", top: -110, left: -90, width: 380, height: 380 },
  orbMidRight: { position: "absolute", top: "24%", right: -120, width: 420, height: 420 },
  orbBottomLeft: { position: "absolute", bottom: -100, left: -80, width: 360, height: 360 },
  headerFeather: { position: "absolute", left: 0, right: 0, zIndex: 10 },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: "transparent",
  },
  backCircle: {
    width: CHAT_HEADER_BUTTON,
    height: CHAT_HEADER_BUTTON,
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  headerSpacer: { width: CHAT_HEADER_BUTTON },
  titleCenterOverlay: {
    position: "absolute",
    top: 6,
    bottom: 10,
    left: 0,
    right: 0,
    paddingHorizontal: CHROME.screenInset + CHAT_HEADER_BUTTON + 4,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  titleBlock: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, maxWidth: "100%",
    minHeight: 44, paddingHorizontal: 4, paddingVertical: 2, backgroundColor: "transparent" },
  titleCopy: { flexShrink: 1, minWidth: 0 },
  titleText: { fontSize: 16, fontWeight: "600", color: ui.ink },
  identityText: { fontSize: 11, lineHeight: 13, color: ui.muted, textAlign: "center" },
  highlightedMessage: { backgroundColor: ui.accentWash, borderRadius: RADIUS.bubble },
  listContent: { paddingHorizontal: CHROME.screenInset, paddingTop: 26, paddingBottom: 88, gap: 0 },
  msgRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 12 },
  msgRowGrouped: { marginBottom: 5 },
  msgRowMine: { flexDirection: "row-reverse" },
  bubbleWrap: { flexShrink: 1, minWidth: 0 },
  bubbleWrapMine: { alignItems: "flex-end" },
  senderLabel: { fontSize: 11, color: ui.muted, marginBottom: 3, marginLeft: 4 },
  bubble: {
    paddingHorizontal: BUBBLE_INSET,
    paddingVertical: 10,
    borderRadius: RADIUS.bubble,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  emojiOnlyBubble: {
    backgroundColor: "transparent",
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  emojiOnlyText: {
    fontSize: 32,
    lineHeight: 38,
  },
  msgText: { fontSize: 17, lineHeight: 25, color: ui.ink },
  composerWrap: {
    marginHorizontal: CHROME.screenInset,
    paddingHorizontal: 4,
    paddingTop: 8,
    paddingBottom: Platform.OS === "ios" ? 20 : 12,
    gap: 10,
    backgroundColor: "transparent",
    zIndex: 12,
  },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: COMPOSER_TOOL_GAP },
  composerRowExpanded: { paddingBottom: COMPOSER_TOOL_SIZE + SPACING.concentricPadding },
  expandedToolLeft: { position: "absolute", bottom: 0, left: 0 },
  expandedToolRight: { position: "absolute", bottom: 0, right: 0 },
  composerButtonWrap: {
    width: COMPOSER_TOOL_SIZE, height: COMPOSER_TOOL_SIZE, borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  composerButtonInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  composerButtonActive: { backgroundColor: ui.accentWash },
  inputPill: {
    flex: 1, minWidth: 0, minHeight: INPUT_MIN_HEIGHT,
    flexDirection: "row", alignItems: "flex-end",
    paddingHorizontal: 10, gap: 4,
    borderRadius: INPUT_RADIUS,
    backgroundColor: "transparent",
    position: "relative",
  },
  inputPillExpanded: {
    borderRadius: RADIUS.cardInner, backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line,
    paddingHorizontal: SPACING.gridGap,
  },
  inputSheen: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderRadius: INPUT_RADIUS, borderColor: ui.highlight, opacity: 0.48,
  },
  inputSheenFocused: { borderColor: ui.highlight, opacity: 0.88 },
  input: {
    flex: 1,
    minHeight: INPUT_MIN_HEIGHT,
    maxHeight: INPUT_MAX_HEIGHT,
    fontSize: 16,
    lineHeight: 22,
    color: ui.ink,
    paddingVertical: 11,
    textAlignVertical: "top",
    includeFontPadding: false,
    backgroundColor: "transparent",
    zIndex: 2,
  },
  sendBtnWrap: {
    width: COMPOSER_TOOL_SIZE,
    height: COMPOSER_TOOL_SIZE,
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  sendBtn: {
    flex: 1,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  captureContent: { padding: CHROME.screenInset, overflow: "hidden" },
  maskedFace: { width: 32, height: 32, borderRadius: RADIUS.pill, justifyContent: "center", alignItems: "center" },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 7,
  },
  microDash: {
    width: 18,
    height: StyleSheet.hairlineWidth,
    backgroundColor: ui.line,
  },
  timeDivider: {
    color: ui.muted,
    fontSize: 11,
    letterSpacing: 0.6,
    fontVariant: ["tabular-nums"],
  },
});

export function isPureEmojiMessage(text?: string | null): boolean {
  const trimmed = text?.trim() ?? "";
  if (!trimmed || /\d/.test(trimmed)) return false;
  return /^(\p{Extended_Pictographic}|\uFE0F|\u200D|\p{Emoji_Modifier}){1,3}$/u.test(trimmed);
}
