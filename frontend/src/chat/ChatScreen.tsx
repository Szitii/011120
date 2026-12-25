import { clearChatUnreadReminder } from "../messages/chat-preferences";
import { useSyncExternalStore } from "react";
import { poll } from "../state/polling";
import { opticalIcon } from "../components/optical-icon";
import { localBinding, type CompanionModes } from "../onboarding/companion-setup";
import { getLocalAgentStatus, keyDaysLabel, keyDaysLeft, LOCAL_AGENT_OFFLINE_NOTICE, LOCAL_AGENT_REPLY_TIMEOUT_MS, LOCAL_AGENT_TIMEOUT_NOTICE, localAgentReplyState } from "./local-agent";
import { applyChatRecall, canRecallMessage, mergeChatMessages, retainUnchangedTimeline, projectChatHead, recallEditingText, recalledReply, recallErrorMessage } from "./chat-recall";
import type { FavoriteDeliveryStatus } from "./favorite-delivery";
import { CommunityShareCard, type ResolveSharedImage } from "./CommunityShareCard";
import { SHARE_UNAVAILABLE, type CommunityShareTarget } from "../community/share-message";
import * as ImagePicker from "expo-image-picker";
import { Image as ExpoImage } from "expo-image";
import { preparePostImage, randomUuidLower, readMediaBytes } from "../community/imagePrep";
import { ChatReportForm, MAX_CHAT_REPORT_MESSAGES } from "./ChatReportForm";
import { ChatHistoryImage } from "./ChatHistoryImage";
import { chatImageMime, discardChatImages, MAX_CHAT_IMAGES, type ChatImageDraft } from "./chat-images";
import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import type { UiPalette } from "../theme/skinTokens";
import { bubbleCorners } from "../theme/chatBubbles";
import { ChatPhotoActions } from "./ChatPhotoActions";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Easing,
  FlatList,
  Keyboard,
  Platform,

  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Modal } from "../components/AppModal";
import { Pressable } from "../components/TouchTarget";
import { setStringAsync } from "expo-clipboard";
import { BlurView } from "expo-blur";
import { isPureEmojiMessage, chatStyles, ChatHeader, ChatInputPill, ChatBackdrop, ChatHeaderFade,
  CHAT_BUBBLE_WIDTH_FRACTION, CHAT_HEADER_HEIGHT, INPUT_MIN_HEIGHT, INPUT_RADIUS, COMPOSER_TOOL_STEP } from "./ChatSurface";
import { mergePendingTimeline, pendingTimelineMessage } from "./pending-timeline";
import type { TextOutboxRow } from "./textOutbox";
import type { MediaRow } from "./mediaOutbox";
import { ForwardSheet, RecordCard, type ForwardTargets } from "./ForwardSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { MOTION_SPRING, motionTokens, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticImpactMedium } from "../utils/haptics";
import { opticalCapsulePadding } from "../components/OpticalCapsule";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, ChatImage, ChatMessage, ChatRecallResult, ChatSendResult, ChatVoiceInput, Wallet } from "../../../contracts/chat";
import { AI_VOICE_MARK, aiIdentity, aiVoiceLabel } from "./ai-identity";
import { chatActivityFeedback } from "./chat-activity";
import { chatReminderLabel, remindersChanged } from "./reminders";
import { connectionFailureMessage } from "./connection-failure";
import { formatChatAction } from "./actions";
import { chatDay, chatTimeDivider } from "./message-time";
import { compareChatMessages, firstUnreadMessageId, incomingChatMessages, visibleUnreadMessageId } from "./unread";
import type { HistorySelection } from "./history-search";
import { prepareBatch } from "./photoBatch";
import { withRequestDeadline } from "../state/request-deadline";
import { makeIdempotencyKey } from "./client";
import type { ReadReceiptStore } from "./readReceiptCompensation";
import { chatDraftKey, type ChatDraftStore } from "./draftStore";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { MediaLightbox } from "../components/MediaLightbox";
import { StableAvatar } from "../components/StableAvatar";
import { PressableScale } from "../components/PressableScale";
import { TopGlassToast } from "../components/TopGlassToast";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import type { QuoteInput } from "../album/store";
import { CommunityButton } from "../community/components";
import { VoiceComposer } from "./VoiceComposer";
import { browserRecording } from "./recording";
import { VoiceWaveLine } from "./VoiceWaveLine";
import { ChatBubbleMotionRow } from "./ChatBubbleMotionRow";
import { AttachmentBloomMenu } from "./AttachmentBloomMenu";
import type { FavoriteEmoji } from "./favorite-emoji-index";
import { saveChatImageFavorite } from "./favorite-emoji-store";
import { voiceAvailability, type withLocalMessages } from "./localMessages";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { BottomSheet } from "../components/BottomSheet";
import { MessageSelectionBar } from "./MessageSelectionBar";
import { ChatExcerptSheet } from "./ChatExcerptSheet";
import { selectedMessages, screenshotAlbum, screenshotContent } from "./excerpt";
import { displayChatContent, encodeChatReply, FAVORITE_STICKER_BODY, HIDDEN_CHAT_TOOL_CONTENT, isFavoriteSticker, MAX_CHAT_BODY, unavailableShareReply, type ChatReply } from "./chat-content";
import { floatingDateDuringScroll } from "./chat-viewport";
import { useChatKeyboard } from "./useChatKeyboard";
import { ChatDraftInput } from "./ChatDraftInput";
import { createDraftText } from "./draft-text";
import { ChatEmojiPanel } from "./ChatEmojiPanel";
import { insertChatEmoji, type ComposerSelection } from "./emoji";
import { quotaMessage } from "../wallet/wallet";
import { useVoicePlayback } from "./useVoicePlayback";
import { hasConnectionIssue, isConnectionError } from "../state/connection-status";
import { useAppIsActive } from "../state/useAppIsActive";
import {
  loadChatTheme,
  resolveChatThemeStyles,
  type ChatThemePreference,
} from "../theme/chatThemes";


const replyFailureMessages = {
  UNAVAILABLE: "当前没有可用模型，家机暂时无法回复。",
  DISABLED: "平台今天的用量满了，或者模型暂停了，请稍后再来。",
  ERROR: "这条回复没发出来，可以重试",
};

const MAX_MESSAGE_LENGTH = MAX_CHAT_BODY;
// Narrow inline composers should make room before text turns into a tall column.
const EXPANDED_DRAFT_CHARS = 24;
const RETURN_TO_LATEST_SCROLL_DISTANCE = 360;
const LATEST_SCROLL_DISTANCE = 24;
const REPLY_POLL_MS = 1_500;
const IDLE_CHAT_POLL_MS = 10_000;
const CHAT_VIEWABILITY = { viewAreaCoveragePercentThreshold: 10 };
const KEEP_VISIBLE_MESSAGE = { minIndexForVisible: 0, autoscrollToTopThreshold: LATEST_SCROLL_DISTANCE };
const messageAnchorId = (id: string) => `chat-message-anchor-${id}`;
type ViewableMessages = NonNullable<React.ComponentProps<typeof FlatList<ChatMessage>>["onViewableItemsChanged"]>;

type MessageFocus = { messageId: string; reportable: boolean; quote?: QuoteInput; voice?: ChatMessage; image?: ChatImage };
type FavoriteSend = { image: ChatImageDraft; key: string; sentAt: string };
type FavoriteDelivery = { send: FavoriteSend; status: FavoriteDeliveryStatus };
const favoritePath = (message: ChatMessage) => isFavoriteSticker(message) ? message.images?.[0]?.path : undefined;
const timelineKey = (message: ChatMessage) => favoritePath(message) ?? message.id;
export function ChatScreen({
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
}: {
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
}) {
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
  const sendPlaneAnim = useRef(new Animated.Value(0)).current;
  const sendBtnScale = useRef(new Animated.Value(0)).current;
  const plusRotateAnim = useRef(new Animated.Value(0)).current;
  const { playback, toggle, stop: stopPlayback } = useVoicePlayback(visible);
  const [floatingDate, setFloatingDate] = useState<string>();
  const dateUntil = useRef(0);
  const scrollMotion = useRef<"idle" | "drag" | "momentum">("idle");
  const floatingDateOpacity = useRef(new Animated.Value(0)).current;
  const floatingDateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const topVisibleSentAtRef = useRef<string | undefined>(undefined);
  const avatarTilt = useRef(new Animated.Value(0)).current;
  const avatarRipple = useRef(new Animated.Value(0)).current;
  const appActive = useAppIsActive() && visible;
  const wasActive = useRef(appActive);
  const summary = useCallback(() => client.summary(initialChatId, companionId) ??
    (initialChatId ? client.cachedChat(initialChatId) : undefined), [client, initialChatId, companionId]);
  const [chat, setChat] = useState<Chat | null>(() => summary() ?? null);
  const reminderChatId = chat?.id ?? initialChatId;
  useEffect(() => {
    if (reminderChatId) void clearChatUnreadReminder(ownerId, reminderChatId).catch(() => undefined);
  }, [ownerId, reminderChatId]);
  const mediaQueue = draftStore.mediaOutbox;
  const readMedia = () => mediaQueue.list(chat?.id ?? initialChatId ?? "");
  const mediaRows = useSyncExternalStore(mediaQueue.subscribe, readMedia, readMedia);
  const isGroup = chat?.direct === false;
  const groupReadOnly = isGroup && !groupSendEnabled;
  const readSnapshot = useCallback(() => {
    const seed = summary();
    const cached = initialChatId ? client.localHistory?.().get(initialChatId)
      : seed ? client.localHistory?.().get(seed.id) : undefined;
    return mergeChatMessages(cached ?? [], seed?.lastMessage ? [seed.lastMessage] : [],
      client.isMessageRecalled, client.isShareUnavailable).slice(0, 40);
  }, [client, initialChatId, summary]);
  const [messages, setMessages] = useState<ChatMessage[]>(readSnapshot);
  const recalledIds = useMemo(() => new Set(messages.filter(item => item.status === "RECALLED").map(item => item.id)), [messages]);
  const isRecalled = useCallback((id: string) => recalledIds.has(id)
    || !!client.isMessageRecalled?.(id), [client, recalledIds]);
  const unavailableShares = useMemo(() => new Set(messages.filter(item => item.share?.available === false).map(item => item.id)), [messages]);
  const isUnavailableShare = (id: string) => unavailableShares.has(id) || !!client.isShareUnavailable?.(id);
  const lightboxUri = lightboxPhoto && !isRecalled(lightboxPhoto.messageId) ? lightboxPhoto.uri : undefined;
  useEffect(() => {
    if (playback?.id && isRecalled(playback.id)) stopPlayback();
  }, [isRecalled, playback?.id, stopPlayback]);
  const confirmedStickers = useRef(new Map<string, ChatImageDraft>());
  const [fadingSticker, setFadingSticker] = useState<string>();
  const finishFavoriteDelivery = useCallback((path: string) => {
    setFadingSticker(value => value === path ? undefined : value);
  }, []);
  useEffect(() => {
    if (!chat?.id) return;
    const stickers = confirmedStickers.current;
    const stop = mediaQueue.onFavoritePreview(chat.id, image => {
      stickers.set(image.input.path, image);
      setFadingSticker(image.input.path);
    });
    return () => {
      stop();
      for (const image of stickers.values()) image.revokePreview?.();
      stickers.clear();
    };
  }, [chat?.id, mediaQueue]);
  const favorites = useMemo(() => mediaRows.flatMap<FavoriteDelivery>(row => {
    if (row.request.kind !== "favorite") return [];
    const { images, key, sentAt } = row.request;
    return [{ send: { image: images[0], key, sentAt }, status: row.state }];
  }), [mediaRows]);
  const unavailableGroup = isGroup && mediaRows.some(row => row.invalidState);
  useEffect(() => {
    if (unavailableGroup) onAvailabilityChanged();
  }, [unavailableGroup]);
  const latestFetched = useRef<ChatMessage | undefined>(undefined);
  const [unreadDivider, setUnreadDivider] = useState<string>();
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [viewedIds, setViewedIds] = useState<ReadonlySet<string>>(() => new Set());
  const latestOffset = useRef(0);
  const waitingForUnread = useRef<string | undefined>(undefined);
  const visibleAnchor = useRef<string | undefined>(undefined);
  const webAnchor = useRef<{ id: string; top: number } | "latest" | undefined>(undefined);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [bootstrapRevision, setBootstrapRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const [showReturnToLatest, setShowReturnToLatest] = useState(false);
  const messageList = useRef<FlatList<ChatMessage>>(null);
  const historySelectionRef = useRef(historySelection);
  const onHistoryAppliedRef = useRef(onHistoryApplied);
  onHistoryAppliedRef.current = onHistoryApplied;
  const [highlightedMessage, setHighlightedMessage] = useState<string>();
  const jump = useRef<{ id: string; attempts: number; stuck: number; measured: number; kind: "search" | "unread" } | undefined>(undefined);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const textQueue = draftStore.outbox;
  const textRows = useSyncExternalStore(textQueue.subscribe, () => textQueue.read(chat?.id ?? ""), () => textQueue.read(""));
  const localDeliveries = useMemo(() => {
    const rows = new Map<string, { kind: "text"; row: TextOutboxRow } | { kind: "media"; row: MediaRow }>();
    if (!chat?.id) return rows;
    const confirmed = new Set(messages.map(item => item.id));
    for (const row of textRows) {
      if (!confirmed.has(row.key) && !textQueue.arrived(row, messages)) rows.set(row.key, { kind: "text", row });
    }
    for (const row of mediaRows) {
      if (row.request.kind !== "favorite" && !confirmed.has(row.request.key)) {
        rows.set(row.request.key, { kind: "media", row });
      }
    }
    return rows;
  }, [chat?.id, messages, textQueue, textRows, mediaRows]);
  const visibleMessages = useMemo(() => {
    const visible = messages.filter((item, index) => {
      if (!item.action || item.companionId !== null) return true;
      const newer = messages[index - 1];
      return !(newer?.action && newer.companionId === null);
    });
    const pending = favorites.flatMap<ChatMessage>(({ send }) => {
      if (messages.some(message => favoritePath(message) === send.image.input.path)) return [];
      const { path, width, height } = send.image.input;
      return [{ id: send.key, companionId: null, sentAt: send.sentAt, body: FAVORITE_STICKER_BODY,
        mentions: [], status: "SENT", failure: null, retryable: false,
        images: [{ path, width: width ?? null, height: height ?? null, seen: null }] }];
    });
    for (const [key, entry] of localDeliveries) {
      const createdAt = entry.kind === "text" ? entry.row.createdAt :
        entry.row.createdAt ?? (entry.row.request.kind === "voice" ? undefined : entry.row.request.sentAt);
      pending.push(pendingTimelineMessage(key, createdAt));
    }
    return mergePendingTimeline(visible, pending);
  }, [favorites, messages, localDeliveries]);
  useEffect(() => {
    if (!chat) return;
    if (textRows.some(row => row.state === "failed")) textQueue.reconcile(chat.id, messages);
    if (mediaRows.some(row => row.state === "failed")) mediaQueue.reconcile(chat.id, messages);
  }, [chat, mediaQueue, mediaRows, messages, textQueue, textRows]);

  const renderedMessages = useRef(visibleMessages);
  renderedMessages.current = visibleMessages;
  const scrollToMessage = useCallback(() => {
    const target = jump.current;
    if (!target || !messageList.current) return;
    const index = renderedMessages.current.findIndex(message => message.id === target.id);
    if (index < 0) return;
    const attempts = target.attempts;
    messageList.current.scrollToIndex({ index, viewPosition: target.kind === "unread" ? 1 : 0.5, animated: false });
    if (jump.current === target && target.attempts === attempts) jump.current = undefined;
  }, []);
  function stopJump() {
    clearTimeout(jumpTimer.current);
    jump.current = undefined;
    waitingForUnread.current = undefined;
  }
  const jumpId = jump.current?.id;
  const jumpIndex = jumpId ? visibleMessages.findIndex(message => message.id === jumpId) : -1;
  useEffect(() => {
    if (loading || !jump.current || jumpIndex < 0) return;
    const target = jump.current;
    const frame = requestAnimationFrame(() => {
      if (jump.current === target) scrollToMessage();
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, jumpId, jumpIndex, scrollToMessage]);

  useEffect(() => () => {
    clearTimeout(jumpTimer.current);
    clearTimeout(floatingDateTimer.current);
  }, []);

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

  // Which rows are on screen only matters here while something is unread; the page is not drawn again for it otherwise.
  const viewed = useRef<ReadonlySet<string>>(new Set());
  const unread = useRef(false);
  unread.current = !!chat?.unreadCount;
  useEffect(() => { if (chat?.unreadCount) setViewedIds(viewed.current); }, [chat?.unreadCount]);
  const onViewableMessages = useCallback<ViewableMessages>(({ viewableItems }) => {
    const visible = viewableItems.filter(row => row.isViewable);
    const ids = new Set<string>(visible.map(row => row.item.id));
    const topRow = visible[visible.length - 1];
    if (topRow?.item?.sentAt) topVisibleSentAtRef.current = topRow.item.sentAt;
    if (waitingForUnread.current && !ids.has(waitingForUnread.current)) return;
    waitingForUnread.current = undefined;
    visibleAnchor.current = ids.values().next().value;
    viewed.current = ids;
    if (unread.current) setViewedIds(ids);
  }, []);

  useLayoutEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const anchor = webAnchor.current;
    webAnchor.current = undefined;
    if (!anchor) return;
    if (anchor === "latest") {
      if (latestOffset.current <= LATEST_SCROLL_DISTANCE) {
        messageList.current?.scrollToOffset({ offset: 0, animated: false });
      }
      return;
    }
    const row = document.getElementById(messageAnchorId(anchor.id));
    const scroller = messageList.current?.getScrollableNode();
    if (!row || !(scroller instanceof HTMLElement)) return;
    // Inverted Web lists move the row down as the scroll offset increases.
    scroller.scrollTop += anchor.top - row.getBoundingClientRect().top;
  }, [messages]);

  const pending = mediaRows.some(row => row.state === "sending" && row.request.kind !== "favorite");
  const [failureKey, setFailureKey] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [voiceCapability, setVoiceStatus] = useState<boolean>();
  const offline = useRef(false);
  const [readFailed, setReadFailed] = useState(false);
  const checkingVoice = useRef(false);
  const voiceInput = (Platform.OS !== "web" || browserRecording() !== undefined) && !!client.sendVoice;
  const voiceEnabled = voiceAvailability(voiceCapability, voiceFeature);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [tray, setTray] = useState<"none" | "emoji" | "attachments">("none");
  const [themePref, setThemePref] = useState<ChatThemePreference>({ bubbleSkin: "auto", background: "auto" });

  useEffect(() => {
    const target = tray === "attachments" ? 1 : 0;
    if (reducedMotion) {
      plusRotateAnim.setValue(target);
      return;
    }
    Animated.spring(plusRotateAnim, {
      toValue: target,
      ...MOTION_SPRING.snappy,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [tray, plusRotateAnim, reducedMotion]);

  useEffect(() => {
    if (!voiceInput || !appActive) return;
    let current = true;
    void client.listVoices?.().then(result => {
      if (current) { offline.current = false; setVoiceStatus(result.input); }
    }).catch(error => {
      if (current && isConnectionError(error)) offline.current = true;
    });
    return () => { current = false; };
  }, [appActive, client, voiceInput]);

  useEffect(() => {
    const id = chat?.id ?? initialChatId;
    // Its look may have been changed on the settings page above.
    if (!id || !visible) return;
    let current = true;
    void loadChatTheme(ownerId, id).then(pref => { if (current) setThemePref(pref); });
    return () => { current = false; };
  }, [chat?.id, initialChatId, ownerId, visible]);

  const initialDraftKey = initialChatId
    ? chatDraftKey(ownerId, { chatId: initialChatId })
    : companionId
      ? chatDraftKey(ownerId, { companionId })
      : undefined;
  const [draftText] = useState(() => createDraftText(draftStore.read(initialDraftKey).text));
  const draftFilled = useSyncExternalStore(draftText.subscribe, () => draftText.get().trim() !== "");
  const draftLong = useSyncExternalStore(draftText.subscribe,
    () => draftText.get().includes("\n") || draftText.get().length >= EXPANDED_DRAFT_CHARS);
  const [mentions, setMentions] = useState<string[]>(() => draftStore.read(initialDraftKey).mentions);
  const [mentionOpen, setMentionOpen] = useState(false);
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
  const selecting = reportSelection !== undefined || multi !== undefined;
  const [reply, setReply] = useState<ChatReply>();
  const recallPending = useRef<{ session: number } | undefined>(undefined);
  const [recallDraft, setRecallDraft] = useState<{ id: string; text: string }>();
  const visibleReply = recalledReply(unavailableShareReply(reply, isUnavailableShare), isRecalled);
  const [toast, setToast] = useState("");
  const clearToast = useCallback(() => setToast(""), []);
  const savingImage = useRef<AbortController | undefined>(undefined);
  const [quoteResult, setQuoteResult] = useState("");
  const [inputFocusedState, setInputFocusedState] = useState(false);
  const quoteFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteFocusOnDismiss = useRef<(() => void) | undefined>(undefined);
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const screenRef = useRef<React.ComponentRef<typeof View>>(null);
  const anchorKeyboard = useCallback(() => messageList.current?.scrollToOffset({ offset: 0, animated: false }), []);
  const keyboard = useChatKeyboard(screenRef, inputRef, latestOffset, jump, anchorKeyboard, reducedMotion);
  useEffect(() => keyboard.setVisible(visible), [keyboard.setVisible, visible]);
  const inputFocused = useRef(false);
  const draftSelection = useRef<ComposerSelection | undefined>(undefined);
  const [emojiCaret, setEmojiCaret] = useState<ComposerSelection>();
  useEffect(() => {
    if (appActive) return;
    clearTimeout(floatingDateTimer.current);
    if (quoteFocusTimerRef.current) clearTimeout(quoteFocusTimerRef.current);
    quoteFocusTimerRef.current = null;
    quoteFocusOnDismiss.current = undefined;
    dateUntil.current = 0;
    scrollMotion.current = "idle";
    floatingDateOpacity.setValue(0);
    setFloatingDate(undefined);
  }, [appActive, floatingDateOpacity]);

  const focusAfterPanel = useRef(false);

  useEffect(() => {
    if (!focusAfterPanel.current || tray !== "none" || voiceMode) return;
    focusAfterPanel.current = false;
    inputRef.current?.focus();
  }, [tray, voiceMode]);

  useEffect(() => {
    if (!emojiCaret || tray !== "none" || voiceMode) return;
    const frame = requestAnimationFrame(() => setEmojiCaret(current => current === emojiCaret ? undefined : current));
    return () => cancelAnimationFrame(frame);
  }, [emojiCaret, tray, voiceMode]);

  useEffect(() => {
    if (tray === "none" || !visible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setTray("none");
      return true;
    });
    return () => subscription.remove();
  }, [tray, visible]);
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

  const focusFirst = useRef(autoFocus);
  const chatIdRef = useRef<string | undefined>(initialChatId);
  const sessionRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const inFront = useRef(visible);
  inFront.current = visible;
  const retryingRef = useRef(new Set<string>());
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const pollInFlightRef = useRef(false);
  const reqVersionRef = useRef(0);
  const openingRef = useRef(0);
  const cursorExhaustedRef = useRef(false);
  const [photos, setPhotos] = useState<ChatImageDraft[]>([]);
  const photoDraft = useRef<ChatImageDraft[]>([]);
  const [pickingPhotos, setPickingPhotos] = useState(false);
  const pickingPhotosRef = useRef(false);
  const draftKeyRef = useRef<string | undefined>(initialDraftKey);
  const mentionsRef = useRef(mentions);
  mentionsRef.current = mentions;

  const saveDraft = useCallback((text: string, companionIds: string[]) => {
    draftStore.write(draftKeyRef.current, { text, mentions: companionIds });
  }, [draftStore]);

  const updateDraft = useCallback((text: string) => {
    draftText.set(text);
    saveDraft(text, mentionsRef.current);
  }, [draftText, saveDraft]);

  // Words that come back never replace what was typed since.
  const putBack = useCallback((text: string) => {
    const current = draftText.get();
    updateDraft(current ? `${current}\n${text}` : text);
  }, [draftText, updateDraft]);

  const refusedText = textRows.find(row => row.state === "failed" && row.refused);
  useEffect(() => {
    if (!chat?.id || refusedText?.state !== "failed") return;
    textQueue.removeFailed(chat.id, refusedText.key);
    putBack(refusedText.text);
    setToast(refusedText.reason);
  }, [chat?.id, putBack, refusedText, textQueue]);

  const updateMentions = useCallback((change: (current: string[]) => string[]) => {
    const next = change(mentionsRef.current);
    mentionsRef.current = next;
    setMentions(next);
    saveDraft(draftText.get(), next);
  }, [draftText, saveDraft]);

  const adoptDraftKey = useCallback((targetChatId: string) => {
    const nextKey = chatDraftKey(ownerId, { chatId: targetChatId });
    if (!nextKey || nextKey === draftKeyRef.current) return;
    const restored = draftStore.adopt(draftKeyRef.current, nextKey);
    draftKeyRef.current = nextKey;
    draftText.set(restored.text);
    draftSelection.current = undefined;
    setEmojiCaret(undefined);
    mentionsRef.current = restored.mentions;
    setMentions(restored.mentions);
  }, [draftStore, draftText, ownerId]);

  // The drafts of the last time are read from the phone when the app starts. They never replace words typed since.
  useEffect(() => draftStore.subscribe?.(() => {
    if (draftText.get() || mentionsRef.current.length) return;
    const restored = draftStore.read(draftKeyRef.current);
    draftText.set(restored.text);
    if (restored.mentions.length) setMentions(mentionsRef.current = restored.mentions);
  }), [draftStore, draftText]);

  // A reminder set or cancelled in this chat has to reach the phone's own schedule.
  const reminderMarks = messages.flatMap(item => item.reminder ? `${item.reminder.id}:${item.reminder.status}` : []).join();
  const reminderCompanionId = chat?.direct ? chat.members[0]?.companionId : undefined;
  useEffect(() => {
    if (reminderMarks && reminderCompanionId) remindersChanged(reminderCompanionId);
  }, [reminderMarks, reminderCompanionId]);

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

  const sendingRead = useRef<string | undefined>(undefined);
  const lastRead = useRef<string | undefined>(undefined);
  const messageToRead = chat && visibleUnreadMessageId(messages, chat, viewedIds);
  useEffect(() => {
    if (!client.markRead || !appActive || loading || waitingForUnread.current
      || !chat || chatIdRef.current !== chat.id || !messageToRead) return;
    const chatId = chat.id;
    const key = `${chatId}:${messageToRead}`;
    if (sendingRead.current || lastRead.current === key) return;
    sendingRead.current = key;
    const session = sessionRef.current;
    const readSentAt = messages.find(item => item.id === messageToRead)?.sentAt;

    void client.markRead(chatId, messageToRead).then(updated => {
      void readReceipts?.clearIfCovered("chat", chatId, readSentAt, messageToRead);
      onRead?.();
      if (session !== sessionRef.current) return;
      sendingRead.current = undefined;
      lastRead.current = key;
      setChat(current => current?.id === chatId && current.lastMessage?.id === updated.lastMessage?.id
        ? { ...current, readUpTo: updated.readUpTo, unreadCount: updated.unreadCount } : current);
    }).catch(failure => {
      if (session !== sessionRef.current) return;
      sendingRead.current = undefined;
      if (!(failure instanceof ApiProblemError && [401, 403, 404].includes(failure.status))) {
        lastRead.current = key;
        void readReceipts?.record({ kind: "chat", conversationId: chatId, messageId: messageToRead, sentAt: readSentAt });
        onRead?.();
      }
    });
  }, [client, appActive, loading, chat, messageToRead, messages, onRead, readReceipts]);

  const loadLatest = useCallback(async (targetChatId: string, silent = false, selection?: HistorySelection): Promise<boolean | undefined> => {
    if (silent && pollInFlightRef.current) return;
    const reqVersion = silent ? reqVersionRef.current : ++reqVersionRef.current;
    const current = () => chatIdRef.current === targetChatId && reqVersion === reqVersionRef.current;
    const opening = silent ? 0 : ++openingRef.current;
    const stillOpening = () => !silent && chatIdRef.current === targetChatId && opening === openingRef.current;
    // Something sent or recalled meanwhile makes this answer old. A search result still has to be found: read again.
    const overtaken = () => selection && stillOpening() ? loadLatest(targetChatId, false, selection) : undefined;
    if (silent) pollInFlightRef.current = true;
    else {
      cursorExhaustedRef.current = false;
      setLoading(true);
    }

    try {
      const page = await client.getChat(targetChatId);
      if (!current()) return overtaken();
      offline.current = false;
      setReadFailed(false);
      const previousHead = silent ? latestFetched.current : undefined;
      let items = page.items;
      let cursor = page.nextCursor;
      let firstUnread = silent ? undefined : firstUnreadMessageId(items, page.chat);

      // Walk older pages on entry until the unread boundary is known. A poll after a
      // long pause can also span more than one page; bridge it to our newest cached row.
      const cursors = new Set<string>();
      const bridgeHead = selection?.target ?? selection?.items[0];
      while (cursor && !cursors.has(cursor) && (silent
        ? previousHead && items.length > 0 && compareChatMessages(items[items.length - 1], previousHead) < 0
        : bridgeHead ? items.length > 0 && compareChatMessages(items[items.length - 1], bridgeHead) < 0
          && (!selection?.target || !items.some(item => item.id === selection.id))
          : page.chat.unreadCount && !firstUnread)) {
        cursors.add(cursor);
        const older = await client.getChat(targetChatId, cursor);
        if (!current()) return overtaken();
        items = mergeChatMessages(items, older.items);
        cursor = older.nextCursor;
        if (!silent) firstUnread = firstUnreadMessageId(items, page.chat);
      }
      if (cursor && cursors.has(cursor)) cursor = null;

      if (!silent) {
        if (selection) {
          const selectedTail = selection.items.at(-1);
          const fetchedTail = items.at(-1);
          if (selectedTail && (!fetchedTail || compareChatMessages(selectedTail, fetchedTail) >= 0)) cursor = selection.nextCursor;
          items = mergeChatMessages(selection.items, items, client.isMessageRecalled, client.isShareUnavailable);
          firstUnread = firstUnreadMessageId(items, page.chat);
          if (items.some(item => item.id === selection.id)) {
            waitingForUnread.current = selection.id;
            jump.current = { id: selection.id, attempts: 0, stuck: 0, measured: -1, kind: "search" };
            setHighlightedMessage(selection.id);
          } else {
            setToast("这条消息暂不可查看。");
          }
        } else if (firstUnread) {
          waitingForUnread.current = firstUnread;
          jump.current = { id: firstUnread, attempts: 0, stuck: 0, measured: -1, kind: "unread" };
        }
        setUnreadDivider(firstUnread);
        setNextCursor(cursor);
        cursorExhaustedRef.current = cursor === null;
      } else {
        const offBottom = latestOffset.current > LATEST_SCROLL_DISTANCE || !!waitingForUnread.current;
        const arrivals = incomingChatMessages(items, previousHead);
        if (offBottom && arrivals.length > 0) {
          setNewMessageCount(count => count + arrivals.length);
          setUnreadDivider(current => current ?? arrivals.at(-1)?.id);
        }
        if (Platform.OS === "web" && typeof document !== "undefined"
          && items[0] && (!previousHead || compareChatMessages(items[0], previousHead) < 0)) {
          if (!offBottom) webAnchor.current = "latest";
          else if (visibleAnchor.current) {
            const id = visibleAnchor.current;
            const row = document.getElementById(messageAnchorId(id));
            if (row) webAnchor.current = { id, top: row.getBoundingClientRect().top };
          }
        }
        if (!cursorExhaustedRef.current) setNextCursor(previous => previous ?? cursor);
      }
      latestFetched.current = page.items[0];
      const head = projectChatHead(page.chat, id => !!client.isMessageRecalled?.(id));
      setChat(previous => silent && JSON.stringify(previous) === JSON.stringify(head) ? previous : head);
      setMessages(previous => {
        const next = mergeChatMessages(silent ? previous : [], items, client.isMessageRecalled, client.isShareUnavailable);
        return silent ? retainUnchangedTimeline(previous, next) : next;
      });
      setError(null);
      return true;
    } catch (e) {
      if (current()) setReadFailed(true);
      if (current() && isConnectionError(e)) offline.current = true;
      if (current() && e instanceof ApiProblemError && [401, 403, 404].includes(e.status)) {
        endSelection();
        setFailureKey(undefined);
        // 401 and 403 are about the account (consent, age, a pause): the chat is still there, and so is what was not sent.
        if (e.status === 404) draftStore.outbox.clear(targetChatId);
        setMessages([]);
        setChat(null);
        setError(safeClientMessage(e).title);
      } else if (!silent && current()) {
        const cached = client.summary(targetChatId) ?? client.cachedChat(targetChatId) ?? (await client.restoreChat(targetChatId).catch(() => undefined))?.chat;
        if (!current()) return;
        if (cached) {
          setChat(previous => previous ?? cached);
          if (!offline.current) setToast("没能更新，先显示本机的聊天记录。");
        } else if (offline.current) { setError("当前无网络，请联网后重试。"); }
        else setError(safeClientMessage(e).title);
      }
      return false;
    } finally {
      if (silent) pollInFlightRef.current = false;
      // The page is open even when its first answer was too old to draw: the repeated reads go on from here.
      else if (stillOpening()) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    let active = true;
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    async function bootstrap() {
      setLoading(true);
      setLoadingOlder(false);
      setRetrying(new Set());
      setOlderError("");
      setShowReturnToLatest(false);
      setUnreadDivider(undefined);
      setNewMessageCount(0);
      setViewedIds(viewed.current = new Set());
      setChat(summary() ?? null);
      setMessages(readSnapshot());
      setReportFormOpen(false);
      endSelection();
      setFailureKey(undefined);
      setFocusedMessage(undefined);
      setReportNotice("");
      setPhotos([]);
      setReply(undefined);
      setRecallDraft(undefined);
      setLightboxPhoto(undefined);
      latestFetched.current = undefined;
      latestOffset.current = 0;
      waitingForUnread.current = undefined;
      visibleAnchor.current = undefined;
      webAnchor.current = undefined;
      jump.current = undefined;
      setHighlightedMessage(undefined);
      sendingRead.current = undefined;
      lastRead.current = undefined;
      setError(null);
      try {
        let targetId = initialChatId ?? summary()?.id ?? (companionId ? await client.directChatId(companionId) : undefined);
        if (!active) return;
        if (!targetId) {
          const list = await client.listChats();
          if (!active) return;
          const matched = companionId
            ? list.items.find((c) => c.direct && c.members.some((m) => m.companionId === companionId))
            : undefined;
          if (matched) {
            targetId = matched.id;
          } else if (companionId) {
            const opened = await client.openChat([companionId]);
            targetId = opened.id;
          }
        }
        if (!active) return;
        if (!targetId) {
          setLoading(false);
          setError("还没有可聊天的对象，请先在「我的」完成添加。");
          return;
        }
        chatIdRef.current = targetId;
        adoptDraftKey(targetId);
        const selection = historySelectionRef.current;
        const snapshot = await client.restoreChat(targetId).catch(() => undefined);
        if (!active) return;
        if (snapshot) {
          setChat(previous => previous ?? snapshot.chat);
          setMessages(previous => mergeChatMessages(snapshot.items, previous, client.isMessageRecalled, client.isShareUnavailable));
        }
        const loaded = await loadLatest(targetId, false, selection);
        if (active && loaded && selection) {
          historySelectionRef.current = undefined;
          onHistoryAppliedRef.current?.();
        }
        if (active && focusFirst.current && !selection) {
          focusTimer = setTimeout(() => inputRef.current?.focus(), 220);
        }
      } catch (e) {
        if (active) {
          setError(safeClientMessage(e).title);
          setLoading(false);
        }
      }
    }
    void bootstrap();
    return () => {
      active = false;
      sessionRef.current++;
      const abandoned = photoDraft.current;
      photoDraft.current = [];
      void discardChatImages(client.imageStorage, abandoned);
      savingImage.current?.abort();
      savingImage.current = undefined;
      reqVersionRef.current++;
      chatIdRef.current = undefined;
      loadingOlderRef.current = false;
      clearTimeout(jumpTimer.current);
      clearTimeout(focusTimer);
      if (quoteFocusTimerRef.current) {
        clearTimeout(quoteFocusTimerRef.current);
        quoteFocusTimerRef.current = null;
      }
    };
  }, [client, initialChatId, companionId, loadLatest, bootstrapRevision, adoptDraftKey]);

  useEffect(() => {
    // The one the page opened with is read by the first load, which also needs to find the chat.
    if (!historySelection || historySelection === historySelectionRef.current) return;
    historySelectionRef.current = historySelection;
    const id = chatIdRef.current;
    if (id) void loadLatest(id, false, historySelection).then(loaded => {
      if (!loaded || historySelectionRef.current !== historySelection) return;
      historySelectionRef.current = undefined;
      onHistoryAppliedRef.current?.();
    });
  }, [historySelection, loadLatest]);

  useEffect(() => {
    if (!chat || chat.direct !== false) return;
    const current = mentionsRef.current;
    const valid = current.filter(id => chat.members.some(member => member.companionId === id));
    if (valid.length !== current.length) updateMentions(() => valid);
  }, [chat?.id, updateMentions]);

  useEffect(() => {
    if (!appActive || loading || !chat || chatIdRef.current !== chat.id) return;
    const delay = chat.replying ? REPLY_POLL_MS : IDLE_CHAT_POLL_MS;
    const activeId = chatIdRef.current;
    return poll(() => loadLatest(activeId, true), delay, false);
  }, [appActive, loading, chat?.id, chat?.replying, loadLatest]);

  useEffect(() => {
    if (appActive && !wasActive.current && !loading && chatIdRef.current) {
      void loadLatest(chatIdRef.current, true);
    }
    wasActive.current = appActive;
  }, [appActive, loading, loadLatest]);

  function sendFailure(err: unknown) {
    if (err instanceof ApiProblemError && err.code === "VOICE_UNAVAILABLE") return "语音转文字暂不可用，请稍后再试。";
    if (!(err instanceof ApiProblemError) || err.status >= 500) return "未确认发送结果，请核对后重试。";
    if (err.code === "VOICE_NOT_UNDERSTOOD") return "没听清，请再说一次。";
    if (err.code === "VOICE_LIMIT") return "今天的语音额度用完了，请改用打字。";
    if (err.code === "IMAGE_LIMIT") return "图片额度已用完，请稍后再试。";
    if (err.status === 409 && err.code === "INVALID_STATE") {
      return isGroup ? "群聊暂不可发送，或已达到近一小时 300 条消息的上限。请稍后再试。"
        : "暂时无法发送。请检查近一小时是否已发送 300 条消息，或稍后再试。";
    }
    return safeClientMessage(err).title;
  }

  function writeError(err: unknown, retryReply = false) {
    if (isGroup && err instanceof ApiProblemError && err.status === 409 && err.code === "INVALID_STATE") {
      onAvailabilityChanged();
      if (retryReply) return "群聊暂时无法重新生成回复，请稍后再试。";
    }
    return retryReply ? safeClientMessage(err).title : sendFailure(err);
  }

  async function pickPhotos(source: "library" | "camera") {
    if (!client.imageStorage || pickingPhotosRef.current) return;
    const remaining = MAX_CHAT_IMAGES - photoDraft.current.length;
    if (remaining <= 0) return;
    const session = sessionRef.current;
    pickingPhotosRef.current = true;
    setPickingPhotos(true);
    try {
      const camera = source === "camera";
      if (camera && Platform.OS !== "web") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (session !== sessionRef.current) return;
        if (!permission.granted) {
          setToast("相机权限未开启，可在系统设置中允许拍摄，或从相册选图。");
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"], quality: 1,
        base64: false, exif: false,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: remaining });
      if (result.canceled || session !== sessionRef.current) return;
      const batch = await prepareBatch(result.assets, remaining, async asset => {
        const id = randomUuidLower();
        const image = await preparePostImage(asset);
        return { ...image, input: { path: `chat/${id}.${image.ext}`, width: image.width, height: image.height } };
      }, () => session === sessionRef.current);
      if (!batch) return;
      photoDraft.current = [...photoDraft.current, ...batch.images];
      setPhotos(photoDraft.current);
      if (batch.rejected) setToast("部分图片未加入，每条最多 4 张，单张压缩后需在 1 MB 内。");
    } catch {
      if (session === sessionRef.current) {
        setToast(source === "camera" ? "无法打开相机，可检查权限或从相册选图。" : "无法打开系统相册，请检查相册权限后重试。");
      }
    } finally {
      pickingPhotosRef.current = false;
      setPickingPhotos(false);
    }
  }

  function removePhotos(removed: ChatImageDraft[]) {
    if (pickingPhotosRef.current) return;
    const session = sessionRef.current;
    const next = photoDraft.current.filter(photo => !removed.includes(photo));
    photoDraft.current = next;
    setPhotos(next);
    void discardChatImages(client.imageStorage, removed).then(cleaned => {
      if (!cleaned && session === sessionRef.current) setToast("部分已上传的图片未能清理。");
    });
  }

  function sendFavorite(item: FavoriteEmoji, source: { uri: string; release?: () => void }) {
    if (!chatIdRef.current || !client.imageStorage || groupReadOnly || voiceBusy
      || pickingPhotosRef.current) return false;
    const path = `chat/${randomUuidLower()}.${item.ext}`;
    const contentType = chatImageMime(path);
    if (!contentType) return false;
    void handleSend({
      key: makeIdempotencyKey("chat-msg"), sentAt: new Date().toISOString(),
      image: {
        input: { path, width: item.width, height: item.height },
        previewUri: source.uri, revokePreview: source.release, contentType,
      },
    });
    return true;
  }

  function sendText(id: string, message: import("./textOutbox").TextEnvelope) {
    textQueue.enqueue(id, message, item => {
      if (item.replyId && (client.isMessageRecalled?.(item.replyId) || client.isShareUnavailable?.(item.replyId))) {
        return Promise.reject(new Error("reply unavailable"));
      }
      return client.sendMessage(id, item.body, item.mentions, item.key);
    }, sendFailure);
  }

  async function handleSend(favorite?: FavoriteSend) {
    const plainText = draftText.get().trim();
    const activeReply = favorite ? undefined : visibleReply;
    const targetId = chatIdRef.current;
    const draftImages = photoDraft.current;
    const selected = favorite ? [favorite.image] : draftImages;
    if (!favorite && !plainText && !selected.length) return;
    const text = favorite ? FAVORITE_STICKER_BODY : activeReply ? encodeChatReply(plainText, activeReply) : plainText;
    if (text === undefined) {
      setToast("回复太长，请缩短文字或移除引用。");
      return;
    }
    if (Array.from(text).length > MAX_MESSAGE_LENGTH) {
      setToast(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请分段发送。`);
      return;
    }
    const storage = client.imageStorage;
    if (groupReadOnly || voiceBusy || (!text && !selected.length) || (selected.length && !storage)
        || !targetId || pickingPhotosRef.current) return;
    if (!selected.length) {
      sendText(targetId, {
        key: makeIdempotencyKey("chat-msg"), body: text, text: plainText,
        mentions: chat?.direct === false ? mentionsRef.current : [], replyId: activeReply?.messageId,
      });
      draftSelection.current = undefined;
      setEmojiCaret(undefined);
      updateDraft("");
      updateMentions(() => []);
      setReply(undefined);
      setMentionOpen(false);
      setTray("none");
      if (latestOffset.current > LATEST_SCROLL_DISTANCE) anchorKeyboard();
      return;
    }
    const key = favorite?.key ?? makeIdempotencyKey("chat-msg");
    const request = {
      kind: favorite ? "favorite" as const : "message" as const,
      key, body: text, text: plainText, images: [...selected],
      mentions: !favorite && chat?.direct === false ? [...mentionsRef.current] : [],
      replyId: activeReply?.messageId, sentAt: favorite?.sentAt ?? new Date().toISOString(),
    };
    const completion = mediaQueue.send(targetId, request, client, readMediaBytes, sendFailure);
    if (!favorite) {
      draftSelection.current = undefined;
      setEmojiCaret(undefined);
      photoDraft.current = [];
      setPhotos([]);
      updateDraft("");
      updateMentions(() => []);
      setReply(undefined);
      setTray("none");
      setMentionOpen(false);
    }
    if (latestOffset.current > LATEST_SCROLL_DISTANCE) anchorKeyboard();
    try {
      await completion;
    } catch {
      // The account-owned queue retains the payload and its original key for retry.
    }
  }

  const localCompanionId = chat ? (chat.direct ? chat.members[0]?.companionId : undefined) : companionId;
  const baseLocalStatus = localCompanionId ? companionModes?.[localCompanionId]?.local : undefined;
  const notifiedKey = useRef<string>(undefined);
  const [bindingSnapshot, setBindingSnapshot] = useState<{ id: string; status: typeof baseLocalStatus }>();
  useEffect(() => {
    if (appActive === false || !localCompanionId || !client.listAgentKeys) return;
    let active = true;
    const id = localCompanionId;
    const stop = poll(async () => {
      let local = baseLocalStatus;
      try {
        const keys = await client.listAgentKeys!(id);
        const binding = localBinding(keys.items, id);
        const status = getLocalAgentStatus(binding, Date.now());
        if (!active) return;
        const daysLeft = binding && keyDaysLeft(binding, Date.now());
        if (daysLeft !== undefined && notifiedKey.current !== binding?.id) {
          notifiedKey.current = binding?.id;
          setToast(`本地 Agent 的${keyDaysLabel(daysLeft)}，请到聊天设置里重新生成。`);
        }
        local = status === "unbound" ? undefined : status;
        setBindingSnapshot({ id, status: local });
      } catch { return false; }
      if (!local) stop();
    }, 15_000);
    return () => { active = false; stop(); };
  }, [appActive, client, localCompanionId, baseLocalStatus]);
  const localStatus = bindingSnapshot?.id === localCompanionId && bindingSnapshot
    ? bindingSnapshot.status : baseLocalStatus;
  const [sentTurn, setSentTurn] = useState<{ chatId: string; id: string }>();
  const [timedOutId, setTimedOutId] = useState<string>();
  const notifiedTurn = useRef<string | undefined>(undefined);
  const lastMessage = messages.find(item => !item.action);
  const pendingUser = lastMessage?.companionId === null && lastMessage.status === "SENT" ? lastMessage : undefined;
  const pendingTurnId = pendingUser?.id;
  const pendingSentAt = pendingUser?.sentAt;
  const isRecentSend = Boolean(pendingTurnId && chat?.id === sentTurn?.chatId && sentTurn?.id === pendingTurnId);
  const waitingForAgent = Boolean(chat?.replying || isRecentSend);
  const localReplyState = localAgentReplyState(localStatus, pendingSentAt, waitingForAgent, Date.now());
  useEffect(() => {
    if (!pendingTurnId || !pendingSentAt || appActive === false) return;
    if (localReplyState === "offline" && isRecentSend && notifiedTurn.current !== pendingTurnId) {
      notifiedTurn.current = pendingTurnId;
      setToast(LOCAL_AGENT_OFFLINE_NOTICE);
      return;
    }
    if (localReplyState !== "waiting" && localReplyState !== "timed-out") return;
    const sent = Date.parse(pendingSentAt);
    if (!Number.isFinite(sent)) return;
    const timer = setTimeout(() => {
      setTimedOutId(pendingTurnId);
      if (isRecentSend && notifiedTurn.current !== pendingTurnId) {
        notifiedTurn.current = pendingTurnId;
        setToast(LOCAL_AGENT_TIMEOUT_NOTICE);
      }
    }, Math.max(0, sent + LOCAL_AGENT_REPLY_TIMEOUT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [pendingTurnId, pendingSentAt, localReplyState, isRecentSend, appActive]);

  function acceptSent(result: ChatSendResult, targetId: string) {
    setSentTurn({ chatId: targetId, id: result.message.id });
    if (result.message.status === "SENT" && localReplyState === "offline") {
      notifiedTurn.current = result.message.id;
      setToast(LOCAL_AGENT_OFFLINE_NOTICE);
    }
    reqVersionRef.current++;
    setMessages(previous => mergeChatMessages(previous, [result.message], client.isMessageRecalled, client.isShareUnavailable));
    setChat(previous => previous ? { ...previous, typing: result.typing, replying: result.replying } : previous);
    setError(null);
    if (result.replying) void loadLatest(targetId, true);
  }

  useEffect(() => textQueue.onSent((id, result) => {
    if (chatIdRef.current === id && chat?.id === id) {
      acceptSent(result, id);
    }
  }), [textQueue, chat?.id, localReplyState]);

  async function recallMessage(item: ChatMessage) {
    const targetId = chatIdRef.current;
    const session = sessionRef.current;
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
      if (session !== sessionRef.current) return;
      reqVersionRef.current++;
      if (latestFetched.current?.id === item.id) latestFetched.current = result.message;
      setReply(current => recalledReply(current, id => id === item.id));
      setMessages(previous => mergeChatMessages(previous, [result.message], client.isMessageRecalled, client.isShareUnavailable));
      setChat(previous => previous ? applyChatRecall(previous, result) : previous);
      const path = favoritePath(item);
      if (path) {
        confirmedStickers.current.get(path)?.revokePreview?.();
        confirmedStickers.current.delete(path);
      }
      if (editingText) setRecallDraft({ id: item.id, text: editingText });
      setToast("");
    } catch (error) {
      if (session === sessionRef.current) setToast(error instanceof ApiProblemError
        ? recallErrorMessage(error.status, error.code) : recallErrorMessage());
    } finally {
      if (recallPending.current === request) recallPending.current = undefined;
    }
  }

  function reeditRecalledMessage() {
    if (!recallDraft || groupReadOnly || voiceBusy) return;
    putBack(recallDraft.text);
    setRecallDraft(undefined);
    if (tray !== "none" || voiceMode) {
      focusAfterPanel.current = true;
      setTray("none");
      setVoiceMode(false);
    } else inputRef.current?.focus();
  }

  async function checkVoice() {
    if (checkingVoice.current) return;
    if (!client.listVoices) { setToast("语音输入暂不可用。"); return; }
    checkingVoice.current = true;
    const session = sessionRef.current;
    try {
      const result = await withRequestDeadline(() => client.listVoices!(), 1800);
      if (session !== sessionRef.current) return;
      offline.current = false;
      setVoiceStatus(result.input);
      if (voiceAvailability(result.input, voiceFeature)) {
        Keyboard.dismiss();
        setVoiceMode(true);
      } else setToast("语音输入暂未开放。");
    } catch (error) {
      if (session !== sessionRef.current) return;
      offline.current = isConnectionError(error);
      setToast(offline.current ? "当前无网络，联网后可发送语音。" : "语音输入暂不可用。");
    } finally { checkingVoice.current = false; }
  }

  async function sendVoice(input: ChatVoiceInput, key: string) {
    const targetId = chatIdRef.current;
    if (!targetId || !client.sendVoice || groupReadOnly) {
      throw new ApiProblemError(409, "INVALID_STATE", "CONFLICT", "DO_NOT_RETRY", "local");
    }
    // The message has its own row from here on. The recorder and the text box do not wait for the network.
    void mediaQueue.send(targetId, { kind: "voice", input, key }, client, readMediaBytes, sendFailure)
      .catch(() => undefined);
  }

  async function handleRetry(messageId: string) {
    const targetId = chatIdRef.current;
    if (groupReadOnly || !targetId || retryingRef.current.has(messageId)) return;
    const session = sessionRef.current;
    retryingRef.current.add(messageId);
    setRetrying(new Set(retryingRef.current));
    try {
      const res = await client.retryMessage(targetId, messageId);
      if (session !== sessionRef.current) return;
      setError(null);
      setMessages(previous => previous.filter(row => row.id !== messageId || row.status !== "FAILED"));
      reqVersionRef.current += 1;
      setChat((prev) => (prev ? { ...prev, typing: res.typing, replying: res.replying } : prev));
      void loadLatest(targetId, true);
    } catch (e) {
      if (session === sessionRef.current) setError(writeError(e, true));
    } finally {
      retryingRef.current.delete(messageId);
      if (session === sessionRef.current) setRetrying(new Set(retryingRef.current));
    }
  }

  function jumpToMessage(id: string) {
    clearTimeout(jumpTimer.current);
    waitingForUnread.current = viewed.current.has(id) ? undefined : id;
    jump.current = { id, attempts: 0, stuck: 0, measured: -1, kind: "search" };
    setHighlightedMessage(id);
    requestAnimationFrame(scrollToMessage);
  }

  async function handleLoadOlder(quotedId?: string) {
    const targetId = chatIdRef.current;
    if (quotedId && renderedMessages.current.some(message => message.id === quotedId)) {
      jumpToMessage(quotedId);
      return;
    }
    if (!targetId || !nextCursor || loadingOlderRef.current) {
      if (quotedId) setToast(loadingOlderRef.current ? "正在读取更早消息，请稍后再试。" : "这条原消息暂不可查看。");
      return;
    }
    const session = sessionRef.current;
    loadingOlderRef.current = true;
    setOlderError("");
    setLoadingOlder(true);
    try {
      let cursor: string | null = nextCursor;
      const seen = new Set<string>();
      if (quotedId) setToast("正在找这条消息…");
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        const older = await client.getChat(targetId, cursor);
        if (session !== sessionRef.current) return;
        setMessages(previous => mergeChatMessages(previous, older.items, client.isMessageRecalled, client.isShareUnavailable));
        cursor = older.nextCursor && !seen.has(older.nextCursor) ? older.nextCursor : null;
        setNextCursor(cursor);
        if (cursor === null) cursorExhaustedRef.current = true;
        if (!quotedId) return;
        // Gone to another page: whoever comes back looks for it again, from here on.
        if (!inFront.current) {
          setToast("");
          return;
        }
        if (older.items.some(message => message.id === quotedId)) {
          setToast("");
          jumpToMessage(quotedId);
          return;
        }
        const oldest = older.items.at(-1);
        if (oldest) setToast(`正在找这条消息，已翻到${chatDay(new Date(oldest.sentAt))}…`);
      }
      if (quotedId) setToast("这条原消息暂不可查看。");
    } catch (error) {
      if (session === sessionRef.current) {
        if (quotedId) setToast(safeClientMessage(error).title);
        else setOlderError(safeClientMessage(error).title);
      }
    } finally {
      if (session === sessionRef.current) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }

  async function copyMessage(text: string) {
    const session = sessionRef.current;
    let copied = false;
    try {
      copied = await setStringAsync(text);
    } catch {
      // A browser may block clipboard access.
    }
    if (session === sessionRef.current) {
      setQuoteResult(copied ? "已复制到剪贴板。" : "复制失败，请长按文字手动复制。");
    }
  }

  function startReply(target: QuoteInput, fromMenu = false) {
    if (groupReadOnly || voiceBusy) return;
    setFocusedMessage(undefined);
    setTray("none");
    setVoiceMode(false);
    setReply({ messageId: target.messageId, speaker: target.speaker, excerpt: target.text });
    if (quoteFocusTimerRef.current) clearTimeout(quoteFocusTimerRef.current);
    if (Platform.OS === "ios" && fromMenu) {
      quoteFocusOnDismiss.current = () => inputRef.current?.focus();
    } else {
      quoteFocusTimerRef.current = setTimeout(() => {
        quoteFocusTimerRef.current = null;
        if (appActive) inputRef.current?.focus();
      }, 80);
    }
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

  function insertEmoji(emoji: string): boolean {
    if (!chat || groupReadOnly || voiceBusy) return false;
    const next = insertChatEmoji(draftText.get(), emoji, draftSelection.current, MAX_MESSAGE_LENGTH);
    if (!next) {
      setToast(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请删减后再插入表情。`);
      return false;
    }
    draftSelection.current = next.selection;
    setEmojiCaret(next.selection);
    updateDraft(next.text);
    return true;
  }

  const theme = useMemo(() => resolveChatThemeStyles(themePref, ui, skin.isDark), [themePref, ui, skin.isDark]);
  const title = chat?.title ?? (chat?.members.map(member => member.displayName).join("、") || companionName);
  const speakingIds = chat?.recording ?? [];
  const suppressLocalPresence = localReplyState === "offline" || localReplyState === "timed-out"
    || Boolean(localStatus && pendingTurnId && timedOutId === pendingTurnId);
  const hasPresence = !suppressLocalPresence && (speakingIds.length > 0 || !!chat?.typing.length);
  // Not for a server that says it takes no voice; one that has not answered yet is asked when it is pressed.
  const voiceButton = voiceInput && voiceEnabled !== false && !photos.length && !pickingPhotos;
  const showVoiceComposer = !photos.length && voiceMode && voiceInput && voiceEnabled === true && !!chat && mentions.length === 0;
  const canAddPhoto = !voiceBusy && !pickingPhotos && !!chat && photos.length < MAX_CHAT_IMAGES;
  const hasDraft = Boolean(draftFilled || photos.length) && !showVoiceComposer;
  // A long draft gets the whole row; the same input stays mounted while editing.
  const expandedComposer = !showVoiceComposer && draftLong;

  useEffect(() => {
    const native = Platform.OS !== "web";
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
  const attachmentsOpen = tray === "attachments";
  const photoActions = [
    { label: "照片", icon: "images-outline", source: "library" },
    { label: "拍摄", icon: "camera-outline", source: "camera" },
  ] as const;
  const directMember = chat?.direct ? chat.members[0] : undefined;
  const profileId = chat ? directMember?.companionId : companionId;
  function beginReport(id: string) {
    setFocusedMessage(undefined);
    setReportNotice("");
    setTray("none");
    setMentionOpen(false);
    Keyboard.dismiss();
    setReportSelection([id]);
  }

  async function deleteSelected() {
    if (deleting || !chat || !selectedItems.length) return;
    setDeleting(true);
    const ids = selectedItems.map(item => item.id);
    const session = sessionRef.current;
    try {
      await client.deleteLocalMessages(chat.id, ids);
      if (session !== sessionRef.current) return;
      reqVersionRef.current++;
      setMessages(previous => previous.filter(item => !ids.includes(item.id)));
      if (reply?.messageId && ids.includes(reply.messageId)) setReply(undefined);
      if (playback && ids.includes(playback.id)) stopPlayback();
      if (chat.lastMessage && ids.includes(chat.lastMessage.id)) setChat({ ...chat, lastMessage: null });
      endSelection();
      onLocalDelete();
    } catch {
      if (session === sessionRef.current) setDeleteError("未能保存删除记录，请重试。");
    } finally { setDeleting(false); }
  }

  function selectionControl(item: ChatMessage) {
    if (!selecting || item.status !== "SENT" || favorites.some(entry => entry.send.key === item.id)) return null;
    const checked = (multi ?? reportSelection)?.includes(item.id) === true;
    const atLimit = !multi && (reportSelection?.length ?? 0) >= MAX_CHAT_REPORT_MESSAGES;
    return <Pressable accessibilityRole="checkbox" accessibilityLabel={checked ? "取消选中此消息" : "选中此消息"}
      accessibilityState={{ checked, disabled: atLimit && !checked }} disabled={atLimit && !checked}
      style={[StyleSheet.absoluteFill, styles.reportSelect, !multi && item.companionId === null && styles.reportSelectMine]}
      onPress={() => (multi ? setMulti : setReportSelection)(current => {
        if (!current) return current;
        if (current.includes(item.id)) return current.filter(id => id !== item.id);
        return multi || current.length < MAX_CHAT_REPORT_MESSAGES ? [...current, item.id] : current;
      })}>
      <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={22} color={checked ? ui.accentInk : ui.muted} />
    </Pressable>;
  }

  const failedText = textRows.find(row => row.key === failureKey && row.state === "failed");
  const failedMedia = mediaRows.find(row => row.request.key === failureKey && row.state === "failed");
  const returnable = failedText?.text ?? (failedMedia?.request.kind === "message" ? failedMedia.request.text : "");
  const expired = failedText?.replyId && (isRecalled(failedText.replyId) || isUnavailableShare(failedText.replyId));
  function failureButton(key: string) {
    return <Pressable accessibilityRole="button" accessibilityLabel="处理发送失败的消息"
      style={styles.failureAction} onPress={() => setFailureKey(key)}>
      <Ionicons name="alert-circle" size={21} color={ui.danger} />
    </Pressable>;
  }

  const chatBackground = <ChatBackdrop theme={theme} />;

  function renderScreenshot(items: ChatMessage[], texts: Map<string, string>, anonymous: boolean, ready: (path: string) => void) {
    return <View style={styles.captureContent}>
      {chatBackground}
      {items.map((item, index) => {
        const mine = item.companionId === null;
        const member = chat?.members.find(entry => entry.companionId === item.companionId);
        const name = mine ? ownerName : member?.displayName ?? title;
        const prev = items[index - 1], next = items[index + 1];
        const follows = sameMessageGroup(item, prev) && !chatTimeDivider(item.sentAt, prev?.sentAt);
        const grouped = sameMessageGroup(next, item) && !chatTimeDivider(next?.sentAt, item.sentAt);
        const text = texts.get(item.id) ?? "";
        const sticker = isFavoriteSticker(item);
        const emoji = !item.images?.length && !item.audio && isPureEmojiMessage(text);
        const seconds = item.audio ? Math.max(1, Math.ceil(item.audio.durationMs / 1000)) : 0;
        return <View key={item.id} style={[styles.msgRow, grouped && styles.msgRowGrouped, mine && styles.msgRowMine]}>
          {anonymous ? <View style={[styles.maskedFace, { backgroundColor: ui.accentWash }]}>
            <Ionicons name="person" size={18} color={ui.muted} />
          </View> : <ChatAvatar entityId={item.companionId ?? ownerId} name={name} owner={mine} avatar={mine ? ownerAvatar : member?.avatar} size={32} />}
          <View style={[styles.bubbleWrap, { maxWidth: maxBubbleWidth }, mine && styles.bubbleWrapMine]}>
            {!anonymous && !follows && <Text style={styles.senderLabel}>{name}</Text>}
            <View style={[styles.bubble, emoji || sticker ? styles.emojiOnlyBubble :
              { backgroundColor: mine ? theme.mineBg : theme.otherBg, ...bubbleCorners(mine, follows, grouped) }]}>
              {!!item.images?.length && <View style={[styles.photoStack, mine && styles.photoStackMine]}>
              {item.images.map(image => <ChatHistoryImage key={image.path} image={image} storage={client.imageStorage}
                sticker={sticker} onReady={() => ready(image.path)} />)}
              </View>}
              {seconds > 0 && <View style={[styles.voiceBubble, { minWidth: Math.min(208, 146 + seconds * 3) },
                mine && styles.msgRowMine]}>
                <VoiceTriggerCircle status={undefined} iconColor={mine ? theme.mineText : ui.accentInk} isMine={mine} isDark={skin.isDark} />
                <VoiceWaveLine active={false} isMine={mine} seed={item.id} />
                <Text style={[styles.voiceDuration, mine && { color: theme.mineText }]}>{seconds}"</Text>
              </View>}
              {seconds > 0 && !mine && <Text style={styles.voiceMark}>{AI_VOICE_MARK}</Text>}
              {!!text && <Text style={[styles.msgText, mine && !emoji && { color: theme.mineText }, emoji && styles.emojiOnlyText]}>{text}</Text>}
            </View>
          </View>
        </View>;
      })}
    </View>;
  }



  return (
    <View ref={screenRef} collapsable={false} onLayout={keyboard.measure} style={styles.root}>
    <View style={[styles.root, keyboard.overlap > 0 && { paddingBottom: keyboard.overlap }]}>
      {chatBackground}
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
          {chat && <CommunityButton label="收起提示" onPress={() => setError(null)} />}
          {!chat && !loading && <CommunityButton label="重新加载" onPress={() => setBootstrapRevision(value => value + 1)} />}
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
          ref={messageList}
          data={visibleMessages}
          style={styles.timeline}
          maintainVisibleContentPosition={KEEP_VISIBLE_MESSAGE}
          viewabilityConfig={CHAT_VIEWABILITY}
          onViewableItemsChanged={onViewableMessages}
          onScrollBeginDrag={() => {
            scrollMotion.current = "drag";
            // A long way back takes seconds: the finger wins over it.
            stopJump();
          }}
          onScrollEndDrag={() => { if (scrollMotion.current === "drag") scrollMotion.current = "idle"; }}
          onMomentumScrollBegin={() => { scrollMotion.current = "momentum"; }}
          onMomentumScrollEnd={() => { scrollMotion.current = "idle"; }}
          onScroll={event => {
            const offset = Math.abs(event.nativeEvent.contentOffset.y);
            const previous = latestOffset.current;
            latestOffset.current = offset;
            setShowReturnToLatest(offset > RETURN_TO_LATEST_SCROLL_DISTANCE);
            if (offset <= LATEST_SCROLL_DISTANCE && !waitingForUnread.current) setNewMessageCount(0);
            if (!appActive || (Platform.OS !== "web" && scrollMotion.current === "idle")) return;
            const now = Date.now();
            const nextDate = floatingDateDuringScroll(previous, offset, topVisibleSentAtRef.current, now);
            if (!nextDate) return;
            if (now >= dateUntil.current) {
              floatingDateOpacity.stopAnimation();
              if (reducedMotion) floatingDateOpacity.setValue(1);
              else Animated.timing(floatingDateOpacity, { toValue: 1, duration: 130, useNativeDriver: Platform.OS !== "web" }).start();
            }
            dateUntil.current = nextDate.expiresAt;
            setFloatingDate(nextDate.label);
            clearTimeout(floatingDateTimer.current);
            floatingDateTimer.current = setTimeout(() => {
              const hide = () => { if (dateUntil.current === nextDate.expiresAt) setFloatingDate(undefined); };
              if (reducedMotion) { floatingDateOpacity.setValue(0); hide(); }
              else Animated.timing(floatingDateOpacity, { toValue: 0, duration: 180, useNativeDriver: Platform.OS !== "web" })
                .start(({ finished }) => { if (finished) hide(); });
            }, nextDate.expiresAt - now);
          }}
          scrollEventThrottle={100}
          onScrollToIndexFailed={({ index, averageItemLength, highestMeasuredFrameIndex }) => {
            const target = jump.current;
            if (!target) return;
            // Rows are measured only as the list reaches them: go on as long as it gets further.
            target.stuck = highestMeasuredFrameIndex > target.measured ? 0 : target.stuck + 1;
            target.measured = Math.max(target.measured, highestMeasuredFrameIndex);
            if (target.stuck >= 5) {
              stopJump();
              if (target.kind === "search") setToast("没能翻到这条消息，请往上滑继续找。");
              return;
            }
            if (!target.attempts && target.kind === "search") setToast("正在翻到那一句…");
            target.attempts++;
            messageList.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
            clearTimeout(jumpTimer.current);
            jumpTimer.current = setTimeout(() => {
              if (jump.current === target) scrollToMessage();
            }, 180);
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          inverted
          keyExtractor={timelineKey}
          contentContainerStyle={styles.listContent}
          onEndReached={() => { if (!olderError) void handleLoadOlder(); }}
          onEndReachedThreshold={0.2}
          ListEmptyComponent={!chat || loading || error || mediaRows.length || textRows.length ? undefined :
            readFailed ? <Text style={styles.quoteResult}>本机暂无这段记录，联网后自动更新</Text> :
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
              <CommunityButton label="重试加载历史消息" onPress={() => void handleLoadOlder()} />
            </View> : loadingOlder
              ? <View style={styles.historySpinner}><DewdropLoader size="sm" /></View> : undefined
          }
          renderItem={({ item, index }) => {
            const time = chatTimeDivider(item.sentAt, visibleMessages[index + 1]?.sentAt);
            const labels = <>
              {unreadDivider === item.id && <View style={styles.unreadDivider}>
                <View style={styles.unreadDividerRule} />
                <Text accessibilityRole="header" style={styles.newMessageLabel}>以下为未读消息</Text>
                <View style={styles.unreadDividerRule} />
              </View>}
              {time && (
                <View style={styles.dividerRow}>
                  <View style={styles.microDash} />
                  <Text style={styles.timeDivider}>{time}</Text>
                  <View style={styles.microDash} />
                </View>
              )}
            </>;
            const local = localDeliveries.get(item.id);
            if (local) {
              const row = local.row;
              const request = local.kind === "media" ? local.row.request : undefined;
              return <View nativeID={messageAnchorId(item.id)}>
                {labels}
                <View style={[styles.msgRow, styles.msgRowMine]} accessibilityLiveRegion="polite">
                  <ChatAvatar entityId={ownerId} name={ownerName} owner avatar={ownerAvatar} size={32}
                    onPress={() => onOpenProfile(null, chat?.direct ? chat.id : undefined)} />
                  <View style={[styles.bubbleWrapMine, { maxWidth: maxBubbleWidth }]}>
                    <View style={[styles.bubble, { backgroundColor: theme.mineBg }]}>
                      {request?.kind === "message" && <View style={[styles.photoStack, styles.photoStackMine]}>
                        {request.images.map(({ input, previewUri }) => <ChatHistoryImage key={input.path}
                          previewUri={previewUri}
                          image={{ path: input.path, width: input.width ?? null, height: input.height ?? null, seen: null }} />)}
                      </View>}
                      {local.kind === "text" ? <Text selectable style={[styles.msgText, { color: theme.mineText }]}>{local.row.text}</Text>
                        : request && (request.kind === "voice" || !!request.text) &&
                          <Text selectable style={[styles.msgText, { color: theme.mineText }]}>
                            {request.kind === "voice" ? "语音 · " + Math.ceil(request.input.durationMs / 1000) + " 秒" : request.text}
                          </Text>}
                    </View>
                    {row.state !== "failed" && <Text style={styles.senderLabel}>{row.state === "queued" ? "等待发送" : "发送中"}</Text>}
                  </View>
                  {row.state === "failed" && failureButton(item.id)}
                </View>
              </View>;
            }
            if (item.status === "RECALLED") return (
              <View nativeID={messageAnchorId(item.id)} style={highlightedMessage === item.id ? styles.highlightedMessage : undefined}>
                {labels}
                <View style={styles.recallRow}>
                  <Text style={styles.recallText}>{item.companionId === null ? "你撤回了一条消息" : "对方撤回了一条消息"}</Text>
                  {recallDraft?.id === item.id && !groupReadOnly &&
                    <Pressable accessibilityRole="button" onPress={reeditRecalledMessage} disabled={voiceBusy}
                      hitSlop={SPACING.concentricPadding}>
                      <Text style={styles.reeditText}>重新编辑</Text>
                    </Pressable>}
                </View>
              </View>
            );
            const canReport = Boolean(chat && client.reportChat && item.status === "SENT");
            const canRecall = Boolean(chat && client.recallMessage && canRecallMessage(item, Date.now()));
            const selected = (multi ?? reportSelection)?.includes(item.id) === true;
            const echoed = !item.images?.length && !item.audio ? normalizeBracketedOwnerAction(item.body) : undefined;
            const echoedAction = echoed?.label;
            const adjacentForAction = [visibleMessages[index + 1], visibleMessages[index - 1]];
            const isDuplicateEchoedAction = Boolean(
              echoed
              && adjacentForAction.some(
                adj =>
                  adj?.action === echoed.action
                  && Math.abs(Date.parse(item.sentAt) - Date.parse(adj.sentAt)) <= 2 * 60_000,
              ),
            );
            if (isDuplicateEchoedAction) return labels ? <View nativeID={messageAnchorId(item.id)}>{labels}</View> : null;
            if (item.action || echoedAction) return <View nativeID={messageAnchorId(item.id)}>{labels}
              <View style={selected ? styles.highlightedMessage : undefined}>
                <Pressable disabled={(!canReport && !canRecall) || selecting} onLongPress={() => {
                  setFocusedMessage({ messageId: item.id, reportable: canReport });
                }}
                  accessibilityActions={canReport && !selecting ? [{ name: "report", label: "举报" }] : undefined}
                  onAccessibilityAction={event => { if (event.nativeEvent.actionName === "report") beginReport(item.id); }}>
                  <View style={styles.dividerRow}>
                    <View style={styles.microDash} />
                    <Text style={styles.actionEvent}>{item.action ? formatChatAction(item.action, item.companionId) : echoedAction}</Text>
                    <View style={styles.microDash} />
                  </View>
                </Pressable>
                {selectionControl(item)}
              </View>
            </View>;
            const prevMsg = visibleMessages[index + 1];
            const nextMsg = visibleMessages[index - 1];
            const groupedWithPrev = !localDeliveries.has(prevMsg?.id ?? "") && sameMessageGroup(item, prevMsg) && !time && unreadDivider !== item.id;
            const groupedWithNext = !localDeliveries.has(nextMsg?.id ?? "") && sameMessageGroup(nextMsg, item) && !chatTimeDivider(nextMsg?.sentAt, item.sentAt) && unreadDivider !== nextMsg?.id;
            const isMine = item.companionId === null;
            const activityFeedback = isMine ? undefined : chatActivityFeedback(item.activities);
            const reminderLabel = !isMine && chat?.direct ? chatReminderLabel(item) : undefined;
            const sender = chat?.members.find(member => member.companionId === item.companionId);
            const senderName = isMine ? ownerName : sender?.displayName ?? title;
            const connectionProblem = connectionFailureMessage(item);
            const failedCompanionId = connectionProblem ? item.companionId : null;

            const voiceStatus = playback?.id === item.id ? playback.status : undefined;
            const audioLength = item.audio ? Math.max(1, Math.ceil(item.audio.durationMs / 1000)) : 0;
            const voiceLabel = voiceStatus === "loading" ? "取消加载"
              : voiceStatus === "playing" ? "停止播放" : voiceStatus === "expired" ? "语音已过期" : "播放语音";
            const sticker = isFavoriteSticker(item);
            const delivery = favorites.find(entry => entry.send.key === item.id
              || entry.send.image.input.path === favoritePath(item));
            const unconfirmed = delivery && delivery.status !== "sent";
            const stickerPath = favoritePath(item);
            const localSticker = stickerPath && (delivery?.send.image.input.path === stickerPath
              ? delivery.send.image : confirmedStickers.current.get(stickerPath));
            const display = displayChatContent(item.body, item.share);
            const content = { ...display, reply: recalledReply(unavailableShareReply(display.reply, isUnavailableShare), isRecalled) };
            if (content.toolOnly && !item.audio && !item.images?.length && !content.reply && item.status === "SENT") return (
              <View nativeID={messageAnchorId(item.id)} style={highlightedMessage === item.id ? styles.highlightedMessage : undefined}>
                {labels}
                <Pressable style={styles.recallRow}
                  onLongPress={canReport ? () => setFocusedMessage({ messageId: item.id, reportable: true }) : undefined}
                  accessibilityActions={canReport ? [{ name: "report", label: "举报" }] : undefined}
                  onAccessibilityAction={event => { if (canReport && event.nativeEvent.actionName === "report") beginReport(item.id); }}>
                  <Text style={styles.recallText}>{HIDDEN_CHAT_TOOL_CONTENT}</Text>
                </Pressable>
              </View>
            );
            const recallable = canRecall && !unconfirmed;
            const forwarded = item.status === "SENT" ? content.forwarded : undefined;
            const imageOnly = !!item.images?.length && (!content.text || content.text === "[图片]" || sticker);
            const readableBody = sticker ? "收藏表情" : imageOnly ? "图片"
              : content.text || (item.audio ? "语音消息" : "");
            const quotePayload: QuoteInput | undefined = chat && !delivery && readableBody && item.status === "SENT"
              ? { chatId: chat.id, messageId: item.id, speaker: senderName, text: readableBody, sentAt: item.sentAt }
              : undefined;
            const canQuoteToInput = Boolean(quotePayload && !groupReadOnly && !voiceBusy);
            const triggerBubbleMenu = (fn: () => void) => () => {
              hapticImpactMedium();
              setLongPressPulse(prev => ({ id: item.id, seq: (prev?.seq ?? 0) + 1 }));
              fn();
            };
            const handleBubbleTap = () => {
              const now = Date.now();
              if (lastTapRef.current && lastTapRef.current.id === item.id && now - lastTapRef.current.time < 280) {
                lastTapRef.current = null;
                setLikedIds(prev => ({ ...prev, [item.id]: !prev[item.id] }));
                setHeartPulse(prev => ({ id: item.id, seq: (prev?.seq ?? 0) + 1 }));
                triggerCompanionPresence();
              } else {
                lastTapRef.current = { id: item.id, time: now };
              }
            };
            const openMessageMenu = quotePayload || canReport || recallable ? triggerBubbleMenu(() => {
              setQuoteResult("");
              setFocusedMessage({ messageId: item.id, quote: quotePayload, reportable: canReport });
            }) : undefined;
            const reportAction = canReport ? [{ name: "report", label: "举报" }] : [];
            const textA11yActions = quotePayload
              ? [
                  ...reportAction,
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用回复" }] : []),
                ]
              : reportAction;
            const voiceA11yActions = content.text
              ? [
                  ...reportAction,
                  { name: "transcript", label: expandedVoiceIds[item.id] ? "收起文字" : "转文字" },
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用回复" }] : []),
                ]
              : reportAction;
            const isRecentMessage = Date.parse(item.sentAt) > mountTimeRef.current;
            const bubbleRadii = bubbleCorners(isMine, groupedWithPrev, groupedWithNext);

            return (
              <View nativeID={messageAnchorId(item.id)} style={highlightedMessage === item.id ? styles.highlightedMessage : undefined}>
              {labels}
              <View style={selected ? styles.highlightedMessage : undefined}>
              <ChatBubbleMotionRow
                isMine={isMine}
                floatIn={isRecentMessage}
                pulseKey={longPressPulse?.id === item.id ? longPressPulse.seq : 0}
                heartKey={heartPulse?.id === item.id ? heartPulse.seq : 0}
                onSwipeQuote={canQuoteToInput && !selecting && quotePayload ? () => startReply(quotePayload) : undefined}
              >
              <View pointerEvents={selecting ? "none" : "auto"} accessibilityElementsHidden={selecting}
                importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
                style={[
                  styles.msgRow,
                  groupedWithNext && styles.msgRowGrouped,
                  isMine && styles.msgRowMine,
                  selecting && (isMine && !multi ? styles.reportInsetMine : styles.reportInset),
                ]}>
                <ChatAvatar entityId={item.companionId ?? ownerId} name={senderName} owner={isMine} avatar={isMine ? ownerAvatar : sender?.avatar} size={32}
                  onPress={() => onOpenProfile(item.companionId, chat?.direct ? chat.id : undefined)} />
                <View style={[styles.bubbleWrap, { maxWidth: maxBubbleWidth }, isMine && styles.bubbleWrapMine]}>
                  {!isMine && !chat?.direct && !groupedWithPrev ? (
                    <Text style={styles.senderLabel}>{senderName}</Text>
                  ) : null}
                  {activityFeedback && <Text style={styles.activityLabel}>{activityFeedback}</Text>}
                  {(() => {
                    const isPureEmoji = item.status !== "BLOCKED"
                      && item.status !== "FAILED"
                      && !item.images?.length
                      && audioLength <= 0
                      && !content.reply && isPureEmojiMessage(content.text);
                    const borderless = isPureEmoji || sticker;
                    return (
                  <View
                    style={[
                      styles.bubble,
                      borderless
                        ? styles.emojiOnlyBubble
                        : isMine
                          ? { backgroundColor: theme.mineBg, ...bubbleRadii }
                          : { backgroundColor: theme.otherBg, ...bubbleRadii },
                    ]}
                  >
                    {item.status === "BLOCKED" ? (
                      <Text style={styles.failedText}>这条回复没有通过安全检查</Text>
                    ) : item.status === "FAILED" ? (
                      <View style={connectionProblem || item.failure === "QUOTA" ? styles.failedStack : styles.failedWrap}>
                        <Text style={styles.failedText}>
                          {item.failure === "QUOTA"
                            ? quotaMessage(quotaId === item.id && quotaWallet?.messageId === item.id ? quotaWallet.wallet : undefined, item, Date.now())
                            : connectionProblem ?? replyFailureMessages[item.failure ?? "ERROR"]}
                        </Text>
                        {item.retryable && !groupReadOnly && (
                          <Pressable accessibilityRole="button" disabled={retrying.has(item.id)}
                            accessibilityState={{ busy: retrying.has(item.id) }}
                            onPress={() => void handleRetry(item.id)} style={styles.retryBtn}>
                            <Text style={styles.retryText}>{retrying.has(item.id) ? "正在重试…" : "重新请求回复"}</Text>
                          </Pressable>
                        )}
                        {failedCompanionId && chat && client.saveConnection && (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => onOpenSettings(chat.id, failedCompanionId, true)}
                            style={styles.retryBtn}
                          >
                            <Text style={styles.retryText}>前往接入方式</Text>
                          </Pressable>
                        )}
                      </View>
                    ) : (
                      <>
                        {content.reply && <Pressable
                          disabled={!content.reply.messageId}
                          accessibilityRole={content.reply.messageId ? "button" : undefined}
                          accessibilityLabel="定位引用的原消息"
                          onPress={() => { if (content.reply?.messageId) void handleLoadOlder(content.reply.messageId); }}
                          style={styles.replyCard}>
                          <Text numberOfLines={2} style={styles.replyCardText}>{content.reply.speaker
                            ? `${content.reply.speaker}：${content.reply.excerpt}` : content.reply.excerpt}</Text>
                        </Pressable>}
                        {forwarded && (
                          <Pressable accessibilityRole="button"
                            onPress={() => {
                              if (forwarded.available) onOpenCommunityShare?.(forwarded.share);
                              else setToast(SHARE_UNAVAILABLE);
                            }}
                            onLongPress={openMessageMenu}>
                            <CommunityShareCard share={forwarded} resolveImage={resolveSharedImage} />
                          </Pressable>
                        )}
                        {!!item.images?.length && <View style={[styles.photoStack, isMine && styles.photoStackMine]}>
                        {item.images.map(image => (
                          <ChatHistoryImage key={image.path} image={image} storage={client.imageStorage}
                            sticker={sticker} delivery={delivery?.status ?? (image.path === fadingSticker ? "sent" : undefined)}
                            onDeliveryShown={finishFavoriteDelivery}
                            onRetry={delivery?.status === "failed" ? () => setFailureKey(delivery.send.key) : undefined}
                            previewUri={localSticker ? localSticker.previewUri : undefined}
                            onOpen={unconfirmed ? undefined : uri => setLightboxPhoto({ messageId: item.id, uri, path: image.path })}
                            onLongPress={unconfirmed ? undefined : triggerBubbleMenu(() => {
                              setQuoteResult("");
                              setFocusedMessage({ messageId: item.id, image, quote: quotePayload, reportable: canReport });
                            })} />
                        ))}
                        </View>}
                        {audioLength > 0 ? (
                          <View style={{ gap: 6 }}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={isMine ? voiceLabel : `${voiceLabel}，${AI_VOICE_MARK}`}
                              disabled={voiceBusy || (!canReport && !content.text && (!client.messageAudio || voiceStatus === "expired"))}
                              onPress={() => {
                                if (client.messageAudio && chat && voiceStatus !== "expired") {
                                  hapticImpactLight();
                                  void toggle(item.id, () => client.messageAudio!(chat.id, item.id));
                                }
                              }}
                              onLongPress={content.text || canReport || recallable ? () => {
                                setQuoteResult("");
                                setFocusedMessage({ messageId: item.id, voice: item, reportable: canReport });
                              } : undefined}
                              accessibilityActions={voiceA11yActions}
                              onAccessibilityAction={event => {
                                if (canReport && event.nativeEvent.actionName === "report") { beginReport(item.id); return; }
                                if (!content.text) return;
                                switch (event.nativeEvent.actionName) {
                                  case "transcript":
                                    setExpandedVoiceIds(prev => ({ ...prev, [item.id]: !prev[item.id] }));
                                    break;
                                  case "copy":
                                    void copyMessage(content.text);
                                    break;
                                  case "quote-reply":
                                    if (quotePayload) startReply(quotePayload);
                                    break;
                                }
                              }}
                              style={[
                                styles.voiceBubble,
                                { minWidth: Math.min(208, 146 + audioLength * 3) },
                                isMine && { flexDirection: "row-reverse" },
                              ]}
                            >
                              <VoiceTriggerCircle
                                status={voiceStatus}
                                iconColor={isMine ? theme.mineText : ui.accentInk}
                                isMine={isMine}
                                isDark={skin.isDark}
                              />
                              <VoiceWaveLine active={voiceStatus === "playing"} isMine={isMine} seed={item.id} />
                              <Text style={[styles.voiceDuration, isMine && { color: theme.mineText }]}>
                                {voiceStatus === "playing" && playback?.duration && playback.currentTime !== undefined
                                  ? Math.max(1, Math.ceil(playback.duration - playback.currentTime))
                                  : audioLength}"
                              </Text>
                            </Pressable>
                            {!isMine && <Text style={styles.voiceMark}>{AI_VOICE_MARK}</Text>}
                            {voiceStatus === "expired" && <Text style={styles.voiceMeta}>语音已过期</Text>}
                            {voiceStatus === "error" && <Text accessibilityRole="alert" style={styles.voiceMeta}>播放失败，可重试</Text>}
                            {expandedVoiceIds[item.id] && !!content.text && (
                              <Text style={[styles.voiceTranscript, isMine && { color: theme.mineText }]}>
                                {content.text}
                              </Text>
                            )}
                          </View>
                        ) : (
                          content.record ? <RecordCard record={content.record} onLongPress={openMessageMenu}
                            color={isMine ? theme.mineText : ui.ink} /> :
                          forwarded || imageOnly || (content.reply && !content.text) ? null : <>
                          <Pressable
                            onPress={handleBubbleTap}
                            onLongPress={openMessageMenu}
                            accessibilityActions={textA11yActions}
                            onAccessibilityAction={event => {
                              if (canReport && event.nativeEvent.actionName === "report") { beginReport(item.id); return; }
                              if (!quotePayload) return;
                              switch (event.nativeEvent.actionName) {
                                case "copy":
                                  void copyMessage(quotePayload.text);
                                  break;
                                case "quote-reply":
                                  startReply(quotePayload);
                                  break;
                              }
                            }}
                          >
                            <Text style={[styles.msgText, isMine && !isPureEmoji && { color: theme.mineText }, isPureEmoji && styles.emojiOnlyText]}>
                              {content.text || (content.toolOnly ? HIDDEN_CHAT_TOOL_CONTENT : "（消息暂不可显示）")}
                            </Text>
                          </Pressable>
                          </>
                        )}
                      </>
                    )}
                  </View>
                    );
                  })()}
                  {likedIds[item.id] && (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.heartBadge,
                        isMine ? styles.heartBadgeMine : styles.heartBadgeOther,
                        { backgroundColor: skin.isDark ? "rgba(42,32,44,0.72)" : "rgba(255,255,255,0.78)", borderColor: ui.highlight },
                      ]}
                    >
                      <Ionicons name="heart" size={11} color={ui.affection} />
                    </View>
                  )}
                  {reminderLabel && <Text style={styles.reminderLabel}>{reminderLabel}{remindersSilent && item.reminder?.status === "WAITING"
                    ? " · 通知没打开，App 关着时不会响" : ""}</Text>}
                </View>
              </View>
              </ChatBubbleMotionRow>
              {selectionControl(item)}
              </View>
              </View>
            );
          }}
        />
        {floatingDate && appActive && (
          <Animated.View pointerEvents="none" style={[styles.floatingDateWrap, { opacity: floatingDateOpacity }]}>
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Text style={[styles.floatingDateText, { color: ui.ink }]}>{floatingDate}</Text>
          </Animated.View>
        )}
        <ReturnToLatestPill
          visible={showReturnToLatest || newMessageCount > 0}
          newMessageCount={newMessageCount}
          glassTint={glassTint}
          reducedMotion={reducedMotion}
          onPress={() => {
            hapticImpactLight();
            stopJump();
            setHighlightedMessage(undefined);
            messageList.current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
            setShowReturnToLatest(false);
            setNewMessageCount(0);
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
              if (row) sendText(chat.id, row);
            }
          }} />}
        {!!returnable && <CommunityButton label={failedMedia ? "放回文字修改（图片要重新选）" : "放回输入框修改"} onPress={() => {
          if (!chat || !failureKey) return;
          if (failedMedia) mediaQueue.clear(chat.id, failureKey);
          else textQueue.removeFailed(chat.id, failureKey);
          setFailureKey(undefined);
          putBack(returnable);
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
        renderChat={renderScreenshot} unavailable={id => isRecalled(id) || isUnavailableShare(id)}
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
          if (Platform.OS === "ios") quoteFocusOnDismiss.current = open;
          else open();
          setFocusedMessage(undefined);
          Keyboard.dismiss();
        } : undefined}
        onMultiSelect={focusTarget?.status === "SENT" && !voiceBusy && !pickingPhotos ? () => {
          setFocusedMessage(undefined);
          setTray("none");
          setMentionOpen(false);
          Keyboard.dismiss();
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
          const focus = quoteFocusOnDismiss.current;
          quoteFocusOnDismiss.current = undefined;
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

      {!selecting && isGroup && !groupReadOnly && (mentionOpen || mentions.length > 0) && (
        <View style={styles.mentionsBar}>
          {chat.members.map(member => (
            <CommunityButton
              key={member.companionId}
              label={`@${member.displayName}`}
              selected={mentions.includes(member.companionId)}
              disabled={voiceBusy}
              onPress={() => updateMentions(current => current.includes(member.companionId)
                ? current.filter(id => id !== member.companionId) : [...current, member.companionId])}
            />
          ))}
        </View>
      )}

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

      {!selecting && (groupReadOnly ? (
        <View>
          <Text style={styles.quoteResult}>{featureLoadNotice ?? "群聊暂未开放发言，可以查看记录或删除会话。"}</Text>
          {retryFeatures && <CommunityButton label="重试读取功能状态" onPress={retryFeatures} />}
        </View>
      ) : (
        <View style={styles.composerWrap}>
          {visibleReply && <ComposerReplyStrip reply={visibleReply} reducedMotion={reducedMotion} disabled={voiceBusy} onRemove={() => setReply(undefined)} />}
          {photos.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
              style={styles.photoStrip} contentContainerStyle={styles.photoDraft}>
              {photos.map((photo, index) => <View key={photo.input.path} style={styles.photoTile}>
                <ExpoImage source={{ uri: photo.previewUri }} style={styles.photoThumb} cachePolicy="none"
                  accessibilityLabel={`待发送图片 ${index + 1}`} contentFit="cover" />
                <Pressable accessibilityRole="button" accessibilityLabel={`删除图片 ${index + 1}`}
                  style={styles.photoRemove} hitSlop={9} disabled={pickingPhotos} onPress={() => removePhotos([photo])}>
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
                onPress={() => {
                  setTray("none");
                  if (!voiceMode && (offline.current || hasConnectionIssue())) { setToast("当前无网络，联网后可发送语音。"); return; }
                  if (!voiceMode && mentions.length) { setToast("请先移除提及，再切换语音。"); return; }
                  if (!voiceMode && (client.listVoices || voiceEnabled !== true)) { void checkVoice(); return; }
                  if (voiceMode) {
                    focusAfterPanel.current = true;
                    setVoiceMode(false);
                  } else {
                    Keyboard.dismiss();
                    setMentionOpen(false);
                    setVoiceMode(true);
                  }
                }}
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
                onPress={() => {
                  setVoiceMode(false);
                  setMentionOpen(false);
                  if (!attachmentsOpen) {
                    Keyboard.dismiss();
                  }
                  setTray(attachmentsOpen ? "none" : "attachments");
                }}>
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
                <VoiceComposer active={appActive} disabled={!chat} onRecord={stopPlayback} onChange={setVoiceBusy} onSend={sendVoice} />
              </View>
            ) : (
              <ChatInputPill focused={inputFocusedState} expanded={expandedComposer}>
                {chat?.direct === false && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="提及家机"
                    disabled={voiceBusy}
                    onPress={() => setMentionOpen(value => !value)}
                    style={styles.mentionBtn}
                  >
                    <Ionicons name="at-outline" size={20} color={ui.accentInk} />
                  </Pressable>
                )}
                <ChatDraftInput
                  text={draftText}
                  focused={inputFocusedState}
                  inputRef={inputRef}
                  accessibilityLabel="聊天消息输入框"
                  testID="chat-composer"
                  onChangeText={value => {
                    // Words that were put back can be over the limit together: shortening them has to stay possible.
                    if (Array.from(value).length > MAX_MESSAGE_LENGTH && value.length >= draftText.get().length) {
                      setToast(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请删减后再输入。`);
                      return;
                    }
                    setEmojiCaret(undefined);
                    updateDraft(value);
                  }}
                  onFocus={() => {
                    inputFocused.current = true;
                    setInputFocusedState(true);
                    setTray("none");
                  }}
                  onBlur={() => {
                    inputFocused.current = false;
                    setInputFocusedState(false);
                  }}
                  onSelectionChange={({ nativeEvent }) => {
                    if (inputFocused.current) draftSelection.current = nativeEvent.selection;
                  }}
                  selection={emojiCaret}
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
              onPress={() => {
                setVoiceMode(false);
                if (tray === "emoji") {
                  setTray("none");
                  inputRef.current?.focus();
                } else {
                  Keyboard.dismiss();
                  setMentionOpen(false);
                  setTray("emoji");
                }
              }}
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
                        Animated.timing(sendPlaneAnim, { toValue: 1, duration: 100, useNativeDriver: Platform.OS !== "web" }),
                        Animated.spring(sendPlaneAnim, { toValue: 0, ...MOTION_SPRING.snappy, useNativeDriver: Platform.OS !== "web" }),
                      ]).start();
                    }
                    void handleSend();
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

          {tray === "emoji" && <ChatEmojiPanel key={ownerId} ownerId={ownerId} onInsert={insertEmoji}
            onSendFavorite={sendFavorite} onFavoriteToast={setToast}
            sendingDisabled={!client.imageStorage || pickingPhotos || voiceBusy || groupReadOnly || !chat} />}
          {attachmentsOpen && !keyboard.visible && (
            <AttachmentBloomMenu
              items={photoActions.map(action => ({
                key: action.source,
                label: action.label,
                icon: action.icon,
                disabled: !canAddPhoto,
                onPress: () => void pickPhotos(action.source),
              }))}
              footnote={photos.length >= MAX_CHAT_IMAGES ? `每条消息最多添加 ${MAX_CHAT_IMAGES} 张图片。` : undefined}
            />
          )}
          {((attachmentsOpen && !keyboard.visible) || photos.length > 0 || pickingPhotos) && <Text style={styles.attachmentHint}
            accessibilityLiveRegion={pickingPhotos || pending ? "polite" : "none"}>
            {pickingPhotos ? "正在处理图片…" : pending ? "正在上传或发送图片…"
              : "图片由平台模型服务商处理。"}
          </Text>}

        </View>
      ))}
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

const BRACKETED_OWNER_ACTIONS: Record<string, { action: string; label: string }> = {
  "向主人挥了挥手": { action: "WAVE", label: "TA 向你挥了挥手" },
  "摸了摸主人的头": { action: "PAT_HEAD", label: "TA 摸了摸你的头" },
  "抱了抱主人": { action: "HUG", label: "TA 抱了抱你" },
  "和主人抱了抱": { action: "HUG", label: "TA 抱了抱你" },
  "和主人贴了贴": { action: "CUDDLE", label: "TA 和你贴了贴" },
  "贴了贴主人": { action: "CUDDLE", label: "TA 和你贴了贴" },
};

const BRACKETED_ACTION_RE = /^[（(]\s*(向主人挥了挥手|摸了摸主人的头|抱了抱主人|和主人抱了抱|和主人贴了贴|贴了贴主人)\s*[）)]$/;

function normalizeBracketedOwnerAction(body?: string | null): { action: string; label: string } | undefined {
  const trimmed = body?.trim();
  if (!trimmed) return undefined;
  const match = BRACKETED_ACTION_RE.exec(trimmed);
  return match ? BRACKETED_OWNER_ACTIONS[match[1]!] : undefined;
}

function sameMessageGroup(a?: ChatMessage, b?: ChatMessage): boolean {
  if (!a || !b || a.action || b.action || a.status === "RECALLED" || b.status === "RECALLED") return false;
  if (a.companionId !== b.companionId) return false;
  if (normalizeBracketedOwnerAction(a.body) || normalizeBracketedOwnerAction(b.body)) return false;
  const ta = Date.parse(a.sentAt);
  const tb = Date.parse(b.sentAt);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return Math.abs(ta - tb) <= 3 * 60_000;
}

function VoiceTriggerCircle({
  status,
  iconColor,
  isMine,
  isDark,
}: {
  status?: "loading" | "playing" | "error" | "expired";
  iconColor: string;
  isMine: boolean;
  isDark: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const spin = useRef(new Animated.Value(0)).current;
  const isLoading = status === "loading";

  useEffect(() => {
    if (!isLoading || reducedMotion) {
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      spin.setValue(0);
    };
  }, [isLoading, reducedMotion, spin]);

  return (
    <View
      style={{
        width: 30,
        height: 30,
        borderRadius: 15,
        borderWidth: 0.8,
        borderColor: isMine || isDark ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.88)",
        backgroundColor: isMine || isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.46)",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {isLoading && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: 30,
            height: 30,
            borderRadius: 15,
            borderWidth: 1.6,
            borderColor: "transparent",
            borderTopColor: iconColor,
            opacity: reducedMotion ? 0.8 : 0.92,
            transform: reducedMotion
              ? []
              : [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }],
          }}
        />
      )}
      <Ionicons
        name={status === "playing" ? "pause" : "play"}
        style={status !== "playing" ? opticalIcon("play", 13) : undefined}
        size={13}
        color={iconColor}
      />
    </View>
  );
}

function ChatAvatar({ entityId, name, owner, avatar, size, onPress }: {
  entityId?: string;
  name: string;
  owner?: boolean;
  avatar?: string | null;
  size: number;
  onPress?: () => void;
}) {
  const face = <StableAvatar entityId={entityId ?? name} name={name} role={owner ? "owner" : "companion"} uri={avatar} size={size} />;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={`查看 ${name} 的主页`}
    hitSlop={6} onPress={onPress}>{face}</Pressable> : face;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  ...chatStyles(ui),
  voiceBubble: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 9, paddingVertical: 1 },
  voiceDuration: { fontSize: 13.5, fontWeight: "600", color: ui.ink, fontVariant: ["tabular-nums"], minWidth: 22, textAlign: "right" },
  voiceTranscript: { fontSize: 13.5, lineHeight: 20, color: ui.ink, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
  reminderLabel: { color: ui.muted, fontSize: 12, marginTop: 4 },
  voiceMeta: { fontSize: 12, color: ui.accentInk },
  voiceMark: { fontSize: 11, lineHeight: 13, color: ui.muted },
  mentionsBar: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 14, gap: 6, paddingBottom: 6 },
  root: { flex: 1, position: "relative" },
  timeline: { flex: 1, position: "relative", zIndex: 1 },
  floatingDateWrap: {
    position: "absolute",
    top: CHAT_HEADER_HEIGHT + 6,
    alignSelf: "center",
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
    backgroundColor: "transparent",
    overflow: "hidden",
    zIndex: 11,
  },
  floatingDateText: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.5,
    fontVariant: ["tabular-nums"],
  },
  unreadDivider: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  unreadDividerRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  newMessageLabel: { color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  historyError: { alignItems: "center", gap: 8, padding: CHROME.screenInset },
  historySpinner: { marginVertical: 12 },
  quoteResult: { color: ui.muted, textAlign: "center", paddingVertical: 8 },
  headerAvatarWrap: { position: "relative", alignItems: "center", justifyContent: "center" },
  avatarRippleRing: {
    position: "absolute",
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  errorBanner: {
    marginTop: CHAT_HEADER_HEIGHT + SPACING.gridGap,
    marginHorizontal: CHROME.screenInset,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: ui.white,
    borderWidth: 1,
    borderColor: ui.line,
  },
  errorText: { fontSize: 12.5, color: ui.danger },
  mutedText: { fontSize: 13.5, color: ui.muted },
  recallRow: { paddingVertical: SPACING.concentricPadding, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACING.concentricPadding },
  recallText: { color: ui.muted, fontSize: 12 },
  reeditText: { color: ui.accentInk, fontSize: 12 },
  actionEvent: { textAlign: "center", color: ui.muted, fontSize: 11, letterSpacing: 0.6 },
  heartBadge: {
    marginTop: -10,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  heartBadgeMine: { alignSelf: "flex-end", marginRight: 6 },
  heartBadgeOther: { alignSelf: "flex-start", marginLeft: 6 },
  failureAction: { minHeight: 44, minWidth: 44, alignSelf: "center", alignItems: "center", justifyContent: "center" },
  reportInset: { paddingLeft: 30 },
  reportInsetMine: { paddingRight: 30 },
  reportSelect: { alignItems: "flex-start", justifyContent: "center", zIndex: 1 },
  reportSelectMine: { alignItems: "flex-end" },
  reportButtons: { flexDirection: "row", gap: 8, justifyContent: "space-between" },
  activityLabel: { color: ui.muted, fontSize: 11, marginBottom: 3 },
  failedWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  failedStack: { alignItems: "flex-start", gap: 8 },
  failedText: { fontSize: 13, color: ui.danger },
  retryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ui.accentWash,
  },
  retryText: { fontSize: 12, fontWeight: "600", color: ui.accentInk },
  photoStrip: { flexGrow: 0 },
  photoDraft: { alignItems: "center", gap: 12, paddingTop: 4, paddingRight: 4 },
  photoStack: { alignItems: "flex-start", gap: SPACING.concentricPadding },
  photoStackMine: { alignItems: "flex-end" },
  photoTile: { position: "relative" },
  photoThumb: { width: 42, height: 42, borderRadius: RADIUS.bubbleTail },
  photoRemove: { position: "absolute", top: -4, right: -4, width: 24, height: 24,
    alignItems: "center", justifyContent: "center", borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, backgroundColor: ui.background[0] },
  attachmentHint: { color: ui.muted, fontSize: 10, lineHeight: 14, textAlign: "center" },
  replyStrip: { flexDirection: "row", alignItems: "center", minHeight: 38, gap: 8, paddingLeft: 12, paddingRight: 5 },
  replyStripText: { flex: 1, minWidth: 0, color: ui.muted, fontSize: 12 },
  replyRemove: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  replyCard: { borderLeftWidth: 2, borderLeftColor: ui.line, backgroundColor: ui.accentWash,
    paddingHorizontal: 7, paddingVertical: 4, marginBottom: 5, borderRadius: RADIUS.bubbleTail },
  replyCardText: { color: ui.muted, fontSize: 12, lineHeight: 16 },
  mentionBtn: {
    minHeight: INPUT_MIN_HEIGHT,
    justifyContent: "center",
    zIndex: 2,
  },

});

function ComposerReplyStrip({ reply, reducedMotion, disabled, onRemove }: {
  reply: ChatReply; reducedMotion: boolean; disabled: boolean; onRemove: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: reducedMotion ? REDUCED_MOTION_FADE_MS : 180,
      isInteraction: false, useNativeDriver: Platform.OS !== "web" });
    animation.start();
    return () => animation.stop();
  }, [progress, reducedMotion]);
  return <Animated.View style={[styles.replyStrip, {
    opacity: progress, transform: [{ translateY: reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
  }]}>
    <LiquidGlassSurface glass variant="capsule" borderRadius={INPUT_RADIUS} style={StyleSheet.absoluteFill} />
    <Text numberOfLines={1} style={styles.replyStripText}>{reply.speaker ? `回复 ${reply.speaker}：` : ""}{reply.excerpt.replace(/\s+/g, " ")}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="移除引用" style={styles.replyRemove} disabled={disabled} onPress={onRemove}>
      <Ionicons name="close" size={17} color={ui.secondaryIcon} />
    </Pressable>
  </Animated.View>;
}

function ChatDepthFocusMenu({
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

function HeaderTitleSwap({
  title,
  replying,
  statusText,
  reducedMotion,
  titleStyle,
  typingColor,
}: {
  title: string;
  replying: boolean;
  statusText: string;
  reducedMotion: boolean;
  titleStyle: object;
  typingColor: string;
}) {
  const progress = useRef(new Animated.Value(replying ? 1 : 0)).current;
  const activeStatusRef = useRef(statusText);
  if (replying) activeStatusRef.current = statusText;
  const displayStatus = replying ? statusText : activeStatusRef.current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      progress.setValue(replying ? 1 : 0);
      return;
    }
    Animated.timing(progress, {
      toValue: replying ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [progress, reducedMotion, replying]);

  const titleOpacity = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const titleY = reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [0, -4] });
  const typingOpacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const typingY = reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [4, 0] });

  return (
    <View style={headerSwapStyles.box}>
      <Text accessible={false} importantForAccessibility="no" style={[titleStyle, headerSwapStyles.titleMeasure]} numberOfLines={1}>{title}</Text>
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={headerSwapStyles.statusMeasure}>
        <View style={headerSwapStyles.loaderMeasure} />
        <Text numberOfLines={1} style={headerSwapStyles.typingLabel}>{displayStatus}</Text>
      </View>
      <Animated.View
        pointerEvents={replying ? "none" : "auto"}
        style={[
          headerSwapStyles.titleFlow,
          { opacity: titleOpacity, transform: [{ translateY: titleY }] },
        ]}
      >
        <Text style={titleStyle} numberOfLines={1}>{title}</Text>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        aria-hidden={!replying}
        accessibilityElementsHidden={!replying}
        importantForAccessibility={replying ? "auto" : "no-hide-descendants"}
        style={[
          headerSwapStyles.layer,
          headerSwapStyles.typingLayer,
          { opacity: typingOpacity, transform: [{ translateY: typingY }] },
        ]}
      >
        {replying ? <DewdropLoader size="sm" /> : <View style={headerSwapStyles.loaderMeasure} />}
        <Text style={[headerSwapStyles.typingLabel, { color: typingColor }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {displayStatus}
        </Text>
      </Animated.View>
    </View>
  );
}

const headerSwapStyles = StyleSheet.create({
  box: { height: 24, justifyContent: "center", alignItems: "center", flexShrink: 1 },

  titleMeasure: { position: "relative", height: 0, opacity: 0 },
  titleFlow: { position: "absolute", left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  statusMeasure: { flexDirection: "row", alignItems: "center", gap: 4, opacity: 0 },
  loaderMeasure: { width: 22 },
  layer: { position: "absolute", left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  typingLayer: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
  typingLabel: { fontSize: 13.5, fontWeight: "600", flexShrink: 1 },
});

function ReturnToLatestPill({
  visible,
  newMessageCount,
  glassTint,
  reducedMotion,
  onPress,
}: {
  visible: boolean;
  newMessageCount: number;
  glassTint: "light" | "dark";
  reducedMotion: boolean;
  onPress: () => void;
}) {
  const { skin, ui } = useSkin();
  const [rendered, setRendered] = useState(visible);
  const anim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (visible) {
      setRendered(true);
      anim.stopAnimation();
      if (reducedMotion) {
        anim.setValue(1);
        return;
      }
      Animated.timing(anim, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }).start();
    } else if (rendered) {
      anim.stopAnimation();
      if (reducedMotion) {
        anim.setValue(0);
        setRendered(false);
        return;
      }
      Animated.timing(anim, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: native,
      }).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
  }, [anim, reducedMotion, rendered, visible]);

  if (!rendered) return null;

  const hasUnread = newMessageCount > 0;
  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.88)";

  return (
    <Animated.View
      pointerEvents={visible ? "box-none" : "none"}
      style={[
        returnPillStyles.wrap,
        {
          opacity: anim,
          transform: [
            {
              translateY: reducedMotion
                ? 0
                : anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }),
            },
          ],
        },
      ]}
    >
      <PressableScale
        variant="capsule"
        haptic="none"
        accessibilityRole="button"
        accessibilityLabel={hasUnread ? `${newMessageCount} 条新消息，回到最新` : "回到底部"}
        onPress={onPress}
        style={[
          returnPillStyles.pill,
          SOFT_SURFACE_SHADOW,
          { shadowColor: ui.shadow, borderColor: silverRim },
          !hasUnread && returnPillStyles.compactCircle,
        ]}
        contentStyle={[
          returnPillStyles.inner,
          hasUnread ? opticalCapsulePadding("leadingIcon", 13) : returnPillStyles.compactInner,
        ]}
      >
        <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons name="arrow-down" size={17} color={ui.accentInk} />
        {hasUnread ? (
          <Text accessibilityLiveRegion="polite" style={[returnPillStyles.label, { color: ui.ink }]}>
            {newMessageCount} 条新消息
          </Text>
        ) : null}
      </PressableScale>
    </Animated.View>
  );
}

const returnPillStyles = StyleSheet.create({
  wrap: {
    position: "absolute",
    right: 16,
    bottom: 12,
    zIndex: 14,
  },
  pill: {
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  compactCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  inner: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  compactInner: {
    width: 40,
    height: 40,
    paddingHorizontal: 0,
  },
  label: {
    fontSize: 12.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
