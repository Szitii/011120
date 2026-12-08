import { CommunityShareCard, type ResolveSharedImage } from "./CommunityShareCard";
import { formatCommunityShare, parseCommunityShare, type CommunityShare } from "../community/share-message";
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
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { setStringAsync } from "expo-clipboard";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { DewdropLoader } from "../components/DewdropLoader";
import { BottomSheet } from "../components/BottomSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { MOTION_SPRING, motionTokens, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticImpactMedium } from "../utils/haptics";
import { opticalCapsulePadding } from "../components/OpticalCapsule";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, ChatActivity, ChatMessage, ChatSendResult, ChatVoiceInput, Wallet } from "../../../contracts/chat";
import { chatReminderLabel } from "./reminders";
import { connectionFailureMessage } from "./connection-failure";
import { formatChatAction } from "./actions";
import { chatTimeDivider } from "./message-time";
import { compareChatMessages, firstUnreadMessageId, incomingChatMessages, visibleUnreadMessageId } from "./unread";
import { ChatHistorySearch } from "./ChatHistorySearch";
import { makeIdempotencyKey, type ChatClient } from "./client";
import { chatDraftKey, type ChatDraftStore } from "./draftStore";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { MediaLightbox } from "../components/MediaLightbox";
import { StableAvatar } from "../components/StableAvatar";
import { PressableScale } from "../components/PressableScale";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import type { QuoteInput } from "../album/store";
import { CommunityButton } from "../community/components";
import { VoiceComposer } from "./VoiceComposer";
import { VoiceWaveLine } from "./VoiceWaveLine";
import { ChatBubbleMotionRow } from "./ChatBubbleMotionRow";
import { AttachmentBloomMenu } from "./AttachmentBloomMenu";
import type { FavoriteEmoji } from "./favorite-emoji-index";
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

const MAX_MESSAGE_LENGTH = 2000;
const RETURN_TO_LATEST_SCROLL_DISTANCE = 360;
const KEYBOARD_ANCHOR_THRESHOLD = 120;
const LATEST_SCROLL_DISTANCE = 24;
const REPLY_POLL_MS = 1_500;
const IDLE_CHAT_POLL_MS = 10_000;
const CHAT_VIEWABILITY = { viewAreaCoveragePercentThreshold: 10 };
const KEEP_VISIBLE_MESSAGE = { minIndexForVisible: 0, autoscrollToTopThreshold: LATEST_SCROLL_DISTANCE };
const messageAnchorId = (id: string) => `chat-message-anchor-${id}`;
type ViewableMessages = NonNullable<React.ComponentProps<typeof FlatList<ChatMessage>>["onViewableItemsChanged"]>;

export function formatQuotedReplyPrefix(sourceText: string): string {
  const normalized = sourceText.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  const quotedLines = normalized.split("\n").map(line => `> ${line}`).join("\n");
  return `${quotedLines}\n`;
}

export function insertQuotedTextIntoDraft(
  currentDraft: string,
  sourceText: string,
  maxLength = MAX_MESSAGE_LENGTH,
): { nextDraft: string; truncated: boolean } {
  const prefix = formatQuotedReplyPrefix(sourceText);
  if (!prefix) return { nextDraft: currentDraft, truncated: false };
  const suffix = currentDraft.replace(/^\n+/, "");
  const availableForPrefix = maxLength - suffix.length;
  if (availableForPrefix <= 4) {
    return { nextDraft: currentDraft, truncated: true };
  }
  if (prefix.length <= availableForPrefix) {
    return { nextDraft: `${prefix}${suffix}`, truncated: false };
  }
  const clippedBody = prefix.slice(0, availableForPrefix - 2).replace(/[\uD800-\uDBFF]$/, "").replace(/\n$/, "");
  return { nextDraft: `${clippedBody}…\n${suffix}`, truncated: true };
}

function mergeLatestMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(existing.map(message => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(compareChatMessages);
}

type FavoriteSend = { image: ChatImageDraft; key: string };
const CHAT_HEADER_HEIGHT = 54;
const CHAT_HEADER_BUTTON = 38;
const CHAT_HEADER_FADE = 32;

export function ChatScreen({
  client,
  initialChatId,
  companionId,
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
  groupSendEnabled,
  featureLoadNotice,
  retryFeatures,
  onAvailabilityChanged,
  draftStore,
}: {
  client: ChatClient;
  draftStore: ChatDraftStore;
  initialChatId?: string;
  companionId?: string;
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
  onOpenSettings: (chatId: string, companionId?: string, focusConnection?: boolean) => void;
  onOpenProfile: (companionId: string | null, chatId?: string) => void;
  onOpenCommunityShare?: (share: CommunityShare) => void;
  resolveSharedImage?: ResolveSharedImage;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const styles = useThemedStyles(createStyles);
  const [lightboxUri, setLightboxUri] = useState<string | undefined>(undefined);
  const [longPressPulse, setLongPressPulse] = useState<{ id: string; seq: number }>();
  const [heartPulse, setHeartPulse] = useState<{ id: string; seq: number }>();
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const mountTimeRef = useRef(Date.now());
  const sendPlaneAnim = useRef(new Animated.Value(0)).current;
  const sendBtnScale = useRef(new Animated.Value(0)).current;
  const plusRotateAnim = useRef(new Animated.Value(0)).current;
  const { playback, toggle, stop: stopPlayback } = useVoicePlayback();
  const [floatingDate, setFloatingDate] = useState("");
  const floatingDateOpacity = useRef(new Animated.Value(0)).current;
  const floatingDateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const topVisibleSentAtRef = useRef<string | undefined>(undefined);
  const avatarTilt = useRef(new Animated.Value(0)).current;
  const avatarRipple = useRef(new Animated.Value(0)).current;
  const dotAnim = useRef(new Animated.Value(0)).current;
  const appActive = useAppIsActive();
  const wasActive = useRef(appActive);
  const [chat, setChat] = useState<Chat | null>(null);
  const isGroup = chat?.direct === false;
  const groupReadOnly = isGroup && !groupSendEnabled;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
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
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const afterMoreDismiss = useRef<"search" | "settings" | undefined>(undefined);
  const [highlightedMessage, setHighlightedMessage] = useState<string>();
  const jump = useRef<{ id: string; attempts: number; kind: "search" | "unread" } | undefined>(undefined);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const visibleMessages = useMemo(() => messages.filter((item, index) => {
    if (!item.action || item.companionId !== null) return true;
    const newer = messages[index - 1];
    return !(newer?.action && newer.companionId === null);
  }), [messages]);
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
    if (loading || historySearchOpen || !jump.current || jumpIndex < 0) return;
    const target = jump.current;
    const frame = requestAnimationFrame(() => {
      if (jump.current === target) scrollToMessage();
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, historySearchOpen, jumpId, jumpIndex, scrollToMessage]);

  useEffect(() => () => {
    clearTimeout(jumpTimer.current);
    clearTimeout(floatingDateTimer.current);
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const sub = Keyboard.addListener(showEvent, () => {
      if (latestOffset.current <= KEYBOARD_ANCHOR_THRESHOLD) {
        requestAnimationFrame(() => {
          messageList.current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
        });
      }
    });
    return () => sub.remove();
  }, [reducedMotion]);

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
        Animated.spring(avatarTilt, { toValue: 0, speed: 24, bounciness: 10, useNativeDriver: native }),
      ]),
      Animated.timing(avatarRipple, { toValue: 1, duration: 460, useNativeDriver: native }),
    ]).start();
  }, [avatarRipple, avatarTilt, reducedMotion]);

  const isReplying = Boolean(chat?.replying);
  useEffect(() => {
    if (!isReplying || reducedMotion) {
      dotAnim.setValue(0);
      return;
    }
    const native = Platform.OS !== "web";
    const loop = Animated.loop(
      Animated.timing(dotAnim, { toValue: 1, duration: 960, useNativeDriver: native }),
    );
    loop.start();
    return () => {
      loop.stop();
      dotAnim.setValue(0);
    };
  }, [dotAnim, isReplying, reducedMotion]);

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

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceInput, setVoiceInput] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [tray, setTray] = useState<"none" | "emoji" | "attachments">("none");
  const [keyboardVisible, setKeyboardVisible] = useState(false);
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
      speed: 24,
      bounciness: 8,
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
  const [expandedActivities, setExpandedActivities] = useState<Record<string, boolean>>({});
  const [voiceMenuMsg, setVoiceMenuMsg] = useState<ChatMessage>();
  const [reportMenuId, setReportMenuId] = useState<string>();
  const [reportSelection, setReportSelection] = useState<string[]>();
  const [reportFormOpen, setReportFormOpen] = useState(false);
  const [reportNotice, setReportNotice] = useState("");
  const selectingReport = reportSelection !== undefined;
  const [quote, setQuote] = useState<QuoteInput>();
  const [quoteSaving, setQuoteSaving] = useState(false);
  const [quoteResult, setQuoteResult] = useState("");
  const [inputFocusedState, setInputFocusedState] = useState(false);
  const quotePending = useRef(false);
  const quoteFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const inputFocused = useRef(false);
  const draftSelection = useRef<ComposerSelection | undefined>(undefined);
  const [emojiCaret, setEmojiCaret] = useState<ComposerSelection>();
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
    if (Platform.OS === "web") return;
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboardVisible(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  useEffect(() => {
    if (tray !== "attachments" || !keyboardVisible) return;
    // Some Android window modes omit keyboardDidHide after the input has blurred.
    const fallback = setTimeout(() => setKeyboardVisible(false), 450);
    return () => clearTimeout(fallback);
  }, [tray, keyboardVisible]);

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
  const pollInFlightRef = useRef(false);
  const reqVersionRef = useRef(0);
  const cursorExhaustedRef = useRef(false);
  const [photos, setPhotos] = useState<ChatImageDraft[]>([]);
  const photoDraft = useRef<ChatImageDraft[]>([]);
  const [pickingPhotos, setPickingPhotos] = useState(false);
  const pickingPhotosRef = useRef(false);
  const [imageRetry, setImageRetry] = useState(false);
  const [favoriteRetry, setFavoriteRetry] = useState<FavoriteSend>();
  const favoriteRetryRef = useRef<FavoriteSend | undefined>(undefined);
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
    if (!client.markRead || !appActive || loading || historySearchOpen || waitingForUnread.current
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
  }, [client, appActive, loading, historySearchOpen, chat, messageToRead, onRead]);

  const loadLatest = useCallback(async (targetChatId: string, silent = false) => {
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
      while (cursor && !cursors.has(cursor) && (silent
        ? previousHead && items.length > 0 && compareChatMessages(items[items.length - 1], previousHead) < 0
        : page.chat.unreadCount && !firstUnread)) {
        cursors.add(cursor);
        const older = await client.getChat(targetChatId, cursor);
        if (!current()) return;
        items = mergeLatestMessages(items, older.items);
        cursor = older.nextCursor;
        if (!silent) firstUnread = firstUnreadMessageId(items, page.chat);
      }
      if (cursor && cursors.has(cursor)) cursor = null;

      if (!silent) {
        if (firstUnread) {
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
      setChat(page.chat);
      setMessages(previous => silent ? mergeLatestMessages(previous, items) : items);
      if (!silent) setError(null);
    } catch (e) {
      if (!silent && current()) setError(safeClientMessage(e).title);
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
      setOlderError("");
      setShowReturnToLatest(false);
      setUnreadDivider(undefined);
      setNewMessageCount(0);
      setViewedIds(new Set());
      setChat(null);
      setMessages([]);
      setReportSelection(undefined);
      setReportFormOpen(false);
      setReportMenuId(undefined);
      setReportNotice("");
      setPhotos([]);
      setImageRetry(false);
      setFavoriteRetry(undefined);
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
        await loadLatest(targetId, false);
        if (active && autoFocus) {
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
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const activeId = chatIdRef.current;

    const tick = async () => {
      if (cancelled) return;
      await loadLatest(activeId, true);
      if (!cancelled) {
        timer = setTimeout(() => void tick(), delay);
      }
    };
    timer = setTimeout(() => void tick(), delay);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [appActive, loading, chat?.id, chat?.replying, loadLatest]);

  useEffect(() => {
    if (appActive && !wasActive.current && !loading && chatIdRef.current) {
      void loadLatest(chatIdRef.current, true);
    }
    wasActive.current = appActive;
  }, [appActive, loading, loadLatest]);

  function writeError(err: unknown) {
    if (isGroup && err instanceof ApiProblemError && err.status === 409 && err.code === "INVALID_STATE") {
      onAvailabilityChanged();
      return "群聊暂时无法发送消息，请稍后再试。";
    }
    return safeClientMessage(err).title;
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
      key: makeIdempotencyKey("chat-msg"),
      image: {
        input: { path, width: item.width, height: item.height },
        previewUri: source.uri, revokePreview: source.release, contentType,
      },
    });
    return true;
  }

  function cancelFavoriteRetry() {
    const retry = favoriteRetryRef.current;
    if (!retry || sendingRef.current) return;
    favoriteRetryRef.current = undefined;
    setFavoriteRetry(undefined);
    setAttachNotice("");
    void discardChatImages(client.imageStorage, [retry.image]);
  }

  async function handleSend(favorite?: FavoriteSend) {
    const text = favorite ? "" : draft.trim();
    const targetId = chatIdRef.current;
    const draftImages = photoDraft.current;
    const selected = favorite ? [favorite.image] : draftImages;
    const storage = client.imageStorage;
    if (groupReadOnly || voiceBusy || (!text && !selected.length) || (selected.length && !storage)
        || Array.from(text).length > MAX_MESSAGE_LENGTH || !targetId || sendingRef.current || pickingPhotosRef.current) return;
    const session = sessionRef.current;
    const current = () => session === sessionRef.current;
    sendingRef.current = true;
    setSending(true);
    setAttachNotice("");
    if (favorite) {
      favoriteRetryRef.current = undefined;
      setFavoriteRetry(undefined);
    } else {
      draftSelection.current = undefined;
      setEmojiCaret(undefined);
      if (!selected.length) updateDraft("");
      setTray("none");
    }
    const recipients = !favorite && chat?.direct === false ? mentions : [];
    const signature = JSON.stringify([text, recipients, selected.map(photo => photo.input.path)]);
    const key = favorite?.key ?? (pendingSendRef.current?.text === signature
      ? pendingSendRef.current.key : makeIdempotencyKey("chat-msg"));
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
      selected.forEach(photo => photo.revokePreview?.());
      if (!current()) return;
      if (!favorite) {
        pendingSendRef.current = null;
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
        setFavoriteRetry(favorite);
        const atLimit = error instanceof ApiProblemError && error.code === "IMAGE_LIMIT";
        setAttachNotice(atLimit ? "今天发送图片已达上限（30 张，按 UTC 日期计算）。"
          : sendingMessage ? writeError(error) : "收藏表情上传失败，请检查网络后重试。");
      } else if (!selected.length) {
        if (!draftRef.current) updateDraft(text);
        setError(writeError(error));
      } else if (!sendingMessage) {
        setAttachNotice("图片上传失败，请检查网络或存储权限后重试。");
      } else if (error instanceof ApiProblemError && error.code === "IMAGE_LIMIT") {
        setAttachNotice("今天发送图片已达上限（30 张，按 UTC 日期计算）。");
      } else {
        setAttachNotice(`${writeError(error)} 可重新发送原消息，或取消这批图片。`);
      }
    } finally {
      sendingRef.current = false;
      if (current()) setSending(false);
      else {
        if (!confirmed) void discardChatImages(storage, selected);
        if (favorite) void discardChatImages(storage, draftImages);
      }
    }
  }

  function acceptSent(result: ChatSendResult, targetId: string) {
    reqVersionRef.current++;
    setMessages(previous => [result.message, ...previous.filter(message => message.id !== result.message.id)]);
    setChat(previous => previous ? { ...previous, typing: result.typing, replying: result.replying } : previous);
    setError(null);
    if (result.replying) void loadLatest(targetId, true);
  }

  async function sendVoice(input: ChatVoiceInput, key: string) {
    const targetId = chatIdRef.current;
    if (!targetId || !client.sendVoice || groupReadOnly || sendingRef.current) {
      throw new ApiProblemError(409, "INVALID_STATE", "CONFLICT", "DO_NOT_RETRY", "local");
    }
    const session = sessionRef.current;
    sendingRef.current = true;
    try {
      const response = await client.sendVoice(targetId, input, key);
      if (session === sessionRef.current) acceptSent(response, targetId);
    } catch (err) {
      if (session === sessionRef.current && isGroup && err instanceof ApiProblemError && err.status === 409) {
        onAvailabilityChanged();
      }
      throw err;
    } finally {
      sendingRef.current = false;
    }
  }

  async function handleRetry(messageId: string) {
    const targetId = chatIdRef.current;
    if (groupReadOnly || !targetId || retryingRef.current.has(messageId)) return;
    const session = sessionRef.current;
    retryingRef.current.add(messageId);
    try {
      const res = await client.retryMessage(targetId, messageId);
      if (session !== sessionRef.current) return;
      reqVersionRef.current += 1;
      setChat((prev) => (prev ? { ...prev, typing: res.typing, replying: res.replying } : prev));
      void loadLatest(targetId, true);
    } catch (e) {
      if (session === sessionRef.current) setError(writeError(e));
    } finally {
      retryingRef.current.delete(messageId);
    }
  }

  async function handleLoadOlder() {
    const targetId = chatIdRef.current;
    if (!targetId || !nextCursor || loadingOlderRef.current) return;
    const session = sessionRef.current;
    loadingOlderRef.current = true;
    setOlderError("");
    setLoadingOlder(true);
    try {
      const older = await client.getChat(targetId, nextCursor);
      if (session !== sessionRef.current) return;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...older.items.filter((m) => !seen.has(m.id))];
      });
      const cursor = older.nextCursor === nextCursor ? null : older.nextCursor;
      setNextCursor(cursor);
      if (cursor === null) cursorExhaustedRef.current = true;
    } catch (error) {
      if (session === sessionRef.current) setOlderError(safeClientMessage(error).title);
    } finally {
      if (session === sessionRef.current) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }

  function openHistoryMessage(id: string, history: ChatMessage[]) {
    clearTimeout(jumpTimer.current);
    waitingForUnread.current = undefined;
    jump.current = { id, attempts: 0, kind: "search" };
    setMessages(previous => {
      const combined = new Map(history.map(message => [message.id, message]));
      for (const message of previous) combined.set(message.id, message);
      return [...combined.values()].sort(compareChatMessages);
    });
    setHighlightedMessage(id);
    setHistorySearchOpen(false);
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
      setQuote(undefined);
      setVoiceMenuMsg(undefined);
      setReportMenuId(undefined);
      setQuoteResult("已保存到小家相册。");
    } catch {
      if (session === sessionRef.current) setQuoteResult("这句话没保存成功，请再试一次。");
    } finally {
      quotePending.current = false;
      if (session === sessionRef.current) setQuoteSaving(false);
    }
  }

  function quoteMessageToInput(sourceText: string) {
    if (groupReadOnly || voiceBusy || imageRetry || (photoDraft.current.length && sendingRef.current)) return;
    const { nextDraft, truncated } = insertQuotedTextIntoDraft(draftRef.current, sourceText, MAX_MESSAGE_LENGTH);
    if (nextDraft === draftRef.current && truncated) {
      setQuote(undefined);
      setVoiceMenuMsg(undefined);
      setReportMenuId(undefined);
      setQuoteResult("输入框字数已满，请先删减后再引用。");
      return;
    }
    setQuote(undefined);
    setVoiceMenuMsg(undefined);
    setReportMenuId(undefined);
    setAttachNotice("");
    setTray("none");
    setVoiceMode(false);
    draftSelection.current = undefined;
    setEmojiCaret(undefined);
    updateDraft(nextDraft);
    setQuoteResult(truncated ? "引用内容较长，已截断插入输入框。" : "");
    if (quoteFocusTimerRef.current) clearTimeout(quoteFocusTimerRef.current);
    quoteFocusTimerRef.current = setTimeout(() => {
      quoteFocusTimerRef.current = null;
      inputRef.current?.focus();
    }, 80);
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
  const nameFor = (id: string) => chat?.members.find(member => member.companionId === id)?.displayName ?? companionName;
  const speakingIds = chat?.recording ?? [];
  const speakingNames = speakingIds.map(nameFor).join("、");
  const typingNames = (chat?.typing ?? []).filter(id => !speakingIds.includes(id)).map(nameFor).join("、");
  const replyStatus = [speakingNames && `${speakingNames} 正在说话…`, typingNames && `${typingNames} 正在输入…`]
    .filter(Boolean).join("  ");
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
  const liveActivities = chat?.replying && chat.activities?.length ? chat.activities : [];
  const waitingLabel = speakingNames ? `${speakingNames} 正在说话…` : typingNames ? `${typingNames} 正在输入…` : `等待 ${title} 回复…`;

  function activityCollapsedLabel(items: readonly ChatActivity[]): string {
    const labels = [...new Set(items.map(entry => entry.label))];
    if (labels.length <= 2) return labels.join(" · ");
    return `${labels.slice(0, 2).join(" · ")} 等 ${items.length} 项`;
  }

  function renderActivityStrip(keyId: string, items: readonly ChatActivity[], live = false) {
    if (items.length === 0) return null;
    const expanded = expandedActivities[keyId] === true;
    const summaryText = activityCollapsedLabel(items);
    return (
      <View style={styles.activityWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`家机活动：${summaryText}`}
          onPress={() => setExpandedActivities(prev => ({ ...prev, [keyId]: !prev[keyId] }))}
          style={({ pressed }) => [styles.activityPill, pressed && { opacity: 0.72 }]}
        >
          <Ionicons name="sparkles-outline" size={11} color={ui.secondaryIcon} />
          <Text style={styles.activityLabel} numberOfLines={1}>
            {live ? `${summaryText}…` : summaryText}
          </Text>
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={12} color={ui.secondaryIcon} />
        </Pressable>
        {expanded && (
          <View style={styles.activityDetail}>
            {items.map((entry, idx) => (
              <Text key={`${entry.kind}-${idx}`} style={styles.activityDetailText}>
                · {entry.summary}
              </Text>
            ))}
          </View>
        )}
      </View>
    );
  }

  function beginReport(id: string) {
    setQuote(undefined);
    setVoiceMenuMsg(undefined);
    setReportMenuId(undefined);
    setReportNotice("");
    setTray("none");
    setMentionOpen(false);
    Keyboard.dismiss();
    setReportSelection([id]);
  }

  function selectionControl(item: ChatMessage) {
    if (!selectingReport || item.status !== "SENT") return null;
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

  function openMoreAction(action: "search" | "settings") {
    if (!chat) return;
    if (action === "settings") {
      onOpenSettings(chat.id, directMember?.companionId);
      return;
    }
    clearTimeout(jumpTimer.current);
    jump.current = undefined;
    setHistorySearchOpen(true);
  }

  function chooseMoreAction(action: "search" | "settings") {
    Keyboard.dismiss();
    setTray("none");
    setMoreOpen(false);
    if (Platform.OS === "ios") afterMoreDismiss.current = action;
    else openMoreAction(action);
  }

  const headerOpacity = skin.isDark ? 0.94 : 0.92;

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 10 : 0}
    >
      <AmbientBackdrop colors={theme.background} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.orbLayer]}>
        <ExpoImage source={{ uri: theme.orbs[0] }} cachePolicy="memory" contentFit="contain" style={styles.orbTopLeft} />
        <ExpoImage source={{ uri: theme.orbs[1] }} cachePolicy="memory" contentFit="contain" style={styles.orbMidRight} />
        <ExpoImage source={{ uri: theme.orbs[2] }} cachePolicy="memory" contentFit="contain" style={styles.orbBottomLeft} />
      </View>
      <View pointerEvents="none" style={styles.topHeaderBackdrop}>
        {Platform.OS !== "web" ? (
          <BlurView intensity={skin.isDark ? 32 : 44} tint={skin.isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        ) : null}
        <LinearGradient
          colors={[theme.background[0], theme.background[0]]}
          style={[StyleSheet.absoluteFill, { opacity: headerOpacity }]}
        />
      </View>
      <ProgressiveBlurEdge edge="top" height={CHAT_HEADER_FADE} opaqueTop={14} topOpacity={headerOpacity}
        baseColor={theme.background[0]} style={styles.topBlurEdge} />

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
                replying={Boolean(chat?.replying || speakingIds.length > 0)}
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
            accessibilityLabel="聊天更多选项"
            accessibilityState={{ expanded: moreOpen }}
            style={({ pressed }) => [styles.backCircle, { zIndex: 2 }, pressed && { opacity: 0.78 }]}
            disabled={sending || voiceBusy || loading}
            onPress={() => { Keyboard.dismiss(); setMoreOpen(true); }}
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
          <Text style={styles.errorText}>{error}</Text>
          {!chat && !loading && <CommunityButton label="重新加载" onPress={() => setBootstrapRevision(value => value + 1)} />}
        </View>
      ) : null}

      {quoteResult && !quote && !voiceMenuMsg ? (
        <Text accessibilityLiveRegion="polite" style={styles.quoteResult}>{quoteResult}</Text>
      ) : null}

      {reportNotice !== "" && <Text accessibilityLiveRegion="polite" style={styles.quoteResult}>{reportNotice}</Text>}
      {loading ? (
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
          onScroll={event => {
            const offset = Math.abs(event.nativeEvent.contentOffset.y);
            latestOffset.current = offset;
            setShowReturnToLatest(offset > RETURN_TO_LATEST_SCROLL_DISTANCE);
            if (offset <= LATEST_SCROLL_DISTANCE && !waitingForUnread.current) setNewMessageCount(0);
            if (offset > 48 && topVisibleSentAtRef.current) {
              const label = formatFloatingDate(topVisibleSentAtRef.current);
              if (label) {
                setFloatingDate(label);
                if (reducedMotion) {
                  floatingDateOpacity.setValue(1);
                } else {
                  Animated.timing(floatingDateOpacity, { toValue: 1, duration: 140, useNativeDriver: Platform.OS !== "web" }).start();
                }
                clearTimeout(floatingDateTimer.current);
                floatingDateTimer.current = setTimeout(() => {
                  if (reducedMotion) {
                    floatingDateOpacity.setValue(0);
                  } else {
                    Animated.timing(floatingDateOpacity, { toValue: 0, duration: 240, useNativeDriver: Platform.OS !== "web" }).start();
                  }
                }, 1200);
              }
            }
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
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          onEndReached={() => { if (!olderError) void handleLoadOlder(); }}
          onEndReachedThreshold={0.2}
          ListEmptyComponent={
            <GlassEmptyState
              icon="chatbubble-ellipses-outline"
              title={groupReadOnly ? "还没有群聊消息。" : `和小家里的 ${title} 说第一句话吧。`}
              compact
            />
          }
          ListHeaderComponent={
            chat?.replying && liveActivities.length > 0 ? (
              <View style={styles.liveActivityRow}>
                {renderActivityStrip(`live:${chat.id}`, liveActivities, true)}
              </View>
            ) : undefined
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
            const canReport = Boolean(chat && client.reportChat && item.status === "SENT");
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
                <Pressable disabled={!canReport || selectingReport} onLongPress={() => setReportMenuId(item.id)}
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
            const reminderLabel = !isMine && chat?.direct ? chatReminderLabel(item) : undefined;
            const sender = chat?.members.find(member => member.companionId === item.companionId);
            const senderName = isMine ? ownerName : sender?.displayName ?? title;
            const connectionProblem = connectionFailureMessage(item);
            const failedCompanionId = connectionProblem ? item.companionId : null;

            const voiceStatus = playback?.id === item.id ? playback.status : undefined;
            const audioLength = item.audio ? Math.max(1, Math.ceil(item.audio.durationMs / 1000)) : 0;
            const voiceLabel = voiceStatus === "loading" ? "取消加载"
              : voiceStatus === "playing" ? "停止播放" : voiceStatus === "expired" ? "语音已过期" : "播放语音";
            const forwarded = item.status === "SENT" && !item.audio && !item.images?.length
              ? parseCommunityShare(item.body) : undefined;
            const readableBody = forwarded ? formatCommunityShare(forwarded.share, forwarded.note) : item.body;
            const quotePayload: QuoteInput | undefined = chat && readableBody && item.status === "SENT"
              ? { chatId: chat.id, messageId: item.id, speaker: senderName, text: readableBody, sentAt: item.sentAt }
              : undefined;
            const canQuoteToInput = Boolean(item.body && item.status === "SENT" && !groupReadOnly && !voiceBusy);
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
            const openMessageMenu = quotePayload || canReport ? triggerBubbleMenu(() => {
              setQuoteResult("");
              setQuote(quotePayload);
              setReportMenuId(canReport ? item.id : undefined);
            }) : undefined;
            const reportAction = canReport ? [{ name: "report", label: "举报" }] : [];
            const textA11yActions = quotePayload
              ? [
                  ...reportAction,
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用到输入框" }] : []),
                  ...(onSaveQuote ? [{ name: "save-quote", label: "保存到小家相册" }] : []),
                ]
              : reportAction;
            const voiceA11yActions = item.body
              ? [
                  ...reportAction,
                  { name: "transcript", label: expandedVoiceIds[item.id] ? "收起文字" : "转文字" },
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用到输入框" }] : []),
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
                onSwipeQuote={canQuoteToInput && !selectingReport && readableBody ? () => quoteMessageToInput(readableBody) : undefined}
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
                <View style={[styles.bubbleWrap, isMine && styles.bubbleWrapMine]}>
                  {!isMine && !chat?.direct && !groupedWithPrev ? (
                    <Text style={styles.senderLabel}>{senderName}</Text>
                  ) : null}
                  {!isMine && item.activities?.length ? renderActivityStrip(item.id, item.activities) : null}
                  {(() => {
                    const isPureEmoji = item.status !== "BLOCKED"
                      && item.status !== "FAILED"
                      && !item.images?.length
                      && audioLength <= 0
                      && isPureEmojiMessage(item.body);
                    return (
                  <View
                    style={[
                      styles.bubble,
                      isPureEmoji
                        ? styles.emojiOnlyBubble
                        : isMine
                          ? { backgroundColor: theme.mineBg, borderColor: theme.mineBorder, ...bubbleRadii }
                          : { backgroundColor: theme.otherBg, borderColor: theme.otherBorder, ...bubbleRadii },
                    ]}
                  >
                    {!isPureEmoji && (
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
                          <Pressable onPress={() => void handleRetry(item.id)} style={styles.retryBtn}>
                            <Text style={styles.retryText}>重试</Text>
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
                        {item.images?.map(image => (
                          <Pressable key={image.path} onLongPress={canReport ? () => setReportMenuId(item.id) : undefined}
                            accessibilityActions={reportAction} onAccessibilityAction={event => {
                              if (event.nativeEvent.actionName === "report") beginReport(item.id);
                            }}>
                            <ChatHistoryImage image={image} storage={client.imageStorage} onOpen={setLightboxUri} />
                          </Pressable>
                        ))}
                        {audioLength > 0 ? (
                          <View style={{ gap: 6 }}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={voiceLabel}
                              disabled={voiceBusy || (!canReport && !item.body && (!client.messageAudio || voiceStatus === "expired"))}
                              onPress={() => {
                                if (client.messageAudio && chat && voiceStatus !== "expired") {
                                  hapticImpactLight();
                                  void toggle(item.id, () => client.messageAudio!(chat.id, item.id));
                                }
                              }}
                              onLongPress={item.body || canReport ? () => {
                                setQuoteResult("");
                                setVoiceMenuMsg(item);
                                setReportMenuId(canReport ? item.id : undefined);
                              } : undefined}
                              accessibilityActions={voiceA11yActions}
                              onAccessibilityAction={event => {
                                if (canReport && event.nativeEvent.actionName === "report") { beginReport(item.id); return; }
                                if (!item.body) return;
                                switch (event.nativeEvent.actionName) {
                                  case "transcript":
                                    setExpandedVoiceIds(prev => ({ ...prev, [item.id]: !prev[item.id] }));
                                    break;
                                  case "copy":
                                    void copyMessage(item.body);
                                    break;
                                  case "quote-reply":
                                    quoteMessageToInput(item.body);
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
                            {expandedVoiceIds[item.id] && !!item.body && (
                              <Text style={[styles.voiceTranscript, isMine && { color: theme.mineText }]}>
                                {item.body}
                              </Text>
                            )}
                          </View>
                        ) : (
                          item.images?.length && item.body === "[图片]" ? null : <Pressable
                            onPress={forwarded && onOpenCommunityShare
                              ? () => onOpenCommunityShare(forwarded.share) : handleBubbleTap}
                            accessibilityRole={forwarded && onOpenCommunityShare ? "button" : undefined}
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
                                  quoteMessageToInput(quotePayload.text);
                                  break;
                                case "save-quote":
                                  void saveQuoteEntry(quotePayload);
                                  break;
                              }
                            }}
                          >
                            {forwarded ? (
                              <CommunityShareCard share={forwarded.share} note={forwarded.note} resolveImage={resolveSharedImage} />
                            ) : (
                              <Text style={[styles.msgText, isMine && !isPureEmoji && { color: theme.mineText }, isPureEmoji && styles.emojiOnlyText]}>
                                {item.body ?? "（消息暂不可显示）"}
                              </Text>
                            )}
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
        {floatingDate !== "" && (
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

      <BottomSheet visible={moreOpen} title="更多选项" onClose={() => setMoreOpen(false)} onDismiss={() => {
        const action = afterMoreDismiss.current;
        afterMoreDismiss.current = undefined;
        if (action) openMoreAction(action);
      }}>
        {([
          { action: "search", label: "查找聊天记录", icon: "search-outline" },
          { action: "settings", label: "聊天设置", icon: "settings-outline" },
        ] as const).map(({ action, label, icon }) => (
          <Pressable key={action} accessibilityRole="button" style={({ pressed }) => [styles.moreRow, pressed && styles.morePressed]}
            onPress={() => chooseMoreAction(action)}>
            <Ionicons name={icon} size={19} color={ui.accentInk} />
            <Text style={styles.moreLabel}>{label}</Text>
            <Ionicons name="chevron-forward" size={16} color={ui.secondaryIcon} />
          </Pressable>
        ))}
      </BottomSheet>

      {historySearchOpen && chat && (
        <ChatHistorySearch key={chat.id} client={client} chatId={chat.id}
          onClose={() => setHistorySearchOpen(false)} onSelect={openHistoryMessage} />
      )}

      <ChatDepthFocusMenu
        visible={!!quote || !!voiceMenuMsg || !!reportMenuId}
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
          setQuote(undefined);
          setVoiceMenuMsg(undefined);
          setReportMenuId(undefined);
        }}
        onCopy={(text) => {
          setQuote(undefined);
          setVoiceMenuMsg(undefined);
          setReportMenuId(undefined);
          void copyMessage(text);
        }}
        onQuoteToInput={(text) => quoteMessageToInput(text)}
        onSaveQuote={onSaveQuote ? (q) => void saveQuoteEntry(q) : undefined}
        onToggleVoiceText={(id) => {
          setExpandedVoiceIds(prev => ({ ...prev, [id]: !prev[id] }));
          setVoiceMenuMsg(undefined);
          setReportMenuId(undefined);
        }}
        onSaveVoiceQuote={onSaveQuote && chat ? (m) => {
          if (!m.body) return;
          const speaker = m.companionId === null
            ? ownerName
            : chat.members.find(member => member.companionId === m.companionId)?.displayName ?? title;
          void saveQuoteEntry({
            chatId: chat.id,
            messageId: m.id,
            speaker,
            text: m.body,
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
          {tray === "emoji" && sending && <DewdropLoader size="sm" label="正在发送收藏表情" />}
          {favoriteRetry && (
            <View style={styles.favoriteRetryRow}>
              <CommunityButton label="重试发送表情" disabled={sending || voiceBusy || pickingPhotos || imageRetry}
                onPress={() => void handleSend(favoriteRetry)} />
              <CommunityButton label="取消发送" disabled={sending} onPress={cancelFavoriteRetry} />
            </View>
          )}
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
                    setKeyboardVisible(Platform.OS !== "web" && Keyboard.isVisible());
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
                <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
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
                  style={[styles.input, !draft.includes("\n") && styles.inputSingleLine]}
                  multiline
                  editable={!!chat && !voiceBusy && !(photos.length > 0 && (sending || imageRetry))}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleSend()}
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
                        Animated.spring(sendPlaneAnim, { toValue: 0, speed: 24, bounciness: 6, useNativeDriver: Platform.OS !== "web" }),
                      ]).start();
                    }
                    void handleSend();
                  }}
                  disabled={sending || voiceBusy || pickingPhotos || !chat}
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
                      <Ionicons name="paper-plane-outline" size={16} color={ui.onAccent} />
                    </Animated.View>
                  )}
                </PressableScale>
              </Animated.View>
            ) : null}
          </View>

          {tray === "emoji" && !imageRetry && <ChatEmojiPanel key={ownerId} ownerId={ownerId} onInsert={insertEmoji}
            onSendFavorite={sendFavorite}
            sendingDisabled={!client.imageStorage || pickingPhotos || voiceBusy || sending || !!favoriteRetry} />}
          {attachmentsOpen && !keyboardVisible && (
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
          {((attachmentsOpen && !keyboardVisible) || photos.length > 0 || pickingPhotos) && <Text style={styles.attachmentHint}
            accessibilityLiveRegion={pickingPhotos || sending ? "polite" : "none"}>
            {pickingPhotos ? "正在处理图片…" : sending ? "正在上传或发送图片…"
              : "图片由平台模型服务商处理。"}
          </Text>}

        </View>
      ))}
      <MediaLightbox
        visible={Boolean(lightboxUri)}
        items={lightboxUri ? [{
          key: lightboxUri,
          render: () => <ExpoImage source={{ uri: lightboxUri }} contentFit="contain" style={{ width: "100%", height: "100%" }} />,
        }] : []}
        onClose={() => setLightboxUri(undefined)}
      />
    </KeyboardAvoidingView>
  );
}

function formatFloatingDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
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
  if (!a || !b || a.action || b.action) return false;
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
  topHeaderBackdrop: { position: "absolute", top: 0, left: 0, right: 0, height: CHAT_HEADER_HEIGHT, zIndex: 10, overflow: "hidden" },
  topBlurEdge: { position: "absolute", top: CHAT_HEADER_HEIGHT, left: 0, right: 0, zIndex: 11 },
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
    top: 66,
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
  moreRow: { minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  moreLabel: { flex: 1, fontSize: 15, fontWeight: "600", color: ui.ink },
  morePressed: { opacity: 0.68 },
  highlightedMessage: { backgroundColor: ui.accentWash, borderRadius: RADIUS.bubble },
  titleCenterOverlay: {
    position: "absolute",
    top: 6,
    bottom: 10,
    left: 0,
    right: 0,
    paddingHorizontal: CHROME.screenInset + CHAT_HEADER_BUTTON + 10,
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
  bubbleWrap: { maxWidth: "74%" },
  bubbleWrapMine: { alignItems: "flex-end" },
  senderLabel: { fontSize: 11, color: ui.muted, marginBottom: 3, marginLeft: 4 },
  activityWrap: { marginBottom: 5, alignSelf: "flex-start", maxWidth: "100%" },
  activityPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  activityLabel: { fontSize: 11.5, color: ui.muted, flexShrink: 1 },
  activityDetail: {
    marginTop: 4,
    marginLeft: 6,
    paddingLeft: 8,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: ui.line,
    gap: 2,
  },
  activityDetailText: { fontSize: 11.5, lineHeight: 17, color: ui.muted },
  liveActivityRow: { paddingTop: 4, paddingLeft: 40 },
  bubble: {
    paddingHorizontal: 13,
    paddingVertical: 8.5,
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
  msgText: { fontSize: 14.5, lineHeight: 21, color: ui.ink },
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
    flex: 1, minWidth: 0, minHeight: 44,
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 14, gap: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    position: "relative",
  },
  inputSheen: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.pill, borderColor: ui.highlight, opacity: 0.48,
  },
  inputSheenFocused: { backgroundColor: ui.accentWash, opacity: 0.78 },
  favoriteRetryRow: { flexDirection: "row", justifyContent: "center", gap: 8 },
  mentionBtn: {
    zIndex: 2,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 100,
    fontSize: 14.5,
    lineHeight: 20,
    color: ui.ink,
    paddingTop: 11,
    paddingBottom: 11,
    textAlignVertical: "center",
    includeFontPadding: false,
    backgroundColor: "transparent",
    zIndex: 2,
  },
  inputSingleLine: {
    height: 42,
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

function ChatDepthFocusMenu({
  visible,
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
  onCopy,
  onQuoteToInput,
  onSaveQuote,
  onToggleVoiceText,
  onSaveVoiceQuote,
  onReport,
}: {
  visible: boolean;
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
  onCopy: (text: string) => void;
  onQuoteToInput: (text: string) => void;
  onSaveQuote?: (q: QuoteInput) => void;
  onToggleVoiceText: (id: string) => void;
  onSaveVoiceQuote?: (m: ChatMessage) => void;
  onReport: (id: string) => void;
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

  if (!visible) return null;

  const bubbleScale = reducedMotion ? 1 : anim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1.03] });
  const menuScale = reducedMotion ? 1 : anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] });
  const previewText = quote?.text ?? voiceMenuMsg?.body ?? "";
  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.88)";

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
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
              {quote && (
                <>
                  <FocusMenuAction icon="copy-outline" label="复制文字" color={ui.ink} onPress={() => onCopy(quote.text)} />
                  {!groupReadOnly && !voiceBusy && (
                    <FocusMenuAction icon="return-up-back-outline" label="引用到输入框" color={ui.ink} onPress={() => onQuoteToInput(quote.text)} />
                  )}
                  {onSaveQuote && (
                    <FocusMenuAction icon="bookmark-outline" label="保存到小家相册" color={ui.accentInk} disabled={quoteSaving} onPress={() => onSaveQuote(quote)} />
                  )}
                </>
              )}
              {!quote && voiceMenuMsg && (
                <>
                  {!!voiceMenuMsg.body && (
                    <FocusMenuAction
                      icon="document-text-outline"
                      label={expandedVoiceIds[voiceMenuMsg.id] ? "收起文字" : "转文字"}
                      color={ui.accentInk}
                      onPress={() => onToggleVoiceText(voiceMenuMsg.id)}
                    />
                  )}
                  {!!voiceMenuMsg.body && (
                    <FocusMenuAction icon="copy-outline" label="复制文字" color={ui.ink} onPress={() => onCopy(voiceMenuMsg.body!)} />
                  )}
                  {!!voiceMenuMsg.body && voiceMenuMsg.status === "SENT" && !groupReadOnly && !voiceBusy && (
                    <FocusMenuAction icon="return-up-back-outline" label="引用到输入框" color={ui.ink} onPress={() => onQuoteToInput(voiceMenuMsg.body!)} />
                  )}
                  {onSaveVoiceQuote && voiceMenuMsg.body && voiceMenuMsg.status === "SENT" && (
                    <FocusMenuAction icon="bookmark-outline" label="保存到小家相册" color={ui.accentInk} disabled={quoteSaving} onPress={() => onSaveVoiceQuote(voiceMenuMsg)} />
                  )}
                </>
              )}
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
    <View style={[headerSwapStyles.box, replying && headerSwapStyles.boxReplying]}>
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
        <Text style={[headerSwapStyles.typingLabel, { color: typingColor }]} numberOfLines={1}>
          {displayStatus}
        </Text>
      </Animated.View>
    </View>
  );
}

const headerSwapStyles = StyleSheet.create({
  box: { height: 24, justifyContent: "center", alignItems: "center", flexShrink: 1 },
  boxReplying: { minWidth: 122 },
  titleFlow: { alignItems: "center", justifyContent: "center" },
  layer: { position: "absolute", left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  typingLayer: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  typingLabel: { fontSize: 13.5, fontWeight: "600", flexShrink: 0 },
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
