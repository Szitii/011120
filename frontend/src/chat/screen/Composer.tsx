import Ionicons from "@expo/vector-icons/Ionicons";
import { Image as ExpoImage } from "expo-image";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Animated, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Chat } from "../../../../contracts/chat";
import { CommunityButton } from "../../components/kit";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import { opticalIcon } from "../../components/optical-icon";
import { PressableScale } from "../../components/PressableScale";
import { Pressable } from "../../components/TouchTarget";
import { RADIUS } from "../../theme/layoutTokens";
import { MOTION_SPRING, motionTokens, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../../theme/motionTokens";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { AttachmentBloomMenu } from "../AttachmentBloomMenu";
import { MAX_CHAT_IMAGES } from "../chat-images";
import { ChatDraftInput } from "../ChatDraftInput";
import { ChatEmojiPanel } from "../ChatEmojiPanel";
import { ChatInputPill, COMPOSER_TOOL_STEP } from "../ChatSurface";
import type { ChatClient } from "../client";
import { VoiceComposer } from "../VoiceComposer";
import { ComposerReplyStrip } from "./ComposerReplyStrip";
import { createStyles } from "./styles";
import type { ComposerState } from "./useComposer";

// Narrow inline composers should make room before text turns into a tall column.
const EXPANDED_DRAFT_CHARS = 24;
const native = Platform.OS !== "web";
const photoActions = [
  { label: "照片", icon: "images-outline", source: "library" },
  { label: "拍摄", icon: "camera-outline", source: "camera" },
] as const;

/** The bar at the bottom: words, voice, pictures, emoji. It stays mounted while `hidden`, so its buttons do not grow in again afterwards. */
export function Composer({ composer, hidden, client, chat, ownerId, appActive, keyboardVisible, sendingMedia, onRecord, toast }: {
  composer: ComposerState;
  hidden: boolean;
  client: Pick<ChatClient, "imageStorage">;
  chat: Chat | null;
  ownerId: string;
  appActive: boolean;
  keyboardVisible: boolean;
  /** Pictures or a recording are on their way. */
  sendingMedia: boolean;
  onRecord: () => void;
  toast: (text: string) => void;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const { text, inputRef, mentions, tray, photos, pickingPhotos, voiceInput, voiceEnabled, voiceMode, voiceBusy } = composer;
  const sendPlaneAnim = useRef(new Animated.Value(0)).current;
  const sendBtnScale = useRef(new Animated.Value(0)).current;
  const plusRotateAnim = useRef(new Animated.Value(0)).current;
  const draftFilled = useSyncExternalStore(text.subscribe, () => text.get().trim() !== "");
  const draftLong = useSyncExternalStore(text.subscribe,
    () => text.get().includes("\n") || text.get().length >= EXPANDED_DRAFT_CHARS);
  const attachmentsOpen = tray === "attachments";
  // Not for a server that says it takes no voice; one that has not answered yet is asked when it is pressed.
  const voiceButton = voiceInput && voiceEnabled !== false && !photos.length && !pickingPhotos;
  const showVoiceComposer = !photos.length && voiceMode && voiceInput && voiceEnabled === true && !!chat && mentions.length === 0;
  const canAddPhoto = !voiceBusy && !pickingPhotos && !!chat && photos.length < MAX_CHAT_IMAGES;
  const hasDraft = Boolean(draftFilled || photos.length) && !showVoiceComposer;
  // A long draft gets the whole row; the same input stays mounted while editing.
  const expandedComposer = !showVoiceComposer && draftLong;

  useEffect(() => {
    const target = tray === "attachments" ? 1 : 0;
    if (reducedMotion) {
      plusRotateAnim.setValue(target);
      return;
    }
    Animated.spring(plusRotateAnim, {
      toValue: target,
      ...MOTION_SPRING.snappy,
      useNativeDriver: native,
    }).start();
  }, [tray, plusRotateAnim, reducedMotion]);

  useEffect(() => {
    if (reducedMotion) {
      Animated.timing(sendBtnScale, {
        toValue: hasDraft ? 1 : 0,
        duration: REDUCED_MOTION_FADE_MS,
        useNativeDriver: native,
      }).start();
      return;
    }
    Animated.spring(sendBtnScale, {
      toValue: hasDraft ? 1 : 0,
      stiffness: motionTokens.cardSpring.stiffness,
      damping: motionTokens.cardSpring.damping,
      mass: motionTokens.cardSpring.mass,
      useNativeDriver: native,
    }).start();
  }, [hasDraft, reducedMotion, sendBtnScale]);

  if (hidden) return null;
  return <>
    {chat?.direct === false && (composer.mentionOpen || mentions.length > 0) && (
      <View style={styles.mentionsBar}>
        {chat.members.map(member => (
          <CommunityButton
            key={member.companionId}
            label={`@${member.displayName}`}
            selected={mentions.includes(member.companionId)}
            disabled={voiceBusy}
            onPress={() => composer.toggleMention(member.companionId)}
          />
        ))}
      </View>
    )}
    <View style={styles.composerWrap}>
      {composer.reply && <ComposerReplyStrip reply={composer.reply} reducedMotion={reducedMotion} disabled={voiceBusy} onRemove={composer.dropReply} />}
      {photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          style={styles.photoStrip} contentContainerStyle={styles.photoDraft}>
          {photos.map((photo, index) => <View key={photo.input.path} style={styles.photoTile}>
            <ExpoImage source={{ uri: photo.previewUri }} style={styles.photoThumb} cachePolicy="none"
              accessibilityLabel={`待发送图片 ${index + 1}`} contentFit="cover" />
            <Pressable accessibilityRole="button" accessibilityLabel={`删除图片 ${index + 1}`}
              style={styles.photoRemove} hitSlop={9} disabled={pickingPhotos} onPress={() => composer.removePhoto(photo)}>
              <Ionicons name="close" size={14} color={ui.ink} />
            </Pressable>
          </View>)}
        </ScrollView>
      )}
      <View style={[styles.composerRow, expandedComposer && styles.composerRowExpanded]}>
        {voiceButton && (
          <PressableScale
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel={voiceMode ? "切换打字" : "切换语音"}
            disabled={voiceBusy}
            onPress={composer.toggleVoice}
            style={[styles.composerButtonWrap, expandedComposer && styles.expandedToolLeft]}
            contentStyle={styles.composerButtonInner}
          >
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name={voiceMode ? "keypad-outline" : "mic-outline"} size={20} color={ui.accentInk} />
          </PressableScale>
        )}

        {client.imageStorage && !showVoiceComposer && (
          <PressableScale
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel="附件"
            accessibilityState={{ expanded: attachmentsOpen }}
            disabled={voiceBusy || pickingPhotos || !chat}
            style={[styles.composerButtonWrap, expandedComposer && styles.expandedToolLeft,
              expandedComposer && voiceButton && { left: COMPOSER_TOOL_STEP }]}
            contentStyle={[styles.composerButtonInner, attachmentsOpen && styles.composerButtonActive]}
            onPress={composer.toggleAttachments}>
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Animated.View
              style={{
                transform: [{ rotate: plusRotateAnim.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "45deg"] }) }],
              }}
            >
              <Ionicons name="add" size={21} color={ui.accentInk} />
            </Animated.View>
          </PressableScale>
        )}

        {showVoiceComposer ? (
          <View style={{ flex: 1 }}>
            <VoiceComposer active={appActive} disabled={!chat} onRecord={onRecord} onChange={composer.setVoiceBusy} onSend={composer.sendVoice} />
          </View>
        ) : (
          <ChatInputPill focused={composer.focused} expanded={expandedComposer}>
            {chat?.direct === false && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="提及家机"
                disabled={voiceBusy}
                onPress={composer.toggleMentions}
                style={styles.mentionBtn}
              >
                <Ionicons name="at-outline" size={20} color={ui.accentInk} />
              </Pressable>
            )}
            <ChatDraftInput
              text={text}
              focused={composer.focused}
              inputRef={inputRef}
              accessibilityLabel="聊天消息输入框"
              testID="chat-composer"
              {...composer.input}
              selection={composer.caret}
              placeholder="发消息…"
              placeholderTextColor={ui.muted}
              style={styles.input}
              numberOfLines={Platform.OS === "web" ? 1 : undefined}
              scrollEnabled
              submitBehavior="newline"
              multiline
              editable={!!chat && !voiceBusy}
              returnKeyType="default"
            />
          </ChatInputPill>
        )}

        <PressableScale
          haptic="impactLight"
          accessibilityRole="button"
          accessibilityLabel={tray === "emoji" ? "切换到键盘" : "表情"}
          disabled={voiceBusy || !chat}
          onPress={composer.toggleEmoji}
          style={[styles.composerButtonWrap, expandedComposer && styles.expandedToolRight,
            expandedComposer && hasDraft && { right: COMPOSER_TOOL_STEP }]}
          contentStyle={[styles.composerButtonInner, tray === "emoji" && styles.composerButtonActive]}
        >
          <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name={tray === "emoji" ? "keypad-outline" : "happy-outline"} size={20} color={ui.accentInk} />
        </PressableScale>

        {hasDraft ? (
          <Animated.View style={[expandedComposer && styles.expandedToolRight, { opacity: sendBtnScale, transform: [{ scale: sendBtnScale }] }]}>
            <PressableScale
              haptic="impactLight"
              onPress={() => {
                if (!reducedMotion) {
                  sendPlaneAnim.stopAnimation();
                  sendPlaneAnim.setValue(0);
                  Animated.sequence([
                    Animated.timing(sendPlaneAnim, { toValue: 1, duration: 100, useNativeDriver: native }),
                    Animated.spring(sendPlaneAnim, { toValue: 0, ...MOTION_SPRING.snappy, useNativeDriver: native }),
                  ]).start();
                }
                composer.send();
              }}
              disabled={voiceBusy || pickingPhotos || !chat}
              accessibilityRole="button"
              accessibilityLabel="发送消息"
              style={styles.sendBtnWrap}
              contentStyle={styles.sendBtn}
            >
              <Animated.View style={{
                transform: [
                  { translateX: sendPlaneAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 4] }) },
                  { translateY: sendPlaneAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) },
                  { scale: sendPlaneAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.88] }) },
                ],
              }}>
                <Ionicons name="paper-plane-outline" size={16} style={opticalIcon("paper-plane-outline", 16)} color={ui.onAccent} />
              </Animated.View>
            </PressableScale>
          </Animated.View>
        ) : null}
      </View>

      {tray === "emoji" && <ChatEmojiPanel key={ownerId} ownerId={ownerId} onInsert={composer.insertEmoji}
        onSendFavorite={composer.sendFavorite} onFavoriteToast={toast}
        sendingDisabled={!client.imageStorage || pickingPhotos || voiceBusy || !chat} />}
      {attachmentsOpen && !keyboardVisible && (
        <AttachmentBloomMenu
          items={photoActions.map(action => ({
            key: action.source,
            label: action.label,
            icon: action.icon,
            disabled: !canAddPhoto,
            onPress: () => composer.pickPhotos(action.source),
          }))}
          footnote={photos.length >= MAX_CHAT_IMAGES ? `每条消息最多添加 ${MAX_CHAT_IMAGES} 张图片。` : undefined}
        />
      )}
      {((attachmentsOpen && !keyboardVisible) || photos.length > 0 || pickingPhotos) && <Text style={styles.attachmentHint}
        accessibilityLiveRegion={pickingPhotos || sendingMedia ? "polite" : "none"}>
        {pickingPhotos ? "正在处理图片…" : sendingMedia ? "正在上传或发送图片…"
          : "图片由平台模型服务商处理。"}
      </Text>}

    </View>
  </>;
}
