import { opticalIcon } from "../../components/optical-icon";
import { useEffect, useRef, type ComponentRef, type RefObject } from "react";
import { Animated, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { DewdropLoader } from "../../components/DewdropLoader";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ActorContext, CommunityComment } from "../../../../contracts/community.ts";
import { StableAvatar } from "../../components/StableAvatar";
import { MentionChips, type Mention } from "../MentionPicker";
import { ProgressiveBlurEdge } from "../../components/ProgressiveBlurEdge";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import { growingField } from "../../components/web-field";
import { PressableScale } from "../../components/PressableScale";
import { useSkin } from "../../theme/SkinProvider";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../../theme/layoutTokens";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../../theme/motionTokens";

export function PostDetailFloatingComposer({
  keyboardVisible = false,
  composerInput,
  commentDraft,
  commentMentions,
  replyTarget,
  composerFocused,
  canEdit,
  busy,
  loading,
  canSubmit,
  draftLength,
  draftLimit,
  canMention,
  speakerKind,
  speakerName,
  speakerRole,
  speakerAvatar,
  speakerEntityId,
  onFocus,
  onBlur,
  onChangeText,
  onSelectionChange,
  selection,
  suggestions,
  onCancelReply,
  onRemoveMention,
  onOpenMention,
  onSubmit,
}: {
  keyboardVisible?: boolean;
  composerInput: RefObject<ComponentRef<typeof TextInput> | null>;
  commentDraft: string;
  commentMentions: Mention[];
  replyTarget?: CommunityComment;
  composerFocused: boolean;
  canEdit: boolean;
  busy: boolean;
  loading: boolean;
  canSubmit: boolean;
  draftLength: number;
  draftLimit: number;
  canMention: boolean;
  speakerKind: ActorContext["kind"];
  speakerName?: string;
  speakerRole: string;
  speakerAvatar?: string | null;
  speakerEntityId: string;
  onFocus: () => void;
  onBlur: () => void;
  onChangeText: (text: string) => void;
  onSelectionChange: React.ComponentProps<typeof TextInput>["onSelectionChange"];
  selection: React.ComponentProps<typeof TextInput>["selection"];
  suggestions?: React.ReactNode;
  onCancelReply: () => void;
  onRemoveMention: (id: string) => void;
  onOpenMention: () => void;
  onSubmit: () => void;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const active = composerFocused || commentDraft.length > 0 || commentMentions.length > 0 || Boolean(replyTarget);
  const hasText = commentDraft.trim().length > 0;
  const sendScale = useRef(new Animated.Value(hasText ? 1 : 0.85)).current;
  const sendOpacity = useRef(new Animated.Value(hasText ? 1 : 0)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      sendScale.setValue(1);
      sendOpacity.setValue(hasText ? 1 : 0);
      return;
    }
    Animated.parallel([
      Animated.spring(sendScale, {
        toValue: hasText ? 1 : 0.85,
        ...MOTION_SPRING.snappy,
        useNativeDriver: native,
      }),
      Animated.timing(sendOpacity, {
        toValue: hasText ? 1 : 0,
        duration: REDUCED_MOTION_FADE_MS,
        useNativeDriver: native,
      }),
    ]).start();
  }, [hasText, reducedMotion, sendOpacity, sendScale]);

  const silverRim = skin.isDark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.82)";
  const focusHalo = skin.isDark ? "rgba(255,255,255,0.44)" : "rgba(255,255,255,0.98)";

  return (
    <View pointerEvents="box-none" style={[floatingComposerStyles.wrapper, { paddingBottom: keyboardVisible ? 8 : (Platform.OS === "ios" ? 16 : 12) }]}>
      <ProgressiveBlurEdge edge="bottom" height={34} opaqueBottom={12} visible style={floatingComposerStyles.fadeEdge} />
      {suggestions}
      <View style={floatingComposerStyles.barRow}>
        <View
          style={[
            floatingComposerStyles.capsule,
            SOFT_SURFACE_SHADOW,
            {
              shadowColor: ui.shadow,
              borderWidth: active ? 1 : 0.5,
              borderColor: active ? focusHalo : silverRim,
            },
          ]}
        >
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />

          <View style={floatingComposerStyles.identityHintRow}>
            <StableAvatar
              entityId={speakerEntityId}
              name={speakerName ?? speakerRole}
              role={speakerKind === "OWNER" ? "owner" : "companion"}
              uri={speakerAvatar}
              size={15}
            />
            <Text style={[floatingComposerStyles.identityHintText, { color: ui.muted }]} numberOfLines={1}>
              {speakerName ? `${speakerName} · ${speakerRole}` : speakerRole}
            </Text>
          </View>

          {replyTarget ? (
            <View style={floatingComposerStyles.replyHeader}>
              <Text style={[floatingComposerStyles.replyLabel, { color: ui.muted }]} numberOfLines={1}>
                回复 @{replyTarget.author.displayName}
              </Text>
              <PressableScale
                haptic="selection"
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="取消回复"
                onPress={onCancelReply}
                contentStyle={floatingComposerStyles.replyCancel}
              >
                <Ionicons name="close" size={14} color={ui.muted} />
              </PressableScale>
            </View>
          ) : null}

          {commentMentions.length > 0 ? (
            <View style={{ paddingHorizontal: 12, paddingTop: 4 }}>
              <MentionChips mentions={commentMentions} disabled={busy} onRemove={onRemoveMention} />
            </View>
          ) : null}

          <View style={floatingComposerStyles.inputRow}>
            <TextInput
              ref={composerInput}
              accessibilityLabel={replyTarget ? "回复内容" : "评论内容"}
              multiline
              editable={canEdit}
              placeholder={replyTarget ? "写下回复…" : "写下评论…"}
              placeholderTextColor={ui.placeholder}
              value={commentDraft}
              onFocus={onFocus}
              onBlur={onBlur}
              style={[floatingComposerStyles.input, growingField, { color: ui.ink }]}
              onChangeText={onChangeText}
              onSelectionChange={onSelectionChange}
              selection={selection}
            />

            {active && canMention ? (
              <PressableScale
                haptic="selection"
                disabled={busy || loading}
                accessibilityRole="button"
                accessibilityLabel="提及用户"
                onPress={onOpenMention}
                contentStyle={floatingComposerStyles.mentionBtn}
              >
                <Ionicons name="at-outline" size={18} color={ui.accentInk} />
              </PressableScale>
            ) : null}

            {hasText ? (
              <Animated.View style={{ opacity: sendOpacity, transform: [{ scale: sendScale }] }}>
                <PressableScale
                  variant="capsule"
                  haptic="impactLight"
                  disabled={busy || loading || !canSubmit}
                  accessibilityRole="button"
                  accessibilityLabel={replyTarget ? "发送回复" : "发表评论"}
                  onPress={onSubmit}
                  style={[
                    floatingComposerStyles.sendBtn,
                    { backgroundColor: ui.primaryFill, borderColor: silverRim },
                    (busy || loading || !canSubmit) && { opacity: 0.45 },
                  ]}
                  contentStyle={floatingComposerStyles.sendBtnInner}
                >
                  {busy ? (
                    <DewdropLoader size="sm" />
                  ) : (
                    <Ionicons name="paper-plane-outline" size={16} style={opticalIcon("paper-plane-outline", 16)} color={ui.primaryInk} />
                  )}
                </PressableScale>
              </Animated.View>
            ) : null}
          </View>

          {draftLength > draftLimit ? (
            <Text style={{ fontSize: 11, color: ui.danger, paddingHorizontal: 14, paddingBottom: 6 }}>
              {draftLength} / {draftLimit}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const floatingComposerStyles = StyleSheet.create({
  wrapper: {
    position: "relative",
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: Platform.OS === "ios" ? 10 : 12,
  },
  fadeEdge: {
    position: "absolute",
    left: 0,
    right: 0,
    top: -34,
  },
  barRow: {
    flexDirection: "row",
    alignItems: "flex-end",
  },
  capsule: {
    flex: 1,
    minWidth: 0,
    borderRadius: RADIUS.roomFrame,
    overflow: "hidden",
  },
  identityHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 14,
    paddingTop: 7,
    paddingBottom: 1,
  },
  identityHintText: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: "500",
  },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 14,
    paddingRight: 8,
    paddingTop: 8,
    paddingBottom: 2,
  },
  replyLabel: { fontSize: 12, fontWeight: "500", flex: 1 },
  replyCancel: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 2,
    gap: 6,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    fontSize: 14.5,
    lineHeight: 20,
    paddingVertical: 6,
    backgroundColor: "transparent",
  },
  mentionBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  sendBtnInner: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
