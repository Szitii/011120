import { useReducer, useSyncExternalStore } from "react";
import { delivery } from "./delivery";
import { poll } from "../state/polling";
import { opticalIcon } from "../components/optical-icon";
import { localBinding, type CompanionModes } from "../onboarding/companion-setup";
import { getLocalAgentStatus, LOCAL_AGENT_OFFLINE_NOTICE, LOCAL_AGENT_REPLY_TIMEOUT_MS, LOCAL_AGENT_TIMEOUT_NOTICE, localAgentReplyState } from "./local-agent";
import { applyChatRecall, canRecallMessage, mergeChatMessages, projectChatHead, recallEditingText, recalledReply, recallErrorMessage } from "./chat-recall";
import type { FavoriteDeliveryStatus } from "./favorite-delivery";
import { CommunityShareCard, type ResolveSharedImage } from "./CommunityShareCard";
import { SHARE_UNAVAILABLE, type CommunityShareTarget } from "../community/share-message";
import * as ImagePicker from "expo-image-picker";
import { Image as ExpoImage } from "expo-image";
import { preparePostImage, randomUuidLower, readMediaBytes } from "../community/imagePrep";
import { ChatReportForm, MAX_CHAT_REPORT_MESSAGES } from "./ChatReportForm";
import { ChatHistoryImage } from "./ChatHistoryImage";
import { chatImageMime, discardChatImages, MAX_CHAT_IMAGES, stageChatImages, type ChatImageDraft } from "./chat-images";
import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import type { UiPalette } from "../theme/skinTokens";
import { GLASS_MATERIAL } from "../theme/skinTokens";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Easing,
  FlatList,
  Keyboard,
  Modal,
  Platform,

  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextStyle,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import { setStringAsync } from "expo-clipboard";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { MOTION_SPRING, motionTokens, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticImpactMedium } from "../utils/haptics";
import { opticalCapsulePadding } from "../components/OpticalCapsule";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, ChatImage, ChatMessage, ChatRecallResult, ChatSendResult, ChatVoiceInput, Wallet } from "../../../contracts/chat";
import { chatActivityFeedback } from "./chat-activity";
import { chatReminderLabel } from "./reminders";
import { connectionFailureMessage } from "./connection-failure";
import { formatChatAction } from "./actions";
import { chatTimeDivider } from "./message-time";
import { compareChatMessages, firstUnreadMessageId, incomingChatMessages, visibleUnreadMessageId } from "./unread";
import type { HistorySelection } from "./history-search";
import { makeIdempotencyKey, type ChatClient } from "./client";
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
import { VoiceWaveLine } from "./VoiceWaveLine";
import { ChatBubbleMotionRow } from "./ChatBubbleMotionRow";
import { AttachmentBloomMenu } from "./AttachmentBloomMenu";
import type { FavoriteEmoji } from "./favorite-emoji-index";
import { saveChatImageFavorite } from "./favorite-emoji-store";
import { displayChatContent, encodeChatReply, FAVORITE_STICKER_BODY, HIDDEN_CHAT_TOOL_CONTENT, isFavoriteSticker, MAX_CHAT_BODY, unavailableShareReply, type ChatReply } from "./chat-content";
import { floatingDateDuringScroll } from "./chat-viewport";
import { useChatKeyboard } from "./useChatKeyboard";
import { ChatEmojiPanel } from "./ChatEmojiPanel";
import { insertChatEmoji, type ComposerSelection } from "./emoji";
import { quotaMessage } from "../wallet/wallet";
import { useVoicePlayback } from "./useVoicePlayback";
import { useAppIsActive } from "../state/useAppIsActive";
import {
  loadChatTheme,
  resolveChatThemeStyles,
  type ChatThemePreference,
} from "../theme/chatThemes";


const replyFailureMessages = {
  UNAVAILABLE: "当前没有可用模型，家机暂时无法回复。",
  DISABLED: "平台模型暂时关闭",
  ERROR: "这条回复没发出来，可以重试",
};

const MAX_MESSAGE_LENGTH = MAX_CHAT_BODY;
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
const INPUT_RADIUS = 19;
const INPUT_MIN_HEIGHT = 40;
const INPUT_MAX_HEIGHT = 108;
const CHAT_BUBBLE_WIDTH_FRACTION = 0.72;
const webInputSizing = Platform.OS === "web" ? { fieldSizing: "content" } as TextStyle : undefined;
const CHAT_HEADER_HEIGHT = 54;
const CHAT_HEADER_BUTTON = 38;
const CHAT_HEADER_FADE = 32;

export function ChatScreen({
  client,
  initialChatId,
  initialHistorySelection,
  onHistoryApplied,
  companionId, companionModes,
  companionName,
  ownerName,
  ownerAvatar,
  ownerId,
  autoFocus = false,
  backLabel = "返回",
  onBackToHome,
  onSaveQuote,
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
}: {
  client: ChatClient;
  draftStore: ChatDraftStore;
  initialChatId?: string;
  initialHistorySelection?: HistorySelection;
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
  onSaveQuote?: (quote: QuoteInput) => Promise<void>;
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
  const [lightboxPhoto, setLightboxPhoto] = useState<{ messageId: string; uri: string }>();
  const [longPressPulse, setLongPressPulse] = useState<{ id: string; seq: number }>();
  const [heartPulse, setHeartPulse] = useState<{ id: string; seq: number }>();
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const mountTimeRef = useRef(Date.now());
  const sendPlaneAnim = useRef(new Animated.Value(0)).current;
  const sendBtnScale = useRef(new Animated.Value(0)).current;
  const plusRotateAnim = useRef(new Animated.Value(0)).current;
  const { playback, toggle, stop: stopPlayback } = useVoicePlayback();
  const [floatingDate, setFloatingDate] = useState<string>();
  const dateUntil = useRef(0);
  const scrollMotion = useRef<"idle" | "drag" | "momentum">("idle");
  const floatingDateOpacity = useRef(new Animated.Value(0)).current;
  const floatingDateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const topVisibleSentAtRef = useRef<string | undefined>(undefined);
  const avatarTilt = useRef(new Animated.Value(0)).current;
  const avatarRipple = useRef(new Animated.Value(0)).current;
  const appActive = useAppIsActive();
  const wasActive = useRef(appActive);
  const [chat, setChat] = useState<Chat | null>(null);
  const isGroup = chat?.direct === false;
  const groupReadOnly = isGroup && !groupSendEnabled;
  const readSnapshot = useCallback(() => {
    const cached = initialChatId && client.localHistory?.().get(initialChatId);
    return cached ? mergeChatMessages([], cached, client.isMessageRecalled, client.isShareUnavailable).slice(0, 40) : [];
  }, [client, initialChatId]);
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
  const [favoriteDelivery, setFavoriteDelivery] = useState<FavoriteDelivery>();
  const favoriteRetryRef = useRef<FavoriteSend | undefined>(undefined);
  const confirmedStickerPreviews = useRef(new Map<string, ChatImageDraft>());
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
  const historySelectionRef = useRef(initialHistorySelection);
  const onHistoryAppliedRef = useRef(onHistoryApplied);
  onHistoryAppliedRef.current = onHistoryApplied;
  const [highlightedMessage, setHighlightedMessage] = useState<string>();
  const jump = useRef<{ id: string; attempts: number; kind: "search" | "unread" } | undefined>(undefined);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const visibleMessages = useMemo(() => {
    const visible = messages.filter((item, index) => {
      if (!item.action || item.companionId !== null) return true;
      const newer = messages[index - 1];
      return !(newer?.action && newer.companionId === null);
    });
    const send = favoriteDelivery?.send;
    if (!send || messages.some(message => favoritePath(message) === send.image.input.path)) return visible;
    const { path, width, height } = send.image.input;
    const pending: ChatMessage = {
      id: send.key, companionId: null, sentAt: send.sentAt, body: FAVORITE_STICKER_BODY,
      mentions: [], status: "SENT", failure: null, retryable: false,
      images: [{ path, width: width ?? null, height: height ?? null, seen: null }],
    };
    return [pending, ...visible];
  }, [favoriteDelivery, messages]);
  useEffect(() => {
    if (favoriteDelivery?.status !== "failed") return;
    const retry = favoriteDelivery.send;
    if (!messages.some(message => favoritePath(message) === retry.image.input.path)) return;
    confirmedStickerPreviews.current.set(retry.image.input.path, retry.image);
    favoriteRetryRef.current = undefined;
    setFavoriteDelivery({ send: retry, status: "sent" });
  }, [favoriteDelivery, messages]);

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

  const onViewableMessages = useCallback<ViewableMessages>(({ viewableItems }) => {
    const visible = viewableItems.filter(row => row.isViewable);
    const ids = new Set<string>(visible.map(row => row.item.id));
    const topRow = visible[visible.length - 1];
    if (topRow?.item?.sentAt) topVisibleSentAtRef.current = topRow.item.sentAt;
    if (waitingForUnread.current && !ids.has(waitingForUnread.current)) return;
    waitingForUnread.current = undefined;
    visibleAnchor.current = ids.values().next().value;
    setViewedIds(ids);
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

  const [outbox, dispatch] = useReducer(delivery, { phase: "idle" });
  const pending = outbox.phase === "sending" ? outbox.payload : undefined;
  const textQueue = draftStore.outbox;
  const textRows = useSyncExternalStore(textQueue.subscribe, () => textQueue.read(chat?.id ?? ""), () => textQueue.read(""));
  const textBusy = textRows.some(row => row.state !== "failed");
  const sending = textBusy || !!pending && pending.kind !== "voice";
  const [error, setError] = useState<string | null>(null);
  const [voiceInput, setVoiceInput] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [tray, setTray] = useState<"none" | "emoji" | "attachments">("none");
  const [themePref, setThemePref] = useState<ChatThemePreference>({ bubbleSkin: "auto", background: "auto" });
  const [attachNotice, setAttachNotice] = useState("");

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
    if (Platform.OS === "web" || !appActive || !client.sendVoice) { setVoiceInput(false); return; }
    let current = true;
    void client.listVoices?.().then(result => {
      if (current) setVoiceInput(result.input === true);
    }).catch(() => { if (current) setVoiceInput(false); });
    return () => { current = false; };
  }, [appActive, client]);

  useEffect(() => {
    const id = chat?.id ?? initialChatId;
    if (!id) return;
    let current = true;
    void loadChatTheme(ownerId, id).then(pref => { if (current) setThemePref(pref); });
    return () => { current = false; };
  }, [chat?.id, initialChatId, ownerId]);

  const initialDraftKey = initialChatId
    ? chatDraftKey(ownerId, { chatId: initialChatId })
    : companionId
      ? chatDraftKey(ownerId, { companionId })
      : undefined;
  const [draft, setDraft] = useState(() => draftStore.read(initialDraftKey).text);
  const [mentions, setMentions] = useState<string[]>(() => draftStore.read(initialDraftKey).mentions);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [expandedVoiceIds, setExpandedVoiceIds] = useState<Record<string, boolean>>({});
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
  const selectingReport = reportSelection !== undefined;
  const [reply, setReply] = useState<ChatReply>();
  const recallPending = useRef<{ session: number } | undefined>(undefined);
  const [recallDraft, setRecallDraft] = useState<{ id: string; text: string }>();
  const visibleReply = recalledReply(unavailableShareReply(reply, isUnavailableShare), isRecalled);
  const [toast, setToast] = useState("");
  const clearToast = useCallback(() => setToast(""), []);
  const savingImage = useRef<AbortController | undefined>(undefined);
  const [quoteSaving, setQuoteSaving] = useState(false);
  const [quoteResult, setQuoteResult] = useState("");
  const [inputFocusedState, setInputFocusedState] = useState(false);
  const quotePending = useRef(false);
  const quoteFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteFocusOnDismiss = useRef<(() => void) | undefined>(undefined);
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const screenRef = useRef<React.ComponentRef<typeof View>>(null);
  const anchorKeyboard = useCallback(() => messageList.current?.scrollToOffset({ offset: 0, animated: false }), []);
  const keyboard = useChatKeyboard(screenRef, inputRef, latestOffset, jump, anchorKeyboard, reducedMotion);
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
    if (tray === "none") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setTray("none");
      setAttachNotice("");
      return true;
    });
    return () => subscription.remove();
  }, [tray]);
  useEffect(() => {
    if (!selectingReport || reportFormOpen) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setReportSelection(undefined);
      return true;
    });
    return () => subscription.remove();
  }, [selectingReport, reportFormOpen]);

  const chatIdRef = useRef<string | undefined>(initialChatId);
  const sessionRef = useRef(0);
  const sendingRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const retryingRef = useRef(new Set<string>());
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const pollInFlightRef = useRef(false);
  const reqVersionRef = useRef(0);
  const cursorExhaustedRef = useRef(false);
  const [photos, setPhotos] = useState<ChatImageDraft[]>([]);
  const photoDraft = useRef<ChatImageDraft[]>([]);
  const [pickingPhotos, setPickingPhotos] = useState(false);
  const pickingPhotosRef = useRef(false);
  const [imageRetry, setImageRetry] = useState(false);
  const pendingSendRef = useRef<{ text: string; key: string } | null>(null);
  const draftKeyRef = useRef<string | undefined>(initialDraftKey);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const mentionsRef = useRef(mentions);
  mentionsRef.current = mentions;

  const saveDraft = useCallback((text: string, companionIds: string[]) => {
    draftStore.write(draftKeyRef.current, { text, mentions: companionIds });
  }, [draftStore]);

  const updateDraft = useCallback((text: string) => {
    draftRef.current = text;
    setDraft(text);
    saveDraft(text, mentionsRef.current);
  }, [saveDraft]);

  const updateMentions = useCallback((change: (current: string[]) => string[]) => {
    const next = change(mentionsRef.current);
    mentionsRef.current = next;
    setMentions(next);
    saveDraft(draftRef.current, next);
  }, [saveDraft]);

  const adoptDraftKey = useCallback((targetChatId: string) => {
    const nextKey = chatDraftKey(ownerId, { chatId: targetChatId });
    if (!nextKey || nextKey === draftKeyRef.current) return;
    const restored = draftStore.adopt(draftKeyRef.current, nextKey);
    draftKeyRef.current = nextKey;
    draftRef.current = restored.text;
    draftSelection.current = undefined;
    setEmojiCaret(undefined);
    mentionsRef.current = restored.mentions;
    setDraft(restored.text);
    setMentions(restored.mentions);
  }, [draftStore, ownerId]);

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

    void client.markRead(chatId, messageToRead).then(updated => {
      if (session !== sessionRef.current) return;
      sendingRead.current = undefined;
      lastRead.current = key;
      setChat(current => current?.id === chatId
        ? { ...current, readUpTo: updated.readUpTo, unreadCount: updated.unreadCount } : current);
      onRead?.();
    }).catch(() => {
      // The next successful refresh can retry the same visible read position.
      if (session === sessionRef.current) sendingRead.current = undefined;
    });
  }, [client, appActive, loading, chat, messageToRead, onRead]);

  const loadLatest = useCallback(async (targetChatId: string, silent = false, selection?: HistorySelection) => {
    if (silent && pollInFlightRef.current) return;
    const reqVersion = silent ? reqVersionRef.current : ++reqVersionRef.current;
    const current = () => chatIdRef.current === targetChatId && reqVersion === reqVersionRef.current;
    if (silent) pollInFlightRef.current = true;
    else {
      cursorExhaustedRef.current = false;
      setLoading(true);
    }

    try {
      const page = await client.getChat(targetChatId);
      if (!current()) return;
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
        if (!current()) return;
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
            jump.current = { id: selection.id, attempts: 0, kind: "search" };
            setHighlightedMessage(selection.id);
          } else {
            setToast("这条消息暂不可查看。");
          }
        } else if (firstUnread) {
          waitingForUnread.current = firstUnread;
          jump.current = { id: firstUnread, attempts: 0, kind: "unread" };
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
      setChat(projectChatHead(page.chat, id => !!client.isMessageRecalled?.(id)));
      setMessages(previous => mergeChatMessages(silent ? previous : [], items,
        client.isMessageRecalled, client.isShareUnavailable));
      if (!silent) setError(null);
      return true;
    } catch (e) {
      if (current() && e instanceof ApiProblemError && [401, 403, 404].includes(e.status)) {
        draftStore.outbox.clear(targetChatId);
        setMessages([]);
        setChat(null);
        setError(safeClientMessage(e).title);
      } else if (!silent && current()) setError(safeClientMessage(e).title);
    } finally {
      if (silent) pollInFlightRef.current = false;
      else if (current()) setLoading(false);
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
      setViewedIds(new Set());
      setChat(null);
      setMessages(readSnapshot());
      dispatch({ phase: "reset" });
      sendingRef.current = false;
      setReportSelection(undefined);
      setReportFormOpen(false);
      setFocusedMessage(undefined);
      setReportNotice("");
      setPhotos([]);
      setImageRetry(false);
      setFavoriteDelivery(undefined);
      setReply(undefined);
      setRecallDraft(undefined);
      setLightboxPhoto(undefined);
      setAttachNotice("");
      pendingSendRef.current = null;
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
        let targetId = initialChatId;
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
        const loaded = await loadLatest(targetId, false, selection);
        if (active && loaded && selection) {
          historySelectionRef.current = undefined;
          onHistoryAppliedRef.current?.();
        }
        if (active && autoFocus && !selection) {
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
      if (!sendingRef.current) void discardChatImages(client.imageStorage, abandoned);
      savingImage.current?.abort();
      savingImage.current = undefined;
      for (const image of confirmedStickerPreviews.current.values()) image.revokePreview?.();
      confirmedStickerPreviews.current.clear();
      if (favoriteRetryRef.current) {
        void discardChatImages(client.imageStorage, [favoriteRetryRef.current.image]);
        favoriteRetryRef.current = undefined;
      }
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
  }, [client, initialChatId, companionId, autoFocus, loadLatest, bootstrapRevision, adoptDraftKey]);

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
    if (err instanceof ApiProblemError && err.status === 409 && err.code === "INVALID_STATE") {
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
    if (!client.imageStorage || pickingPhotosRef.current || sendingRef.current || imageRetry) return;
    const remaining = MAX_CHAT_IMAGES - photoDraft.current.length;
    if (remaining <= 0) return;
    const session = sessionRef.current;
    pickingPhotosRef.current = true;
    setPickingPhotos(true);
    setAttachNotice("");
    try {
      const camera = source === "camera";
      if (camera && Platform.OS !== "web") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (session !== sessionRef.current) return;
        if (!permission.granted) {
          setAttachNotice("相机权限未开启，可在系统设置中允许拍摄，或从相册选图。");
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"], quality: 1,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: remaining });
      if (result.canceled || session !== sessionRef.current) return;
      let rejected = result.assets.length > remaining;
      for (const asset of result.assets.slice(0, remaining)) {
        try {
          const image = await preparePostImage(asset);
          if (session !== sessionRef.current) {
            image.revokePreview?.();
            return;
          }
          const next = [...photoDraft.current, {
            ...image, input: { path: `chat/${randomUuidLower()}.${image.ext}`, width: image.width, height: image.height },
          }];
          photoDraft.current = next;
          setPhotos(next);
        } catch {
          rejected = true;
        }
      }
      if (rejected && session === sessionRef.current) {
        setAttachNotice("部分图片未加入。每条最多 4 张，单张须能处理为 1 MB 内的 JPG、PNG 或 WebP。");
      }
    } catch {
      if (session === sessionRef.current) {
        setAttachNotice(source === "camera" ? "无法打开相机，可检查权限或从相册选图。" : "无法打开系统相册，请检查相册权限后重试。");
      }
    } finally {
      pickingPhotosRef.current = false;
      if (session === sessionRef.current) setPickingPhotos(false);
    }
  }

  function removePhotos(removed: ChatImageDraft[]) {
    if (sendingRef.current || pickingPhotosRef.current) return;
    const session = sessionRef.current;
    const next = photoDraft.current.filter(photo => !removed.includes(photo));
    photoDraft.current = next;
    setPhotos(next);
    if (!next.length) setImageRetry(false);
    setAttachNotice("");
    void discardChatImages(client.imageStorage, removed).then(cleaned => {
      if (!cleaned && session === sessionRef.current) setAttachNotice("部分已上传的图片未能清理。");
    });
  }

  function sendFavorite(item: FavoriteEmoji, source: { uri: string; release?: () => void }) {
    if (!chatIdRef.current || !client.imageStorage || groupReadOnly || voiceBusy || imageRetry
      || pickingPhotosRef.current || sendingRef.current || favoriteRetryRef.current) return false;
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

  const finishFavoriteDelivery = useCallback((path: string) => {
    setFavoriteDelivery(current => current?.status === "sent" && current.send.image.input.path === path ? undefined : current);
  }, []);

  function cancelFavoriteRetry() {
    const retry = favoriteRetryRef.current;
    if (!retry || sendingRef.current) return;
    favoriteRetryRef.current = undefined;
    setFavoriteDelivery(undefined);
    setAttachNotice("");
    void discardChatImages(client.imageStorage, [retry.image]);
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
    const plainText = draftRef.current.trim();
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
    const storage = client.imageStorage;
    if (groupReadOnly || voiceBusy || (!text && !selected.length) || (selected.length && !storage)
        || Array.from(text).length > MAX_MESSAGE_LENGTH || !targetId || sendingRef.current || pickingPhotosRef.current) return;
    const session = sessionRef.current;
    const current = () => session === sessionRef.current;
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
      setAttachNotice("");
      if (latestOffset.current > LATEST_SCROLL_DISTANCE) anchorKeyboard();
      return;
    }
    if (textBusy) return;
    sendingRef.current = true;
    setAttachNotice("");
    if (favorite) {
      favoriteRetryRef.current = undefined;
      setFavoriteDelivery({ send: favorite, status: "sending" });
      if (latestOffset.current > LATEST_SCROLL_DISTANCE) anchorKeyboard();
    } else {
      draftSelection.current = undefined;
      setEmojiCaret(undefined);
      setTray("none");
    }
    const recipients = !favorite && chat?.direct === false ? mentions : [];
    const signature = JSON.stringify([text, recipients, selected.map(photo => photo.input.path)]);
    const key = favorite?.key ?? (pendingSendRef.current?.text === signature
      ? pendingSendRef.current.key : makeIdempotencyKey("chat-msg"));
    dispatch({ phase: "sending", key, payload: favorite ? { kind: "favorite" }
      : { kind: "message", text: plainText, previews: selected.map(photo => photo.previewUri) } });
    if (!favorite) pendingSendRef.current = { text: signature, key };
    let sendingMessage = false;
    let confirmed = false;

    try {
      const images = selected.length && storage ? await stageChatImages(storage, selected, readMediaBytes, current) : undefined;
      if (!current()) return;
      if (images && !favorite) {
        setImageRetry(true);
        setMentionOpen(false);
      }
      sendingMessage = true;
      const res = await client.sendMessage(targetId, text, recipients, key, images);
      confirmed = true;
      if (!current()) {
        selected.forEach(photo => photo.revokePreview?.());
        return;
      }
      if (favorite) {
        confirmedStickerPreviews.current.set(favorite.image.input.path, favorite.image);
        setFavoriteDelivery({ send: favorite, status: "sent" });
      } else {
        selected.forEach(photo => photo.revokePreview?.());
        pendingSendRef.current = null;
        if (activeReply) setReply(undefined);
        if (selected.length) {
          photoDraft.current = [];
          setPhotos([]);
          setImageRetry(false);
          updateDraft("");
        }
        updateMentions(() => []);
        setMentionOpen(false);
      }
      acceptSent(res, targetId);
    } catch (error) {
      if (!current()) return;
      if (favorite) {
        favoriteRetryRef.current = favorite;
        setFavoriteDelivery({ send: favorite, status: "failed" });
        const atLimit = error instanceof ApiProblemError && error.code === "IMAGE_LIMIT";
        setToast(atLimit ? "今天发送图片已达上限（30 张，按 UTC 日期计算）。"
          : sendingMessage ? writeError(error) : "收藏表情上传失败，请检查网络后重试。");
      } else if (!sendingMessage) {
        setAttachNotice("图片上传失败，请检查网络或存储权限后重试。");
      } else if (error instanceof ApiProblemError && error.code === "IMAGE_LIMIT") {
        setAttachNotice("今天发送图片已达上限（30 张，按 UTC 日期计算）。");
      } else {
        setAttachNotice(`${writeError(error)} 可重新发送原消息，或取消这批图片。`);
      }
    } finally {
      if (current()) {
        sendingRef.current = false;
        dispatch({ phase: confirmed ? "sent" : "failed", key });
      } else {
        if (!confirmed) void discardChatImages(storage, selected);
        if (favorite) void discardChatImages(storage, draftImages);
      }
    }
  }

  const localCompanionId = chat ? (chat.direct ? chat.members[0]?.companionId : undefined) : companionId;
  const baseLocalStatus = localCompanionId ? companionModes?.[localCompanionId]?.local : undefined;
  const [bindingSnapshot, setBindingSnapshot] = useState<{ id: string; status: typeof baseLocalStatus }>();
  useEffect(() => {
    if (appActive === false || !localCompanionId || !client.listAgentKeys) return;
    let active = true;
    const id = localCompanionId;
    const stop = poll(async () => {
      let local = baseLocalStatus;
      try {
        const keys = await client.listAgentKeys!(id);
        const status = getLocalAgentStatus(localBinding(keys.items, id), Date.now());
        if (!active) return;
        local = status === "unbound" ? undefined : status;
        setBindingSnapshot({ id, status: local });
      } catch { /* Keep the last known state during a transient network failure. */ }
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
    if (chatIdRef.current === id && chat?.id === id) acceptSent(result, id);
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
      if (editingText) setRecallDraft({ id: item.id, text: editingText });
      const sticker = favoritePath(item);
      if (sticker) {
        confirmedStickerPreviews.current.get(sticker)?.revokePreview?.();
        confirmedStickerPreviews.current.delete(sticker);
        setFavoriteDelivery(current => current?.send.image.input.path === sticker ? undefined : current);
      }
      setToast("");
    } catch (error) {
      if (session === sessionRef.current) setToast(error instanceof ApiProblemError
        ? recallErrorMessage(error.status, error.code) : recallErrorMessage());
    } finally {
      if (recallPending.current === request) recallPending.current = undefined;
    }
  }

  function reeditRecalledMessage() {
    if (!recallDraft || groupReadOnly || sendingRef.current || imageRetry || voiceBusy) return;
    const text = draftRef.current ? `${draftRef.current}\n${recallDraft.text}` : recallDraft.text;
    updateDraft(text);
    setRecallDraft(undefined);
    if (tray !== "none" || voiceMode) {
      focusAfterPanel.current = true;
      setTray("none");
      setVoiceMode(false);
    } else inputRef.current?.focus();
  }

  async function sendVoice(input: ChatVoiceInput, key: string) {
    const targetId = chatIdRef.current;
    if (!targetId || !client.sendVoice || groupReadOnly || sendingRef.current) {
      throw new ApiProblemError(409, "INVALID_STATE", "CONFLICT", "DO_NOT_RETRY", "local");
    }
    const session = sessionRef.current;
    sendingRef.current = true;
    dispatch({ phase: "sending", key, payload: { kind: "voice", durationMs: input.durationMs } });
    try {
      const response = await client.sendVoice(targetId, input, key);
      if (session === sessionRef.current) {
        dispatch({ phase: "sent", key });
        acceptSent(response, targetId);
      }
    } catch (err) {
      if (session === sessionRef.current) dispatch({ phase: "failed", key });
      if (session === sessionRef.current && isGroup && err instanceof ApiProblemError && err.status === 409) {
        onAvailabilityChanged();
      }
      throw err;
    } finally {
      if (session === sessionRef.current) sendingRef.current = false;
    }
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
    waitingForUnread.current = viewedIds.has(id) ? undefined : id;
    jump.current = { id, attempts: 0, kind: "search" };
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
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        const older = await client.getChat(targetId, cursor);
        if (session !== sessionRef.current) return;
        setMessages(previous => mergeChatMessages(previous, older.items, client.isMessageRecalled, client.isShareUnavailable));
        cursor = older.nextCursor && !seen.has(older.nextCursor) ? older.nextCursor : null;
        setNextCursor(cursor);
        if (cursor === null) cursorExhaustedRef.current = true;
        if (!quotedId) return;
        if (older.items.some(message => message.id === quotedId)) {
          jumpToMessage(quotedId);
          return;
        }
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

  async function saveQuoteEntry(target: QuoteInput) {
    if (!onSaveQuote || quotePending.current) return;
    const session = sessionRef.current;
    quotePending.current = true;
    setQuoteSaving(true);
    setQuoteResult("");
    try {
      await onSaveQuote(target);
      if (session !== sessionRef.current) return;
      setFocusedMessage(undefined);
      setQuoteResult("已保存到小家相册。");
    } catch {
      if (session === sessionRef.current) setQuoteResult("这句话没保存成功，请再试一次。");
    } finally {
      quotePending.current = false;
      if (session === sessionRef.current) setQuoteSaving(false);
    }
  }

  function startReply(target: QuoteInput, fromMenu = false) {
    if (groupReadOnly || voiceBusy || imageRetry || sendingRef.current) return;
    setFocusedMessage(undefined);
    setAttachNotice("");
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
    if (!chat || groupReadOnly || voiceBusy || sendingRef.current) return false;
    const next = insertChatEmoji(draftRef.current, emoji, draftSelection.current, MAX_MESSAGE_LENGTH);
    if (!next) {
      setAttachNotice(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请删减后再插入表情。`);
      return false;
    }
    draftSelection.current = next.selection;
    setEmojiCaret(next.selection);
    updateDraft(next.text);
    setAttachNotice("");
    return true;
  }

  const theme = resolveChatThemeStyles(themePref, ui, skin.isDark);
  const title = chat?.title ?? (chat?.members.map(member => member.displayName).join("、") || companionName);
  const speakingIds = chat?.recording ?? [];
  const suppressLocalPresence = localReplyState === "offline" || localReplyState === "timed-out"
    || Boolean(localStatus && pendingTurnId && timedOutId === pendingTurnId);
  const hasPresence = !suppressLocalPresence && (speakingIds.length > 0 || !!chat?.typing.length);
  const showVoiceComposer = !photos.length && voiceMode && voiceInput && !!chat && mentions.length === 0;
  const canAddPhoto = !voiceBusy && !sending && !pickingPhotos && !!chat && !imageRetry && photos.length < MAX_CHAT_IMAGES;
  const hasDraft = Boolean(draft.trim() || photos.length) && !showVoiceComposer;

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

  function selectionControl(item: ChatMessage) {
    if (!selectingReport || item.status !== "SENT" || favoriteDelivery?.send.key === item.id) return null;
    const checked = reportSelection?.includes(item.id) === true;
    const atLimit = (reportSelection?.length ?? 0) >= MAX_CHAT_REPORT_MESSAGES;
    return <Pressable accessibilityRole="checkbox" accessibilityLabel={checked ? "取消选中此消息" : "选中此消息"}
      accessibilityState={{ checked, disabled: atLimit && !checked }} disabled={atLimit && !checked}
      style={[StyleSheet.absoluteFill, styles.reportSelect, item.companionId === null && styles.reportSelectMine]}
      onPress={() => setReportSelection(current => {
        if (!current) return current;
        if (current.includes(item.id)) return current.filter(id => id !== item.id);
        return current.length < MAX_CHAT_REPORT_MESSAGES ? [...current, item.id] : current;
      })}>
      <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={22} color={checked ? ui.accentInk : ui.muted} />
    </Pressable>;
  }

  const headerOpacity = skin.isDark ? 0.94 : 0.92;

  return (
    <View ref={screenRef} collapsable={false} onLayout={keyboard.measure} style={styles.root}>
    <View style={[styles.root, keyboard.overlap > 0 && { paddingBottom: keyboard.overlap }]}>
      <AmbientBackdrop colors={theme.background} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.orbLayer]}>
        <ExpoImage source={{ uri: theme.orbs[0] }} cachePolicy="memory" contentFit="contain" style={styles.orbTopLeft} />
        <ExpoImage source={{ uri: theme.orbs[1] }} cachePolicy="memory" contentFit="contain" style={styles.orbMidRight} />
        <ExpoImage source={{ uri: theme.orbs[2] }} cachePolicy="memory" contentFit="contain" style={styles.orbBottomLeft} />
      </View>
      <View pointerEvents="none" style={[styles.headerFeather, { top: -keyboard.top, height: keyboard.top + CHAT_HEADER_HEIGHT + CHAT_HEADER_FADE }]}>
        {Platform.OS === "ios" && (
          <BlurView intensity={14} tint={glassTint} style={[styles.headerSoftBlur, { height: keyboard.top + CHAT_HEADER_HEIGHT * 0.45 }]} />
        )}
        <LinearGradient
          colors={[theme.background[0], withAlpha(theme.background[0], headerOpacity), withAlpha(theme.background[0], 0)]}
          locations={[0, (keyboard.top + CHAT_HEADER_HEIGHT * 0.55) / (keyboard.top + CHAT_HEADER_HEIGHT + CHAT_HEADER_FADE), 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>

      <View style={styles.header}>
        <Pressable
          onPress={selectingReport ? () => setReportSelection(undefined) : onBackToHome}
          style={({ pressed }) => [styles.backCircle, { zIndex: 2 }, pressed && { opacity: 0.78 }]}
          accessibilityRole="button"
          accessibilityLabel={selectingReport ? "取消举报多选" : backLabel}
        >
          <LiquidGlassSurface glass tint={glassTint} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={19} color={ui.ink} />
        </Pressable>

        <View pointerEvents="box-none" style={styles.titleCenterOverlay}>
          <Pressable
            disabled={!profileId}
            accessibilityRole={profileId ? "button" : undefined}
            accessibilityLabel={profileId ? `查看 ${title} 的主页` : undefined}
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
                <ChatAvatar name={title} avatar={directMember?.avatar} size={30} />
              </Animated.View>
            </View>
            <View style={styles.titleCopy}>
              <HeaderTitleSwap
                title={title}
                replying={hasPresence}
                statusText={speakingIds.length > 0 ? "对方正在说话..." : "对方正在输入..."}
                reducedMotion={reducedMotion}
                titleStyle={styles.titleText}
                typingColor={ui.accent}
              />
            </View>
          </Pressable>
        </View>

        {chat ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="聊天设置"
            style={({ pressed }) => [styles.backCircle, { zIndex: 2 }, pressed && { opacity: 0.78 }]}
            disabled={sending || voiceBusy || loading}
            onPress={() => { Keyboard.dismiss(); onOpenSettings(chat.id, directMember?.companionId); }}
          >
            <LiquidGlassSurface glass tint={glassTint} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="ellipsis-horizontal" size={19} color={ui.ink} />
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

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
          onScrollBeginDrag={() => { scrollMotion.current = "drag"; }}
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
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            const target = jump.current;
            if (!target) return;
            if (target.attempts >= 5) {
              jump.current = undefined;
              waitingForUnread.current = undefined;
              return;
            }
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
          ListHeaderComponent={<>
            {chat && textRows.map(row => {
              const expired = row.replyId && (isRecalled(row.replyId) || isUnavailableShare(row.replyId));
              return <View key={row.key} style={[styles.msgRow, styles.msgRowMine]} accessibilityLiveRegion="polite">
                <View style={[styles.bubbleWrapMine, { maxWidth: maxBubbleWidth }]}>
                  <View style={[styles.bubble, { backgroundColor: theme.mineBg, borderColor: theme.mineBorder }]}>
                    <Text selectable style={[styles.msgText, { color: theme.mineText }]}>{row.text}</Text>
                  </View>
                  {row.state === "failed" ? <>
                    <Text style={styles.errorText}>{expired ? "引用已失效，请复制正文重新发送。" : row.reason}</Text>
                    {!expired && <CommunityButton label="重试发送" disabled={groupReadOnly || !!pending || voiceBusy}
                      onPress={() => {
                        const failed = textQueue.removeFailed(chat.id, row.key);
                        if (failed) sendText(chat.id, failed);
                      }} />}
                    <CommunityButton label="移除失败消息" onPress={() => textQueue.removeFailed(chat.id, row.key)} />
                  </> : <Text style={styles.senderLabel}>{row.state === "queued" ? "等待发送" : "发送中"}</Text>}
                </View>
              </View>;
            })}
            {pending && pending.kind !== "favorite" ? (
            <View style={[styles.msgRow, styles.msgRowMine]} accessibilityLiveRegion="polite">
              <View style={[styles.bubbleWrapMine, { maxWidth: maxBubbleWidth }]}>
                <View style={[styles.bubble, { backgroundColor: theme.mineBg, borderColor: theme.mineBorder }]}>
                  {pending.kind === "message" && pending.previews.map(uri =>
                    <ExpoImage key={uri} source={{ uri }} style={styles.photoThumb} cachePolicy="none" transition={0} />)}
                  <Text style={[styles.msgText, { color: theme.mineText }]}>
                    {pending.kind === "voice" ? "语音 · " + Math.ceil(pending.durationMs / 1000) + " 秒" : pending.text}
                  </Text>
                </View>
                <Text style={styles.senderLabel}>发送中</Text>
              </View>
            </View>
          ) : null}
          </>}
          ListEmptyComponent={pending || textRows.length ? undefined :
            <GlassEmptyState
              icon="chatbubble-ellipses-outline"
              title={groupReadOnly ? "还没有群聊消息。" : `和小家里的 ${title} 说第一句话吧。`}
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
            if (item.status === "RECALLED") return (
              <View nativeID={messageAnchorId(item.id)} style={highlightedMessage === item.id ? styles.highlightedMessage : undefined}>
                {labels}
                <View style={styles.recallRow}>
                  <Text style={styles.recallText}>{item.companionId === null ? "你撤回了一条消息" : "对方撤回了一条消息"}</Text>
                  {recallDraft?.id === item.id && !groupReadOnly &&
                    <Pressable accessibilityRole="button" onPress={reeditRecalledMessage} disabled={sending || imageRetry || voiceBusy}
                      hitSlop={SPACING.concentricPadding}>
                      <Text style={styles.reeditText}>重新编辑</Text>
                    </Pressable>}
                </View>
              </View>
            );
            const canReport = Boolean(chat && client.reportChat && item.status === "SENT");
            const canRecall = Boolean(chat && client.recallMessage && canRecallMessage(item, Date.now()));
            const selected = reportSelection?.includes(item.id) === true;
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
                <Pressable disabled={(!canReport && !canRecall) || selectingReport} onLongPress={() => {
                  setFocusedMessage({ messageId: item.id, reportable: canReport });
                }}
                  accessibilityActions={canReport && !selectingReport ? [{ name: "report", label: "举报" }] : undefined}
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
            const groupedWithPrev = sameMessageGroup(item, prevMsg) && !time && unreadDivider !== item.id;
            const groupedWithNext = sameMessageGroup(nextMsg, item) && !chatTimeDivider(nextMsg?.sentAt, item.sentAt) && unreadDivider !== nextMsg?.id;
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
            const delivery = favoriteDelivery && (favoriteDelivery.send.key === item.id
              || (favoriteDelivery.status !== "failed" && favoriteDelivery.send.image.input.path === favoritePath(item)))
              ? favoriteDelivery : undefined;
            const unconfirmed = delivery && delivery.status !== "sent";
            const stickerPath = favoritePath(item);
            const localSticker = stickerPath && (favoriteDelivery?.send.image.input.path === stickerPath
              ? favoriteDelivery.send.image : confirmedStickerPreviews.current.get(stickerPath));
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
                  ...(onSaveQuote ? [{ name: "save-quote", label: "保存到小家相册" }] : []),
                ]
              : reportAction;
            const voiceA11yActions = content.text
              ? [
                  ...reportAction,
                  { name: "transcript", label: expandedVoiceIds[item.id] ? "收起文字" : "转文字" },
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用回复" }] : []),
                  ...(onSaveQuote && quotePayload ? [{ name: "save-quote", label: "保存到小家相册" }] : []),
                ]
              : reportAction;
            const isRecentMessage = Date.parse(item.sentAt) > mountTimeRef.current;
            const bubbleRadii = isMine
              ? { borderTopLeftRadius: 20, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, borderTopRightRadius: 6 }
              : { borderTopRightRadius: 20, borderBottomRightRadius: 20, borderBottomLeftRadius: 20, borderTopLeftRadius: 6 };

            return (
              <View nativeID={messageAnchorId(item.id)} style={highlightedMessage === item.id ? styles.highlightedMessage : undefined}>
              {labels}
              <View style={selected ? styles.highlightedMessage : undefined}>
              <ChatBubbleMotionRow
                isMine={isMine}
                floatIn={isRecentMessage}
                pulseKey={longPressPulse?.id === item.id ? longPressPulse.seq : 0}
                heartKey={heartPulse?.id === item.id ? heartPulse.seq : 0}
                onSwipeQuote={canQuoteToInput && !selectingReport && quotePayload ? () => startReply(quotePayload) : undefined}
              >
              <View pointerEvents={selectingReport ? "none" : "auto"} accessibilityElementsHidden={selectingReport}
                importantForAccessibility={selectingReport ? "no-hide-descendants" : "auto"}
                style={[
                  styles.msgRow,
                  groupedWithNext && styles.msgRowGrouped,
                  isMine && styles.msgRowMine,
                  selectingReport && (isMine ? styles.reportInsetMine : styles.reportInset),
                ]}>
                <ChatAvatar name={senderName} owner={isMine} avatar={isMine ? ownerAvatar : sender?.avatar} size={32}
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
                          ? { backgroundColor: theme.mineBg, borderColor: theme.mineBorder, ...bubbleRadii }
                          : { backgroundColor: theme.otherBg, borderColor: theme.otherBorder, ...bubbleRadii },
                    ]}
                  >
                    {!borderless && (
                      <>
                        {Platform.OS !== "android" && (
                          <BlurView
                            intensity={skin.isDark ? 42 : 30}
                            tint={glassTint}
                            pointerEvents="none"
                            style={StyleSheet.absoluteFill}
                          />
                        )}
                        <View
                          pointerEvents="none"
                          style={[
                            styles.bubbleGleam,
                            {
                              backgroundColor: isMine
                                ? GLASS_MATERIAL.bubbleGleam.mine
                                : skin.isDark
                                  ? GLASS_MATERIAL.bubbleGleam.dark
                                  : GLASS_MATERIAL.bubbleGleam.light,
                            },
                          ]}
                        />
                      </>
                    )}
                    {item.status === "BLOCKED" ? (
                      <Text style={styles.failedText}>这条回复没有通过安全检查</Text>
                    ) : item.status === "FAILED" ? (
                      <View style={connectionProblem ? styles.connectionFailureWrap : styles.failedWrap}>
                        <Text style={styles.failedText}>
                          {item.failure === "QUOTA"
                            ? quotaMessage(quotaId === item.id && quotaWallet?.messageId === item.id ? quotaWallet.wallet : undefined)
                            : connectionProblem ?? replyFailureMessages[item.failure ?? "ERROR"]}
                        </Text>
                        {item.failure === "ERROR" && item.retryable && !groupReadOnly && (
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
                        {item.images?.map(image => (
                          <ChatHistoryImage key={image.path} image={image} storage={client.imageStorage}
                            sticker={sticker} delivery={delivery?.status}
                            onRetry={delivery?.status === "failed" && !sending && !voiceBusy && !pickingPhotos && !imageRetry
                              ? () => void handleSend(delivery.send) : undefined}
                            onCancelRetry={delivery?.status === "failed" && !sending ? cancelFavoriteRetry : undefined}
                            onDeliveryShown={delivery?.status === "sent" ? finishFavoriteDelivery : undefined}
                            previewUri={localSticker ? localSticker.previewUri : undefined}
                            onOpen={unconfirmed ? undefined : uri => setLightboxPhoto({ messageId: item.id, uri })}
                            onLongPress={unconfirmed ? undefined : triggerBubbleMenu(() => {
                              setQuoteResult("");
                              setFocusedMessage({ messageId: item.id, image, quote: quotePayload, reportable: canReport });
                            })} />
                        ))}
                        {audioLength > 0 ? (
                          <View style={{ gap: 6 }}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={voiceLabel}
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
                                  case "save-quote":
                                    if (quotePayload) void saveQuoteEntry(quotePayload);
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
                            {voiceStatus === "expired" && <Text style={styles.voiceMeta}>语音已过期</Text>}
                            {voiceStatus === "error" && <Text accessibilityRole="alert" style={styles.voiceMeta}>播放失败，可重试</Text>}
                            {expandedVoiceIds[item.id] && !!content.text && (
                              <Text style={[styles.voiceTranscript, isMine && { color: theme.mineText }]}>
                                {content.text}
                              </Text>
                            )}
                          </View>
                        ) : (
                          forwarded || imageOnly || (content.reply && !content.text) ? null : <Pressable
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
                                case "save-quote":
                                  void saveQuoteEntry(quotePayload);
                                  break;
                              }
                            }}
                          >
                            <Text style={[styles.msgText, isMine && !isPureEmoji && { color: theme.mineText }, isPureEmoji && styles.emojiOnlyText]}>
                              {content.text || (content.toolOnly ? HIDDEN_CHAT_TOOL_CONTENT : "（消息暂不可显示）")}
                            </Text>
                          </Pressable>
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
                  {reminderLabel && <Text style={styles.reminderLabel}>{reminderLabel}</Text>}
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
            clearTimeout(jumpTimer.current);
            jump.current = undefined;
            waitingForUnread.current = undefined;
            setHighlightedMessage(undefined);
            messageList.current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
            setShowReturnToLatest(false);
            setNewMessageCount(0);
          }}
        />
        </View>
      )}

      <ChatDepthFocusMenu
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
        quoteSaving={quoteSaving}
        groupReadOnly={groupReadOnly}
        voiceBusy={voiceBusy}
        expandedVoiceIds={expandedVoiceIds}
        glassTint={glassTint}
        reducedMotion={reducedMotion}
        onClose={() => {
          if (quoteSaving) return;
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
        onSaveQuote={onSaveQuote ? (q) => void saveQuoteEntry(q) : undefined}
        onToggleVoiceText={(id) => {
          setExpandedVoiceIds(prev => ({ ...prev, [id]: !prev[id] }));
          setFocusedMessage(undefined);
        }}
        onSaveVoiceQuote={onSaveQuote && chat ? (m) => {
          const transcript = displayChatContent(m.body, m.share).text;
          if (!transcript) return;
          const speaker = m.companionId === null
            ? ownerName
            : chat.members.find(member => member.companionId === m.companionId)?.displayName ?? title;
          void saveQuoteEntry({
            chatId: chat.id,
            messageId: m.id,
            speaker,
            text: transcript,
            sentAt: m.sentAt,
          });
        } : undefined}
        onReport={(id) => beginReport(id)}
      />

      {!selectingReport && isGroup && !groupReadOnly && !imageRetry && (mentionOpen || mentions.length > 0) && (
        <View style={styles.mentionsBar}>
          {chat.members.map(member => (
            <CommunityButton
              key={member.companionId}
              label={`@${member.displayName}`}
              selected={mentions.includes(member.companionId)}
              disabled={sending || voiceBusy}
              onPress={() => updateMentions(current => current.includes(member.companionId)
                ? current.filter(id => id !== member.companionId) : [...current, member.companionId])}
            />
          ))}
        </View>
      )}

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

      {!selectingReport && (groupReadOnly ? (
        <View>
          <Text style={styles.quoteResult}>{featureLoadNotice ?? "群聊暂未开放发言，可以查看记录或删除会话。"}</Text>
          {retryFeatures && <CommunityButton label="重试读取功能状态" onPress={retryFeatures} />}
        </View>
      ) : (
        <View style={styles.composerWrap}>
          {!!attachNotice && <Text accessibilityLiveRegion="polite" style={styles.attachNotice}>{attachNotice}</Text>}
          {visibleReply && <ComposerReplyStrip reply={visibleReply} reducedMotion={reducedMotion} disabled={sending || imageRetry} onRemove={() => setReply(undefined)} />}
          {photos.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
              style={styles.photoStrip} contentContainerStyle={styles.photoDraft}>
              {photos.map((photo, index) => <View key={photo.input.path} style={styles.photoTile}>
                <ExpoImage source={{ uri: photo.previewUri }} style={styles.photoThumb} cachePolicy="none"
                  accessibilityLabel={`待发送图片 ${index + 1}`} contentFit="cover" />
                {!imageRetry && <Pressable accessibilityRole="button" accessibilityLabel={`删除图片 ${index + 1}`}
                  style={styles.photoRemove} hitSlop={9} disabled={sending || pickingPhotos} onPress={() => removePhotos([photo])}>
                  <Ionicons name="close" size={14} color={ui.ink} />
                </Pressable>}
              </View>)}
              {imageRetry && !sending && <CommunityButton label="取消这批图片" onPress={() => removePhotos(photos)} />}
            </ScrollView>
          )}
          <View style={styles.composerRow}>
            {voiceInput && !photos.length && !pickingPhotos && (
              <PressableScale
                haptic="impactLight"
                accessibilityRole="button"
                accessibilityLabel={voiceMode ? "切换打字" : "切换语音"}
                disabled={voiceBusy || sending}
                onPress={() => {
                  setAttachNotice("");
                  setTray("none");
                  if (voiceMode) {
                    focusAfterPanel.current = true;
                    setVoiceMode(false);
                  } else {
                    Keyboard.dismiss();
                    setMentionOpen(false);
                    setVoiceMode(true);
                  }
                }}
                style={styles.composerButtonWrap}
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
                disabled={voiceBusy || sending || pickingPhotos || !chat || imageRetry}
                style={styles.composerButtonWrap}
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
                <VoiceComposer disabled={sending} onRecord={stopPlayback} onChange={setVoiceBusy} onSend={sendVoice} />
              </View>
            ) : (
              <View style={styles.inputPill}>
                <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={INPUT_RADIUS} style={StyleSheet.absoluteFill} />
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.inputSheen, inputFocusedState && styles.inputSheenFocused]} />
                {chat?.direct === false && !imageRetry && (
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
                <TextInput
                  ref={inputRef}
                  value={draft}
                  onChangeText={value => {
                    if (Array.from(value).length > MAX_MESSAGE_LENGTH) {
                      setAttachNotice(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请删减后再输入。`);
                      return;
                    }
                    setEmojiCaret(undefined);
                    updateDraft(value);
                    setAttachNotice("");
                  }}
                  onFocus={() => {
                    inputFocused.current = true;
                    setInputFocusedState(true);
                    if (tray !== "none") setAttachNotice("");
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
                  style={[styles.input, webInputSizing]}
                  numberOfLines={Platform.OS === "web" ? 1 : undefined}
                  scrollEnabled
                  submitBehavior="newline"
                  multiline
                  editable={!!chat && !voiceBusy && !(photos.length > 0 && (sending || imageRetry))}
                  returnKeyType="default"
                />
              </View>
            )}

            <PressableScale
              haptic="impactLight"
              accessibilityRole="button"
              accessibilityLabel={tray === "emoji" ? "切换到键盘" : "表情"}
              disabled={voiceBusy || sending || !chat}
              onPress={() => {
                setVoiceMode(false);
                setAttachNotice("");
                if (tray === "emoji") {
                  setTray("none");
                  inputRef.current?.focus();
                } else {
                  Keyboard.dismiss();
                  setMentionOpen(false);
                  setTray("emoji");
                }
              }}
              style={styles.composerButtonWrap}
              contentStyle={[styles.composerButtonInner, tray === "emoji" && styles.composerButtonActive]}
            >
              <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name={tray === "emoji" ? "keypad-outline" : "happy-outline"} size={20} color={ui.accentInk} />
            </PressableScale>

            {hasDraft ? (
              <Animated.View style={{ opacity: sendBtnScale, transform: [{ scale: sendBtnScale }] }}>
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
                  disabled={!!pending || (textBusy && photos.length > 0) || voiceBusy || pickingPhotos || !chat}
                  accessibilityRole="button"
                  accessibilityLabel="发送消息"
                  style={styles.sendBtnWrap}
                  contentStyle={styles.sendBtn}
                >
                  {sending ? (
                    <DewdropLoader size="sm" />
                  ) : (
                    <Animated.View style={{
                      transform: [
                        { translateX: sendPlaneAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 4] }) },
                        { translateY: sendPlaneAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) },
                        { scale: sendPlaneAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.88] }) },
                      ],
                    }}>
                      <Ionicons name="paper-plane-outline" size={16} style={opticalIcon("paper-plane-outline", 16)} color={ui.onAccent} />
                    </Animated.View>
                  )}
                </PressableScale>
              </Animated.View>
            ) : null}
          </View>

          {tray === "emoji" && !imageRetry && <ChatEmojiPanel key={ownerId} ownerId={ownerId} onInsert={insertEmoji}
            onSendFavorite={sendFavorite} onFavoriteToast={setToast}
            sendingDisabled={!client.imageStorage || pickingPhotos || voiceBusy || sending || favoriteDelivery?.status === "failed"} />}
          {attachmentsOpen && !keyboard.visible && (
            <AttachmentBloomMenu
              items={[
                ...photoActions.map(action => ({
                  key: action.source,
                  label: action.label,
                  icon: action.icon,
                  disabled: !canAddPhoto,
                  onPress: () => void pickPhotos(action.source),
                })),
                {
                  key: "file",
                  label: "文件",
                  hint: "暂未开放",
                  icon: "document-outline",
                  disabled: true,
                },
              ]}
              footnote={photos.length >= MAX_CHAT_IMAGES ? `每条消息最多添加 ${MAX_CHAT_IMAGES} 张图片。` : undefined}
            />
          )}
          {((attachmentsOpen && !keyboard.visible) || photos.length > 0 || pickingPhotos) && <Text style={styles.attachmentHint}
            accessibilityLiveRegion={pickingPhotos || sending ? "polite" : "none"}>
            {pickingPhotos ? "正在处理图片…" : sending ? "正在上传或发送图片…"
              : "图片由平台模型服务商处理。"}
          </Text>}

        </View>
      ))}
      <TopGlassToast message={toast || undefined} onHide={clearToast} />
      <MediaLightbox
        visible={Boolean(lightboxUri)}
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

function withAlpha(color: string, alpha: number): string {
  const hex = /^#([a-f0-9]{6})$/i.exec(color)?.[1];
  if (!hex) return alpha === 0 ? "transparent" : color;
  const value = Number.parseInt(hex, 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})`;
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

function isPureEmojiMessage(text?: string | null): boolean {
  const trimmed = text?.trim() ?? "";
  if (!trimmed || /\d/.test(trimmed)) return false;
  return /^(\p{Extended_Pictographic}|\uFE0F|\u200D|\p{Emoji_Modifier}){1,3}$/u.test(trimmed);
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

function ChatAvatar({ name, owner, avatar, size, onPress }: {
  name: string;
  owner?: boolean;
  avatar?: string | null;
  size: number;
  onPress?: () => void;
}) {
  const face = <StableAvatar entityId={name} name={name} role={owner ? "owner" : "companion"} uri={avatar} size={size} />;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={`查看 ${name} 的主页`}
    hitSlop={6} onPress={onPress}>{face}</Pressable> : face;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  voiceBubble: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 9, paddingVertical: 1 },
  voiceDuration: { fontSize: 13.5, fontWeight: "600", color: ui.ink, fontVariant: ["tabular-nums"], minWidth: 22, textAlign: "right" },
  voiceTranscript: { fontSize: 13.5, lineHeight: 20, color: ui.ink, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
  reminderLabel: { color: ui.muted, fontSize: 12, marginTop: 4 },
  voiceMeta: { fontSize: 12, color: ui.accentInk },
  mentionsBar: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 14, gap: 6, paddingBottom: 6 },
  root: { flex: 1, position: "relative" },
  orbLayer: { overflow: "hidden" },
  orbTopLeft: { position: "absolute", top: -110, left: -90, width: 380, height: 380 },
  orbMidRight: { position: "absolute", top: "24%", right: -120, width: 420, height: 420 },
  orbBottomLeft: { position: "absolute", bottom: -100, left: -80, width: 360, height: 360 },
  timeline: { flex: 1, position: "relative" },
  headerFeather: { position: "absolute", left: 0, right: 0, zIndex: 10 },
  headerSoftBlur: { position: "absolute", top: 0, left: 0, right: 0 },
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
  highlightedMessage: { backgroundColor: ui.accentWash, borderRadius: RADIUS.bubble },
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
    minHeight: 40, paddingHorizontal: 4, paddingVertical: 2, backgroundColor: "transparent" },
  headerAvatarWrap: { position: "relative", alignItems: "center", justifyContent: "center" },
  avatarRippleRing: {
    position: "absolute",
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  titleCopy: { flexShrink: 1, minWidth: 0 },
  titleText: { fontSize: 16, fontWeight: "700", color: ui.ink },
  errorBanner: {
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
  listContent: { paddingHorizontal: CHROME.screenInset, paddingTop: 26, paddingBottom: 88, gap: 0 },
  recallRow: { paddingVertical: SPACING.concentricPadding, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACING.concentricPadding },
  recallText: { color: ui.muted, fontSize: 12 },
  reeditText: { color: ui.accentInk, fontSize: 12 },
  actionEvent: { textAlign: "center", color: ui.muted, fontSize: 11, letterSpacing: 0.6 },
  msgRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 12 },
  msgRowGrouped: { marginBottom: 5 },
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
  msgRowMine: { flexDirection: "row-reverse" },
  reportInset: { paddingLeft: 30 },
  reportInsetMine: { paddingRight: 30 },
  reportSelect: { alignItems: "flex-start", justifyContent: "center", zIndex: 1 },
  reportSelectMine: { alignItems: "flex-end" },
  reportButtons: { flexDirection: "row", gap: 8, justifyContent: "space-between" },
  bubbleWrap: { flexShrink: 1, minWidth: 0 },
  bubbleWrapMine: { alignItems: "flex-end" },
  senderLabel: { fontSize: 11, color: ui.muted, marginBottom: 3, marginLeft: 4 },
  activityLabel: { color: ui.muted, fontSize: 11, marginBottom: 3 },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 2,
  },
  emojiOnlyBubble: {
    backgroundColor: "transparent",
    borderWidth: 0,
    paddingHorizontal: 4,
    paddingVertical: 2,
    shadowOpacity: 0,
    elevation: 0,
  },
  emojiOnlyText: {
    fontSize: 32,
    lineHeight: 38,
  },
  bubbleGleam: {
    position: "absolute",
    top: 0,
    left: 8,
    right: 8,
    height: 1,
  },
  msgText: { fontSize: 14.5, lineHeight: 23, color: ui.ink },
  failedWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  connectionFailureWrap: { alignItems: "flex-start", gap: 8 },
  failedText: { fontSize: 13, color: ui.danger },
  retryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ui.accentWash,
  },
  retryText: { fontSize: 12, fontWeight: "600", color: ui.accentInk },
  composerWrap: {
    marginHorizontal: CHROME.screenInset,
    paddingHorizontal: 4,
    paddingTop: 8,
    paddingBottom: Platform.OS === "ios" ? 20 : 12,
    gap: 10,
    backgroundColor: "transparent",
    zIndex: 12,
  },
  photoStrip: { flexGrow: 0 },
  photoDraft: { alignItems: "center", gap: 12, paddingTop: 4, paddingRight: 4 },
  photoTile: { position: "relative" },
  photoThumb: { width: 42, height: 42, borderRadius: RADIUS.bubbleTail },
  photoRemove: { position: "absolute", top: -4, right: -4, width: 24, height: 24,
    alignItems: "center", justifyContent: "center", borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, backgroundColor: ui.background[0] },
  attachmentHint: { color: ui.muted, fontSize: 10, lineHeight: 14, textAlign: "center" },
  attachNotice: { fontSize: 12, color: ui.accentInk, textAlign: "center" },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  composerButtonWrap: {
    width: 44, height: 44, borderRadius: RADIUS.pill,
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
    paddingHorizontal: 14, gap: 6,
    borderRadius: INPUT_RADIUS,
    backgroundColor: "transparent",
    position: "relative",
  },
  inputSheen: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderRadius: INPUT_RADIUS, borderColor: ui.highlight, opacity: 0.48,
  },
  inputSheenFocused: { backgroundColor: ui.accentWash, opacity: 0.78 },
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
  input: {
    flex: 1,
    minHeight: INPUT_MIN_HEIGHT,
    maxHeight: INPUT_MAX_HEIGHT,
    fontSize: 14.5,
    lineHeight: 21,
    color: ui.ink,
    paddingVertical: 9,
    textAlignVertical: "top",
    includeFontPadding: false,
    backgroundColor: "transparent",
    zIndex: 2,
  },
  sendBtnWrap: {
    width: 44,
    height: 44,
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
  quote,
  voiceMenuMsg,
  reportMenuId,
  quoteResult,
  quoteSaving,
  groupReadOnly,
  voiceBusy,
  expandedVoiceIds,
  glassTint,
  reducedMotion,
  onClose,
  onDismiss,
  onCopy,
  onQuoteToInput,
  onSaveQuote,
  onToggleVoiceText,
  onSaveVoiceQuote,
  onReport,
  onRecall,
}: {
  visible: boolean;
  image?: ChatImage;
  onFavoriteImage?: (image: ChatImage) => void;
  quote?: QuoteInput;
  voiceMenuMsg?: ChatMessage;
  reportMenuId?: string;
  quoteResult: string;
  quoteSaving: boolean;
  groupReadOnly: boolean;
  voiceBusy: boolean;
  expandedVoiceIds: Record<string, boolean>;
  glassTint: "light" | "dark";
  reducedMotion: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onCopy: (text: string) => void;
  onQuoteToInput: () => void;
  onSaveQuote?: (q: QuoteInput) => void;
  onToggleVoiceText: (id: string) => void;
  onSaveVoiceQuote?: (m: ChatMessage) => void;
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
          {previewText ? (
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
              <Text style={[focusStyles.previewText, { color: ui.ink }]} numberOfLines={6} selectable>
                {previewText}
              </Text>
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
              {image && onFavoriteImage && <FocusMenuAction icon="happy-outline" label="添加到表情"
                color={ui.accentInk} onPress={() => onFavoriteImage(image)} />}
              {quote && (
                <>
                  <FocusMenuAction icon="copy-outline" label="复制文字" color={ui.ink} onPress={() => onCopy(quote.text)} />
                  {!groupReadOnly && !voiceBusy && (
                    <FocusMenuAction icon="return-up-back-outline" label="引用回复" color={ui.ink} onPress={onQuoteToInput} />
                  )}
                  {onSaveQuote && (
                    <FocusMenuAction icon="bookmark-outline" label="保存到小家相册" color={ui.accentInk} disabled={quoteSaving} onPress={() => onSaveQuote(quote)} />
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
                  {onSaveVoiceQuote && voiceText && voiceMenuMsg.status === "SENT" && (
                    <FocusMenuAction icon="bookmark-outline" label="保存到小家相册" color={ui.accentInk} disabled={quoteSaving} onPress={() => onSaveVoiceQuote(voiceMenuMsg)} />
                  )}
                </>
              )}
              {onRecall && <FocusMenuAction icon="arrow-undo-outline" label="撤回" color={ui.ink} disabled={quoteSaving} onPress={onRecall} />}
              {reportMenuId && (
                <FocusMenuAction icon="flag-outline" label="举报" color={ui.danger} disabled={quoteSaving} onPress={() => onReport(reportMenuId)} />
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
        style={[
          headerSwapStyles.layer,
          headerSwapStyles.typingLayer,
          { opacity: typingOpacity, transform: [{ translateY: typingY }] },
        ]}
      >
        <DewdropLoader size="sm" />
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
