import { useSkin } from "../../theme/SkinProvider";
import React, { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import { Modal } from "../../components/AppModal";
import { Pressable } from "../../components/TouchTarget";
import { BlurView } from "expo-blur";
import { MOTION_SPRING } from "../../theme/motionTokens";
import { opticalCapsulePadding } from "../../components/OpticalCapsule";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ChatImage, ChatMessage } from "../../../../contracts/chat";
import { aiVoiceLabel } from "../ai-identity";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import { PressableScale } from "../../components/PressableScale";
import { RADIUS } from "../../theme/layoutTokens";
import type { QuoteInput } from "../../album/store";
import { displayChatContent } from "../chat-content";

export function ChatDepthFocusMenu({
  visible,
  image,
  onFavoriteImage,
  onMultiSelect,
  onForward,
  quote,
  voiceMenuMsg,
  reportMenuId,
  quoteResult,
  groupReadOnly,
  voiceBusy,
  expandedVoiceIds,
  glassTint,
  reducedMotion,
  onClose,
  onDismiss,
  onCopy,
  onQuoteToInput,
  onToggleVoiceText,
  onReport,
  onRecall,
}: {
  visible: boolean;
  image?: ChatImage;
  onMultiSelect?: () => void;
  onForward?: () => void;
  onFavoriteImage?: (image: ChatImage) => void;
  quote?: QuoteInput;
  voiceMenuMsg?: ChatMessage;
  reportMenuId?: string;
  quoteResult: string;
  groupReadOnly: boolean;
  voiceBusy: boolean;
  expandedVoiceIds: Record<string, boolean>;
  glassTint: "light" | "dark";
  reducedMotion: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onCopy: (text: string) => void;
  onQuoteToInput: () => void;
  onToggleVoiceText: (id: string) => void;
  onReport: (id: string) => void;
  onRecall?: () => void;
}) {
  const { skin, ui } = useSkin();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      anim.setValue(1);
      return;
    }
    anim.setValue(0);
    Animated.spring(anim, {
      toValue: 1,
      ...MOTION_SPRING.snappy,
      useNativeDriver: native,
    }).start();
  }, [anim, reducedMotion, visible]);

  const bubbleScale = reducedMotion ? 1 : anim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1.03] });
  const menuScale = reducedMotion ? 1 : anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] });
  const voiceText = displayChatContent(voiceMenuMsg?.body, voiceMenuMsg?.share).text;
  const voiceOrigin = voiceMenuMsg?.audio && voiceMenuMsg.companionId !== null ? aiVoiceLabel(voiceMenuMsg.audio.durationMs) : undefined;
  const previewText = quote?.text ?? voiceText;
  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.88)";

  return (
    <Modal visible={visible} transparent animationType={reducedMotion ? "none" : "fade"} statusBarTranslucent onRequestClose={onClose} onDismiss={onDismiss}>
      <View style={focusStyles.root}>
        {Platform.OS !== "web" ? (
          <BlurView intensity={skin.isDark ? 36 : 42} tint={skin.isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        ) : null}
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: anim,
              backgroundColor: skin.isDark ? "rgba(10, 12, 18, 0.62)" : "rgba(240, 242, 246, 0.72)",
            },
          ]}
        />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭操作菜单" />
        <View pointerEvents="box-none" style={focusStyles.centerStage}>
          {previewText || voiceOrigin ? (
            <Animated.View
              style={[
                focusStyles.previewBubble,
                {
                  borderColor: silverRim,
                  opacity: anim,
                  transform: [{ scale: bubbleScale }],
                },
              ]}
            >
              <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
              {!!previewText && <Text style={[focusStyles.previewText, { color: ui.ink }]} numberOfLines={6} selectable>
                {previewText}
              </Text>}
              {voiceOrigin && <Text style={{ fontSize: 12, color: ui.muted, marginTop: previewText ? 6 : 0 }}>{voiceOrigin}</Text>}
              {quoteResult !== "" ? (
                <Text accessibilityRole="alert" style={{ fontSize: 12, color: ui.muted, marginTop: 6 }}>{quoteResult}</Text>
              ) : null}
            </Animated.View>
          ) : null}

          <Animated.View
            style={[
              focusStyles.actionCapsuleWrap,
              {
                borderColor: silverRim,
                opacity: anim,
                transform: [{ scale: menuScale }],
              },
            ]}
          >
            <LiquidGlassSurface glass tint={glassTint} variant="popover" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={focusStyles.actionList}>
              {onForward && <FocusMenuAction icon="arrow-redo-outline" label="转发" color={ui.ink} onPress={onForward} />}
              {onMultiSelect && <FocusMenuAction icon="checkmark-circle-outline" label="多选" color={ui.ink} onPress={onMultiSelect} />}
              {image && onFavoriteImage && <FocusMenuAction icon="happy-outline" label="添加到表情"
                color={ui.accentInk} onPress={() => onFavoriteImage(image)} />}
              {quote && (
                <>
                  <FocusMenuAction icon="copy-outline" label="复制文字" color={ui.ink} onPress={() => onCopy(quote.text)} />
                  {!groupReadOnly && !voiceBusy && (
                    <FocusMenuAction icon="return-up-back-outline" label="引用回复" color={ui.ink} onPress={onQuoteToInput} />
                  )}
                </>
              )}
              {!quote && voiceMenuMsg && (
                <>
                  {!!voiceText && (
                    <FocusMenuAction
                      icon="document-text-outline"
                      label={expandedVoiceIds[voiceMenuMsg.id] ? "收起文字" : "转文字"}
                      color={ui.accentInk}
                      onPress={() => onToggleVoiceText(voiceMenuMsg.id)}
                    />
                  )}
                  {!!voiceText && (
                    <FocusMenuAction icon="copy-outline" label="复制文字" color={ui.ink} onPress={() => onCopy(voiceText)} />
                  )}
                  {!!voiceText && voiceMenuMsg.status === "SENT" && !groupReadOnly && !voiceBusy && (
                    <FocusMenuAction icon="return-up-back-outline" label="引用回复" color={ui.ink} onPress={onQuoteToInput} />
                  )}
                </>
              )}
              {onRecall && <FocusMenuAction icon="arrow-undo-outline" label="撤回" color={ui.ink} onPress={onRecall} />}
              {reportMenuId && (
                <FocusMenuAction icon="flag-outline" label="举报" color={ui.danger} onPress={() => onReport(reportMenuId)} />
              )}
            </View>
          </Animated.View>
        </View>
      </View>
    </Modal>
  );
}

function FocusMenuAction({
  icon,
  label,
  color,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  color: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <PressableScale
      variant="capsule"
      haptic="selection"
      disabled={disabled}
      accessibilityRole="button"
      onPress={onPress}
      contentStyle={[focusStyles.actionBtn, opticalCapsulePadding("leadingIcon", 14)]}
    >
      <Ionicons name={icon} size={16} color={color} />
      <Text style={[focusStyles.actionLabel, { color }]}>{label}</Text>
    </PressableScale>
  );
}

const focusStyles = StyleSheet.create({
  root: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 24 },
  centerStage: { width: "100%", maxWidth: 340, alignItems: "center", gap: 14 },
  previewBubble: {
    width: "100%",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: RADIUS.cardInner,
    borderWidth: 0.75,
    overflow: "hidden",
  },
  previewText: { fontSize: 15, lineHeight: 22 },
  actionCapsuleWrap: {
    width: "100%",
    borderRadius: RADIUS.cardOuter,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  actionList: { paddingVertical: 6, paddingHorizontal: 6, gap: 2 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, borderRadius: RADIUS.pill },
  actionLabel: { fontSize: 14.5, fontWeight: "600" },
});
