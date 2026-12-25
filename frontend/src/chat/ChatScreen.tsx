import type { CompanionModes } from "../onboarding/companion-setup";
import { canRecallMessage, recallEditingText, recallErrorMessage } from "./chat-recall";
import type { ResolveSharedImage } from "./CommunityShareCard";
import { SHARE_UNAVAILABLE, type CommunityShareTarget } from "../community/share-message";
import { Image as ExpoImage } from "expo-image";
import { ChatReportForm, MAX_CHAT_REPORT_MESSAGES } from "./ChatReportForm";
import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import { ChatPhotoActions } from "./ChatPhotoActions";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, BackHandler, FlatList, Keyboard, Platform, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { setStringAsync } from "expo-clipboard";
import { ChatHeader, ChatBackdrop, ChatHeaderFade, CHAT_BUBBLE_WIDTH_FRACTION, CHAT_HEADER_HEIGHT } from "./ChatSurface";
import { ForwardSheet, type ForwardTargets } from "./ForwardSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { MOTION_SPRING, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import type { ChatImage, ChatMessage, ChatRecallResult, Wallet } from "../../../contracts/chat";
import { aiIdentity } from "./ai-identity";
import type { HistorySelection } from "./history-search";
import type { ReadReceiptStore } from "./readReceiptCompensation";
import type { ChatDraftStore } from "./draftStore";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { MediaLightbox } from "../components/MediaLightbox";
import { TopGlassToast } from "../components/TopGlassToast";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { ApiProblemError } from "../api/errors";
import type { QuoteInput } from "../album/store";
import { CommunityButton } from "../components/kit";
import { saveChatImageFavorite } from "./favorite-emoji-store";
import type { withLocalMessages } from "./localMessages";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { BottomSheet } from "../components/BottomSheet";
import { MessageSelectionBar } from "./MessageSelectionBar";
import { ChatExcerptSheet } from "./ChatExcerptSheet";
import { selectedMessages, screenshotAlbum, screenshotContent } from "./excerpt";
import { decodeChatContent, displayChatContent } from "./chat-content";
import { useChatKeyboard } from "./useChatKeyboard";
import { quotaMessage } from "../wallet/wallet";
import { useVoicePlayback } from "./useVoicePlayback";
import { useAppIsActive } from "../state/useAppIsActive";
import {
  loadChatTheme,
  resolveChatThemeStyles,
  type ChatThemePreference,
} from "../theme/chatThemes";
import { createStyles } from "./screen/styles";
import { rowPlace } from "./screen/message-groups";
import { favoritePath, timelineKey } from "./screen/timeline";
import { useSentStickers } from "./screen/useSentStickers";
import { KEEP_VISIBLE_MESSAGE, useTimeline } from "./screen/useTimeline";
import { MessageRow, type MessageFocus, type RowActions, type RowPage } from "./screen/MessageRow";
import { ChatAvatar } from "./screen/ChatAvatar";
import { ScreenshotView } from "./screen/ScreenshotView";
import { useFloatingDate } from "./screen/useFloatingDate";
import { useLocalAgentNotice } from "./screen/useLocalAgentNotice";
import { HeaderTitleSwap } from "./screen/HeaderTitleSwap";
import { ReturnToLatestPill } from "./screen/ReturnToLatestPill";
import { ChatDepthFocusMenu } from "./screen/MessageMenu";
import { Composer } from "./screen/Composer";
import { useComposer } from "./screen/useComposer";

const CHAT_VIEWABILITY = { viewAreaCoveragePercentThreshold: 10 };

type ChatScreenProps = {
  client: ReturnType<typeof withLocalMessages>;
  forwardTargets: ForwardTargets;
  voiceFeature?: boolean;
  albumCompanionId?: string;
  onLocalDelete: () => void;
  draftStore: ChatDraftStore;
  readReceipts?: ReadReceiptStore;
  /** The phone will not ring for a reminder while the app is closed. */
  remindersSilent?: boolean;
  /** False behind a page that was opened from here: nothing is read, played or marked as read then. */
  visible?: boolean;
  initialChatId?: string;
  /** A search result to show: with the page, or later while it is open. */
  historySelection?: HistorySelection;
  onHistoryApplied?: () => void;
  companionId?: string;
  companionModes?: CompanionModes;
  companionName: string;
  ownerName: string;
  ownerAvatar?: string | null;
  ownerId: string;
  autoFocus?: boolean;
  backLabel?: string;
  onBackToHome: () => void;
  groupSendEnabled: boolean;
  featureLoadNotice?: string;
  retryFeatures?: () => void;
  onAvailabilityChanged: () => void;
  onRead?: () => void;
  onMessageRecalled?: (chatId: string, message: ChatMessage) => void;
  onOpenSettings: (chatId: string, companionId?: string, focusConnection?: boolean) => void;
  onOpenProfile: (companionId: string | null, chatId?: string) => void;
  onOpenCommunityShare?: (share: CommunityShareTarget) => void;
  resolveSharedImage?: ResolveSharedImage;
};

/** One conversation. App gives it a key of its own for each; 「重新加载」 starts it over in the same way, with nothing left of the first try. */
export function ChatScreen(props: ChatScreenProps) {
  const [attempt, setAttempt] = useState(0);
  return <ChatScreenBody key={attempt} {...props} onReload={() => setAttempt(value => value + 1)} />;
}

function ChatScreenBody({
  client, forwardTargets, voiceFeature, albumCompanionId, onLocalDelete,
  visible = true,
  initialChatId,
  historySelection,
  onHistoryApplied,
  companionId, companionModes,
  companionName,
  ownerName,
  ownerAvatar,
  ownerId,
  autoFocus = false,
  backLabel = "返回",
  onBackToHome,
  onOpenSettings,
  onOpenProfile,
  onOpenCommunityShare,
  resolveSharedImage,
  onRead,
  onMessageRecalled,
  groupSendEnabled,
  featureLoadNotice,
  retryFeatures,
  onAvailabilityChanged,
  draftStore,
  readReceipts,
  remindersSilent,
  onReload,
}: ChatScreenProps & { onReload: () => void }) {
  const { skin, ui } = useSkin();
  const maxBubbleWidth = useWindowDimensions().width * CHAT_BUBBLE_WIDTH_FRACTION;
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const styles = useThemedStyles(createStyles);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ messageId: string; uri: string; path: string }>();
  const [longPressPulse, setLongPressPulse] = useState<{ id: string; seq: number }>();
  const [heartPulse, setHeartPulse] = useState<{ id: string; seq: number }>();
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const mountTimeRef = useRef(Date.now());
  const { playback, toggle, stop: stopPlayback } = useVoicePlayback(visible);
  const avatarTilt = useRef(new Animated.Value(0)).current;
  const avatarRipple = useRef(new Animated.Value(0)).current;
  const appActive = useAppIsActive() && visible;
  const floatingDate = useFloatingDate(appActive, reducedMotion);
  const [toast, setToast] = useState("");
  const clearToast = useCallback(() => setToast(""), []);
  const focusFirst = useRef(autoFocus);
  const timeline = useTimeline({ client, ownerId, draftStore, readReceipts, initialChatId, companionId, historySelection, visible, appActive,
    topSentAt: floatingDate.topSentAt, toast: setToast, onHistoryApplied, onRead, onAvailabilityChanged,
    onFound: id => composer.adoptDraft(id),
    onReady: () => { if (focusFirst.current) inputRef.current?.focus(); },
    onClosed() {
      endSelection();
      setFailureKey(undefined);
    } });
  const { chat, messages, rows, local, favorites, textRows, mediaRows, loading, error, olderError, loadOlder, isRecalled, isUnavailableShare,
    thread, latestOffset, jump, toNewest: anchorKeyboard } = timeline;
  const isGroup = chat?.direct === false;
  const groupReadOnly = isGroup && !groupSendEnabled;
  const lightboxUri = lightboxPhoto && !isRecalled(lightboxPhoto.messageId) ? lightboxPhoto.uri : undefined;
  useEffect(() => {
    if (playback?.id && isRecalled(playback.id)) stopPlayback();
  }, [isRecalled, playback?.id, stopPlayback]);
  const { outbox: textQueue, mediaOutbox: mediaQueue } = draftStore;
  const stickers = useSentStickers(mediaQueue, chat?.id);
  const unavailableGroup = isGroup && mediaRows.some(row => row.invalidState);
  useEffect(() => {
    if (unavailableGroup) onAvailabilityChanged();
  }, [unavailableGroup]);
  const triggerCompanionPresence = useCallback(() => {
    if (reducedMotion) return;
    const native = Platform.OS !== "web";
    avatarTilt.stopAnimation();
    avatarTilt.setValue(0);
    avatarRipple.stopAnimation();
    avatarRipple.setValue(0);
    Animated.parallel([
      Animated.sequence([
        Animated.timing(avatarTilt, { toValue: -1, duration: 80, useNativeDriver: native }),
        Animated.timing(avatarTilt, { toValue: 1, duration: 100, useNativeDriver: native }),
        Animated.spring(avatarTilt, { toValue: 0, ...MOTION_SPRING.snappy, useNativeDriver: native }),
      ]),
      Animated.timing(avatarRipple, { toValue: 1, duration: 460, useNativeDriver: native }),
    ]).start();
  }, [avatarRipple, avatarTilt, reducedMotion]);

  const pending = mediaRows.some(row => row.state === "sending" && row.request.kind !== "favorite");
  const [failureKey, setFailureKey] = useState<string>();
  const [themePref, setThemePref] = useState<ChatThemePreference>({ bubbleSkin: "auto", background: "auto" });

  useEffect(() => {
    const id = chat?.id ?? initialChatId;
    // Its look may have been changed on the settings page above.
    if (!id || !visible) return;
    let current = true;
    void loadChatTheme(ownerId, id).then(pref => { if (current) setThemePref(pref); });
    return () => { current = false; };
  }, [chat?.id, initialChatId, ownerId, visible]);

  const [expandedVoiceIds, setExpandedVoiceIds] = useState<Record<string, boolean>>({});
  const [forwardIds, setForwardIds] = useState<string[]>();
  const [multi, setMulti] = useState<string[]>();
  const [previewIds, setPreviewIds] = useState<string[]>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const selectedItems = useMemo(() => selectedMessages(messages, multi ?? []), [messages, multi]);
  const canCapture = selectedItems.length > 0 && selectedItems.every(item =>
    !isRecalled(item.id) && !isUnavailableShare(item.id) && screenshotContent(item));
  function endSelection() {
    setMulti(undefined);
    setForwardIds(undefined);
    setPreviewIds(undefined);
    setConfirmDelete(false);
    setReportSelection(undefined);
  }
  const [focusedMessage, setFocusedMessage] = useState<MessageFocus>();
  const activeFocus = focusedMessage && !isRecalled(focusedMessage.messageId) ? focusedMessage : undefined;
  const { quote: focusedQuote, voice: voiceMenuMsg, image: menuImage } = activeFocus ?? {};
  const quote = focusedQuote && isUnavailableShare(focusedQuote.messageId)
    ? { ...focusedQuote, text: SHARE_UNAVAILABLE } : focusedQuote;
  const reportMenuId = activeFocus?.reportable ? activeFocus.messageId : undefined;
  const focusTarget = activeFocus && messages.find(item => item.id === activeFocus.messageId);
  const [reportSelection, setReportSelection] = useState<string[]>();
  const [reportFormOpen, setReportFormOpen] = useState(false);
  const [reportNotice, setReportNotice] = useState("");
  const selecting = multi ? "messages" as const : reportSelection ? "report" as const : undefined;
  const recallPending = useRef<{ session: number } | undefined>(undefined);
  const [recallDraft, setRecallDraft] = useState<{ id: string; text: string }>();
  const savingImage = useRef<AbortController | undefined>(undefined);
  const [quoteResult, setQuoteResult] = useState("");
  /** Waits until the menu has closed: on iOS nothing else opens, and nothing takes the focus, before. */
  const afterMenu = useRef<(() => void) | undefined>(undefined);
  const screenRef = useRef<React.ComponentRef<typeof View>>(null);
  const composer = useComposer({ client, draftStore, ownerId, initialChatId, companionId, chat, textRows, readOnly: groupReadOnly, visible, appActive, voiceFeature,
    thread, isRecalled, isUnavailableShare, onSending: timeline.showSent, toast: setToast });
  const { inputRef, voiceBusy } = composer;
  const keyboard = useChatKeyboard(screenRef, inputRef, latestOffset, jump, anchorKeyboard, reducedMotion);
  useEffect(() => keyboard.setVisible(visible), [keyboard.setVisible, visible]);
  useEffect(() => {
    if (!appActive) afterMenu.current = undefined;
  }, [appActive]);
  useEffect(() => {
    if (!visible || !selecting || reportFormOpen || previewIds || confirmDelete) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      endSelection();
      return true;
    });
    return () => subscription.remove();
  }, [visible, selecting, reportFormOpen, previewIds, confirmDelete]);
  useEffect(() => {
    if (visible) return;
    // The keyboard and whatever lies over this page belong to it, not to the page that is now in front.
    inputRef.current?.blur();
    endSelection();
    setReportFormOpen(false);
    setFocusedMessage(undefined);
    setFailureKey(undefined);
    setLightboxPhoto(undefined);
  }, [visible]);

  useEffect(() => () => {
    savingImage.current?.abort();
    savingImage.current = undefined;
  }, []);

  const latestReply = messages.find(item => item.companionId !== null);
  const quotaId = latestReply?.status === "FAILED" && latestReply.failure === "QUOTA" ? latestReply.id : undefined;
  const [quotaWallet, setQuotaWallet] = useState<{ messageId: string; wallet: Wallet }>();
  useEffect(() => {
    if (!appActive || !quotaId || !client.wallet) return;
    let current = true;
    void client.wallet().then(wallet => {
      if (current) setQuotaWallet({ messageId: quotaId, wallet });
    }).catch(err => {
      if (current && err instanceof ApiProblemError && err.status === 404) {
        setQuotaWallet({ messageId: quotaId, wallet: { enabled: false } });
      }
    });
    return () => { current = false; };
  }, [appActive, client, quotaId]);

  const localCompanionId = chat ? (chat.direct ? chat.members[0]?.companionId : undefined) : companionId;
  const localAgent = useLocalAgentNotice({ client, companionId: localCompanionId,
    known: localCompanionId ? companionModes?.[localCompanionId]?.local : undefined,
    chatId: chat?.id, replying: chat?.replying, lastMessage: messages.find(item => !item.action), appActive, toast: setToast });

  useEffect(() => textQueue.onSent((id, result) => {
    if (thread.chatId.current !== id || chat?.id !== id) return;
    localAgent.sent(id, result.message);
    timeline.accept(result, id);
  }), [textQueue, chat?.id, localAgent.state]);

  async function recallMessage(item: ChatMessage) {
    const targetId = thread.chatId.current;
    const session = thread.session.current;
    if (!targetId || !client.recallMessage || recallPending.current?.session === session) return;
    if (!canRecallMessage(item, Date.now()) || isRecalled(item.id)) {
      setToast(recallErrorMessage(409, "NOT_RECALLABLE"));
      return;
    }
    const request = { session };
    recallPending.current = request;
    const editingText = recallEditingText(item);
    setToast("正在撤回…");
    try {
      const result: ChatRecallResult = await client.recallMessage(targetId, item.id);
      onMessageRecalled?.(targetId, result.message);
      if (session !== thread.session.current) return;
      composer.replyRecalled(item.id);
      timeline.recalled(result);
      const path = favoritePath(item);
      if (path) stickers.drop(path);
      if (editingText) setRecallDraft({ id: item.id, text: editingText });
      setToast("");
    } catch (error) {
      if (session === thread.session.current) setToast(error instanceof ApiProblemError
        ? recallErrorMessage(error.status, error.code) : recallErrorMessage());
    } finally {
      if (recallPending.current === request) recallPending.current = undefined;
    }
  }

  function reeditRecalledMessage() {
    if (!recallDraft || groupReadOnly || voiceBusy) return;
    composer.edit(recallDraft.text);
    setRecallDraft(undefined);
  }

  async function copyMessage(text: string) {
    const session = thread.session.current;
    let copied = false;
    try {
      copied = await setStringAsync(text);
    } catch {
      // A browser may block clipboard access.
    }
    if (session === thread.session.current) {
      setQuoteResult(copied ? "已复制到剪贴板。" : "复制失败，请长按文字手动复制。");
    }
  }

  function startReply(target: QuoteInput, fromMenu = false) {
    if (groupReadOnly || voiceBusy) return;
    setFocusedMessage(undefined);
    composer.replyTo(target, Platform.OS === "ios" && fromMenu ? focus => { afterMenu.current = focus; } : undefined);
  }

  async function addImageToFavorites(image: ChatImage) {
    if (!client.imageStorage || savingImage.current) return;
    const controller = new AbortController();
    savingImage.current = controller;
    setFocusedMessage(undefined);
    try {
      const result = await saveChatImageFavorite(ownerId, image, client.imageStorage, controller.signal);
      if (!controller.signal.aborted) setToast(result === "duplicate" ? "已添加过该表情" : "已添加到收藏表情");
    } catch {
      if (!controller.signal.aborted) setToast("这张图片暂时无法收藏，请重试。");
    } finally {
      if (savingImage.current === controller) savingImage.current = undefined;
    }
  }

  const theme = useMemo(() => resolveChatThemeStyles(themePref, ui, skin.isDark), [themePref, ui, skin.isDark]);
  const title = chat?.title ?? (chat?.members.map(member => member.displayName).join("、") || companionName);
  const speakingIds = chat?.recording ?? [];
  const hasPresence = !localAgent.suppressPresence && (speakingIds.length > 0 || !!chat?.typing.length);
  const directMember = chat?.direct ? chat.members[0] : undefined;
  const profileId = chat ? directMember?.companionId : companionId;
  function beginReport(id: string) {
    setFocusedMessage(undefined);
    setReportNotice("");
    composer.close();
    setReportSelection([id]);
  }

  async function deleteSelected() {
    if (deleting || !chat || !selectedItems.length) return;
    setDeleting(true);
    const ids = selectedItems.map(item => item.id);
    const session = thread.session.current;
    try {
      await client.deleteLocalMessages(chat.id, ids);
      if (session !== thread.session.current) return;
      timeline.removed(ids);
      if (composer.reply?.messageId && ids.includes(composer.reply.messageId)) composer.dropReply();
      if (playback && ids.includes(playback.id)) stopPlayback();
      endSelection();
      onLocalDelete();
    } catch {
      if (session === thread.session.current) setDeleteError("未能保存删除记录，请重试。");
    } finally { setDeleting(false); }
  }

  const failedText = textRows.find(row => row.key === failureKey && row.state === "failed");
  const failedMedia = mediaRows.find(row => row.request.key === failureKey && row.state === "failed");
  const returnable = failedText?.text ?? (failedMedia?.request.kind === "message" ? failedMedia.request.text : "");
  const expired = failedText?.replyId && (isRecalled(failedText.replyId) || isUnavailableShare(failedText.replyId));
  const direct = !!chat?.direct;
  const chatId = chat?.id;
  const rowPage = useMemo<RowPage>(() => ({
    client, chatId, direct, ownerId, ownerName, ownerAvatar, theme, maxBubbleWidth, groupReadOnly, voiceBusy, selecting,
    remindersSilent, resolveSharedImage, stickerShown: stickers.shown,
  }), [client, chatId, direct, ownerId, ownerName, ownerAvatar, theme, maxBubbleWidth, groupReadOnly, voiceBusy, selecting,
    remindersSilent, resolveSharedImage, stickers.shown]);
  const rowActions = useRef<RowActions>(null!);
  rowActions.current = {
    openProfile: id => onOpenProfile(id, chat?.direct ? chat.id : undefined),
    openConnection: id => { if (chat) onOpenSettings(chat.id, id, true); },
    openShare: share => onOpenCommunityShare?.(share),
    openPhoto: setLightboxPhoto,
    toast: setToast,
    report: beginReport,
    clearNotice: () => setQuoteResult(""),
    focus: setFocusedMessage,
    held: id => setLongPressPulse(prev => ({ id, seq: (prev?.seq ?? 0) + 1 })),
    tapped(id) {
      const now = Date.now();
      if (lastTapRef.current && lastTapRef.current.id === id && now - lastTapRef.current.time < 280) {
        lastTapRef.current = null;
        setLikedIds(prev => ({ ...prev, [id]: !prev[id] }));
        setHeartPulse(prev => ({ id, seq: (prev?.seq ?? 0) + 1 }));
        triggerCompanionPresence();
      } else {
        lastTapRef.current = { id, time: now };
      }
    },
    copy: text => void copyMessage(text),
    quote: startReply,
    findQuoted: id => void loadOlder(id),
    retry: id => { if (!groupReadOnly) void timeline.retry(id); },
    reedit: reeditRecalledMessage,
    play: id => { if (chat) void toggle(id, () => client.messageAudio!(chat.id, id)); },
    toggleTranscript: id => setExpandedVoiceIds(prev => ({ ...prev, [id]: !prev[id] })),
    handleFailure: setFailureKey,
    select: id => (multi ? setMulti : setReportSelection)(current => {
      if (!current) return current;
      if (current.includes(id)) return current.filter(entry => entry !== id);
      return multi || current.length < MAX_CHAT_REPORT_MESSAGES ? [...current, id] : current;
    }),
  };

  /** What about this message can differ from one drawing to the next, each a plain value: MessageRow is drawn again only when one of them does. */
  function renderMessage({ item, index }: { item: ChatMessage; index: number }) {
    const isMine = item.companionId === null;
    const sender = isMine ? undefined : chat?.members.find(member => member.companionId === item.companionId);
    const selected = (multi ?? reportSelection)?.includes(item.id) === true;
    const stickerPath = favoritePath(item);
    const delivery = favorites.find(entry => entry.key === item.id || entry.image.input.path === stickerPath);
    const quotedId = decodeChatContent(item.body).reply?.messageId;
    const playing = playback?.id === item.id ? playback : undefined;
    return <MessageRow item={item} local={local.get(item.id)} page={rowPage} actions={rowActions}
      {...rowPlace(rows, index, id => local.has(id), timeline.unreadDivider)}
      senderName={isMine ? ownerName : sender?.displayName ?? title} senderAvatar={isMine ? ownerAvatar : sender?.avatar}
      highlighted={timeline.highlightedMessage === item.id} selected={selected}
      selectable={selected || !!multi || (reportSelection?.length ?? 0) < MAX_CHAT_REPORT_MESSAGES}
      canRecall={Boolean(chat && client.recallMessage && canRecallMessage(item, Date.now()))}
      reedit={recallDraft?.id === item.id && !groupReadOnly} recent={Date.parse(item.sentAt) > mountTimeRef.current}
      liked={!!likedIds[item.id]} heldTimes={longPressPulse?.id === item.id ? longPressPulse.seq : 0}
      likedTimes={heartPulse?.id === item.id ? heartPulse.seq : 0}
      voiceStatus={playing?.status} transcript={!!expandedVoiceIds[item.id]}
      voiceLeft={playing?.status === "playing" && playing.duration && playing.currentTime !== undefined
        ? Math.max(1, Math.ceil(playing.duration - playing.currentTime)) : undefined}
      quoteGone={!quotedId ? undefined : isRecalled(quotedId) ? "recalled" : isUnavailableShare(quotedId) ? "unavailable" : undefined}
      retrying={timeline.retrying.has(item.id)}
      quotaText={item.status === "FAILED" && item.failure === "QUOTA"
        ? quotaMessage(quotaId === item.id && quotaWallet?.messageId === item.id ? quotaWallet.wallet : undefined, item, Date.now()) : undefined}
      deliveryKey={delivery?.key} delivery={delivery?.status}
      stickerFading={!!stickers.fading && !!item.images?.some(image => image.path === stickers.fading)}
      stickerPreview={stickerPath && (delivery?.image.input.path === stickerPath ? delivery.image.previewUri : stickers.preview(stickerPath))} />;
  }

  return (
    <View ref={screenRef} collapsable={false} onLayout={keyboard.measure} style={styles.root}>
    <View style={[styles.root, keyboard.overlap > 0 && { paddingBottom: keyboard.overlap }]}>
      <ChatBackdrop theme={theme} />
      <ChatHeader onBack={selecting ? endSelection : onBackToHome} label={selecting ? "取消多选" : backLabel}
        onMore={chat ? () => { Keyboard.dismiss(); onOpenSettings(chat.id, directMember?.companionId); } : undefined}
        disabled={voiceBusy || loading}>
          <Pressable
            disabled={!profileId}
            accessibilityRole={profileId ? "button" : undefined}
            accessibilityLabel={profileId ? `${title}，${aiIdentity(chat?.direct !== false)}，查看主页` : undefined}
            onPress={profileId ? () => onOpenProfile(profileId, chat?.direct ? chat.id : undefined) : undefined}
            style={({ pressed }) => [styles.titleBlock, profileId && pressed && { opacity: 0.72 }]}
          >
            <View style={styles.headerAvatarWrap}>
              {!reducedMotion && (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.avatarRippleRing,
                    {
                      borderColor: ui.accent,
                      opacity: avatarRipple.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.55, 0] }),
                      transform: [{ scale: avatarRipple.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.48] }) }],
                    },
                  ]}
                />
              )}
              <Animated.View style={{
                transform: [{ rotate: avatarTilt.interpolate({ inputRange: [-1, 0, 1], outputRange: ["-6deg", "0deg", "6deg"] }) }],
              }}>
                <ChatAvatar entityId={directMember?.companionId} name={title} avatar={directMember?.avatar} size={30} />
              </Animated.View>
            </View>
            <View style={styles.titleCopy}>
              <HeaderTitleSwap
                title={title}
                replying={hasPresence}
                statusText={speakingIds.length > 0 ? "正在说话…" : "正在输入…"}
                reducedMotion={reducedMotion}
                titleStyle={styles.titleText}
                typingColor={ui.accentInk}
              />
              <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={styles.identityText}>{aiIdentity(chat?.direct !== false)}</Text>
            </View>
          </Pressable>
      </ChatHeader>

      {error ? (
        <View style={styles.errorBanner}>
          <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
          {chat && <CommunityButton label="收起提示" onPress={timeline.dismissError} />}
          {!chat && !loading && <CommunityButton label="重新加载" onPress={() => {
            composer.keepDraft();
            onReload();
          }} />}
        </View>
      ) : null}

      {quoteResult && !quote && !voiceMenuMsg ? (
        <Text accessibilityLiveRegion="polite" style={styles.quoteResult}>{quoteResult}</Text>
      ) : null}

      {reportNotice !== "" && <Text accessibilityLiveRegion="polite" style={styles.quoteResult}>{reportNotice}</Text>}
      {loading && !messages.length ? (
        <ScreenSkeleton variant="chat" label="正在读取聊天消息" />
      ) : (
        <View style={styles.timeline}>
        <FlatList
          ref={timeline.list}
          data={rows}
          style={styles.timeline}
          maintainVisibleContentPosition={KEEP_VISIBLE_MESSAGE}
          viewabilityConfig={CHAT_VIEWABILITY}
          onViewableItemsChanged={timeline.onViewableItemsChanged}
          onScrollBeginDrag={() => {
            floatingDate.dragged();
            // A long way back takes seconds: the finger wins over it.
            timeline.stopJump();
          }}
          {...floatingDate.list}
          onScroll={event => {
            const offset = Math.abs(event.nativeEvent.contentOffset.y);
            floatingDate.scrolled(timeline.scrolledTo(offset), offset);
          }}
          scrollEventThrottle={100}
          onScrollToIndexFailed={timeline.onScrollToIndexFailed}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          inverted
          keyExtractor={timelineKey}
          contentContainerStyle={styles.listContent}
          onEndReached={() => { if (!olderError) void loadOlder(); }}
          onEndReachedThreshold={0.2}
          ListEmptyComponent={!chat || loading || error || mediaRows.length || textRows.length ? undefined :
            timeline.readFailed ? <Text style={styles.quoteResult}>本机暂无这段记录，联网后自动更新</Text> :
            // TA is writing the first word: an invitation to speak first would cross with it.
            chat.replying ? undefined : <GlassEmptyState
              icon="chatbubble-ellipses-outline"
              title={groupReadOnly ? "还没有群聊消息。" : `和${title}打个招呼吧`}
              compact
            />
          }
          ListFooterComponent={
            olderError ? <View style={styles.historyError}>
              <Text accessibilityRole="alert" style={styles.errorText}>{olderError}</Text>
              <CommunityButton label="重试加载历史消息" onPress={() => void loadOlder()} />
            </View> : timeline.loadingOlder
              ? <View style={styles.historySpinner}><DewdropLoader size="sm" /></View> : undefined
          }
          renderItem={renderMessage}
        />
        {floatingDate.label && appActive && (
          <Animated.View pointerEvents="none" style={[styles.floatingDateWrap, { opacity: floatingDate.opacity }]}>
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Text style={[styles.floatingDateText, { color: ui.ink }]}>{floatingDate.label}</Text>
          </Animated.View>
        )}
        <ReturnToLatestPill
          visible={timeline.showReturnToLatest || timeline.newMessageCount > 0}
          newMessageCount={timeline.newMessageCount}
          glassTint={glassTint}
          reducedMotion={reducedMotion}
          onPress={() => {
            hapticImpactLight();
            timeline.returnToLatest(!reducedMotion);
          }}
        />
        </View>
      )}
      <ChatHeaderFade theme={theme} top={keyboard.top} />

      <BottomSheet visible={!!chat && !!(failedText || failedMedia)} title="发送未完成" onClose={() => setFailureKey(undefined)}>
        <Text style={styles.mutedText}>{expired ? "引用已失效，请复制正文重新发送。" :
          failedText?.state === "failed" ? failedText.reason : failedMedia?.reason}</Text>
        {!expired && failedMedia?.retryable !== false && <CommunityButton label="重新发送" primary
          disabled={groupReadOnly || voiceBusy} onPress={() => {
            if (!chat || !failureKey) return;
            setFailureKey(undefined);
            if (failedMedia) void mediaQueue.retry(chat.id, failureKey).catch(() => undefined);
            else {
              const row = textQueue.removeFailed(chat.id, failureKey);
              if (row) composer.sendAgain(chat.id, row);
            }
          }} />}
        {!!returnable && <CommunityButton label={failedMedia ? "放回文字修改（图片要重新选）" : "放回输入框修改"} onPress={() => {
          if (!chat || !failureKey) return;
          if (failedMedia) mediaQueue.clear(chat.id, failureKey);
          else textQueue.removeFailed(chat.id, failureKey);
          setFailureKey(undefined);
          composer.putBack(returnable);
        }} />}
        <CommunityButton label="删除" onPress={() => {
          if (!chat || !failureKey) return;
          if (failedMedia) mediaQueue.clear(chat.id, failureKey);
          else textQueue.removeFailed(chat.id, failureKey);
          setFailureKey(undefined);
        }} />
      </BottomSheet>
      {previewIds && chat && <ChatExcerptSheet key={chat.id} messages={selectedItems} ids={previewIds}
        albumName={directMember?.displayName} album={screenshotAlbum(ownerId, chat.direct, directMember?.companionId, albumCompanionId)}
        renderChat={(items, texts, anonymous, ready) => <ScreenshotView items={items} texts={texts} anonymous={anonymous} onReady={ready}
          members={chat.members} title={title} ownerId={ownerId} ownerName={ownerName} ownerAvatar={ownerAvatar}
          theme={theme} maxBubbleWidth={maxBubbleWidth} storage={client.imageStorage} />}
        unavailable={id => isRecalled(id) || isUnavailableShare(id)}
        onClose={() => setPreviewIds(undefined)} />}
      <GlassConfirmSheet visible={confirmDelete} title={`删除 ${selectedItems.length} 条消息？`}
        message={deleteError || "只在这台设备上不再显示，其他设备仍可看到，家机也仍会读到。"} danger busy={deleting}
        confirmLabel="删除" onConfirm={() => void deleteSelected()} onClose={() => setConfirmDelete(false)} />
      {forwardIds && chat && <ForwardSheet chooseMode={!!multi} ids={forwardIds} targets={forwardTargets}
        source={messages.filter(item => forwardIds.includes(item.id) && !isRecalled(item.id) && !isUnavailableShare(item.id))
          .map(message => ({ message, speaker: message.companionId === null ? ownerName :
            chat.members.find(member => member.companionId === message.companionId)?.displayName ?? title }))}
        onClose={() => setForwardIds(undefined)} onSent={name => { endSelection(); setToast(`已转发给 ${name}`); }} />}
      <ChatDepthFocusMenu
        onForward={focusTarget?.status === "SENT" && !voiceBusy && !focusTarget.action && !focusTarget.audio && !focusTarget.images?.length ? () => {
          const open = () => setForwardIds([focusTarget.id]);
          if (Platform.OS === "ios") afterMenu.current = open;
          else open();
          setFocusedMessage(undefined);
          Keyboard.dismiss();
        } : undefined}
        onMultiSelect={focusTarget?.status === "SENT" && !voiceBusy && !composer.pickingPhotos ? () => {
          setFocusedMessage(undefined);
          composer.close();
          setMulti([focusTarget.id]);
        } : undefined}
        visible={Boolean(activeFocus)}
        onRecall={focusTarget && client.recallMessage && canRecallMessage(focusTarget, Date.now()) ? () => {
          setFocusedMessage(undefined);
          void recallMessage(focusTarget);
        } : undefined}
        image={menuImage}
        onFavoriteImage={client.imageStorage ? addImageToFavorites : undefined}
        quote={quote}
        voiceMenuMsg={voiceMenuMsg}
        reportMenuId={reportMenuId}
        quoteResult={quoteResult}
        groupReadOnly={groupReadOnly}
        voiceBusy={voiceBusy}
        expandedVoiceIds={expandedVoiceIds}
        glassTint={glassTint}
        reducedMotion={reducedMotion}
        onClose={() => {
          setFocusedMessage(undefined);
        }}
        onCopy={(text) => {
          setFocusedMessage(undefined);
          void copyMessage(text);
        }}
        onDismiss={() => {
          const focus = afterMenu.current;
          afterMenu.current = undefined;
          if (appActive) focus?.();
        }}
        onQuoteToInput={() => {
          if (quote) startReply(quote, true);
          else if (voiceMenuMsg && chat && voiceMenuMsg.body) {
            const speaker = voiceMenuMsg.companionId === null ? ownerName
              : chat.members.find(member => member.companionId === voiceMenuMsg.companionId)?.displayName ?? title;
            const body = displayChatContent(voiceMenuMsg.body, voiceMenuMsg.share).text;
            if (!body) return;
            startReply({ chatId: chat.id, messageId: voiceMenuMsg.id, speaker, text: body, sentAt: voiceMenuMsg.sentAt }, true);
          }
        }}
        onToggleVoiceText={(id) => {
          setExpandedVoiceIds(prev => ({ ...prev, [id]: !prev[id] }));
          setFocusedMessage(undefined);
        }}
        onReport={(id) => beginReport(id)}
      />

      {multi && chat && <View style={styles.composerWrap}>
        <MessageSelectionBar count={selectedItems.length} onForward={() => setForwardIds(multi)} canCapture={canCapture} endSelection={endSelection}
          onCapture={() => setPreviewIds(selectedItems.map(item => item.id))}
          onDelete={() => { setDeleteError(""); setConfirmDelete(true); }} />
        {!!selectedItems.length && !canCapture && <Text style={styles.mutedText}>请取消选择动态卡片、互动或失效消息后再生成截图。</Text>}
      </View>}
      {reportSelection && chat && client.reportChat && (
        <>
          <View style={styles.composerWrap}>
            <Text style={styles.mutedText}>已选 {reportSelection.length}/{MAX_CHAT_REPORT_MESSAGES} 条。仅提交选中的消息。</Text>
            <View style={styles.reportButtons}>
              <CommunityButton label="取消" onPress={() => setReportSelection(undefined)} />
              <CommunityButton label="下一步" primary disabled={!reportSelection.length} onPress={() => setReportFormOpen(true)} />
            </View>
          </View>
          <ChatReportForm key={chat.id} visible={reportFormOpen} messageIds={reportSelection}
            send={(input, key) => client.reportChat!(chat.id, input, key)} onClose={() => setReportFormOpen(false)}
            onSubmitted={() => {
              setReportFormOpen(false);
              setReportSelection(undefined);
              setReportNotice("已提交，处理结果会在意见反馈里告诉你");
            }} />
        </>
      )}

      {!selecting && groupReadOnly && (
        <View>
          <Text style={styles.quoteResult}>{featureLoadNotice ?? "群聊暂未开放发言，可以查看记录或删除会话。"}</Text>
          {retryFeatures && <CommunityButton label="重试读取功能状态" onPress={retryFeatures} />}
        </View>
      )}
      <Composer composer={composer} hidden={!!selecting || groupReadOnly} client={client} chat={chat} ownerId={ownerId} appActive={appActive}
        keyboardVisible={keyboard.visible} sendingMedia={pending} onRecord={stopPlayback} toast={setToast} />
      <TopGlassToast topOffset={CHAT_HEADER_HEIGHT + SPACING.gridGap} message={toast || undefined} onHide={clearToast} />
      <MediaLightbox
        visible={Boolean(lightboxUri)}
        footer={lightboxUri && lightboxPhoto ? (
          <ChatPhotoActions key={lightboxPhoto.path} uri={lightboxUri} path={lightboxPhoto.path}
            available={() => !isRecalled(lightboxPhoto.messageId)} />
        ) : undefined}
        items={lightboxUri ? [{
          key: lightboxUri,
          render: () => <ExpoImage source={{ uri: lightboxUri }} contentFit="contain" style={{ width: "100%", height: "100%" }} />,
        }] : []}
        onClose={() => setLightboxPhoto(undefined)}
      />
    </View>
    </View>
  );
}
