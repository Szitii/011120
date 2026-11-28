import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import type { UiPalette } from "../theme/skinTokens";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { setStringAsync } from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, ChatMessage, ChatSendResult, ChatVoiceInput, Wallet } from "../../../contracts/chat";
import { chatReminderLabel } from "./reminders";
import { connectionFailureMessage } from "./connection-failure";
import { formatChatAction } from "./actions";
import { chatTimeDivider } from "./message-time";
import { compareChatMessages, firstUnreadMessageId, incomingChatMessages, visibleUnreadMessageId } from "./unread";
import { ChatHistorySearch } from "./ChatHistorySearch";
import { makeIdempotencyKey, type ChatClient } from "./client";
import { chatDraftKey, type ChatDraftStore } from "./draftStore";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PixelAvatar } from "../components/PixelAvatar";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import type { QuoteInput } from "../album/store";
import { BottomSheet } from "../components/BottomSheet";
import { CommunityButton } from "../community/components";
import { VoiceComposer } from "./VoiceComposer";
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

// Do not expose the placeholder attachment tray until its frontend upload/send actions are wired.
const CHAT_ATTACHMENTS_AVAILABLE = false;
const MAX_MESSAGE_LENGTH = 2000;
const RETURN_TO_LATEST_SCROLL_DISTANCE = 160;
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
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const { playback, toggle, stop: stopPlayback } = useVoicePlayback();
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

  useEffect(() => () => clearTimeout(jumpTimer.current), []);

  const onViewableMessages = useCallback<ViewableMessages>(({ viewableItems }) => {
    const ids = new Set<string>(viewableItems.filter(row => row.isViewable).map(row => row.item.id));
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
  const [tray, setTray] = useState<"none" | "emoji" | "plus">("none");
  const [themePref, setThemePref] = useState<ChatThemePreference>({ bubbleSkin: "default", background: "pearl" });
  const [attachNotice, setAttachNotice] = useState("");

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
  const [voiceMenuMsg, setVoiceMenuMsg] = useState<ChatMessage>();
  const [quote, setQuote] = useState<QuoteInput>();
  const [quoteSaving, setQuoteSaving] = useState(false);
  const [quoteResult, setQuoteResult] = useState("");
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
    if (tray === "none") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setTray("none");
      setAttachNotice("");
      return true;
    });
    return () => subscription.remove();
  }, [tray]);
  const chatIdRef = useRef<string | undefined>(initialChatId);
  const sessionRef = useRef(0);
  const sendingRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const retryingRef = useRef(new Set<string>());
  const pollInFlightRef = useRef(false);
  const reqVersionRef = useRef(0);
  const cursorExhaustedRef = useRef(false);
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

  async function handleSend() {
    const text = draft.trim();
    const targetId = chatIdRef.current;
    if (groupReadOnly || voiceBusy || !text || Array.from(text).length > MAX_MESSAGE_LENGTH || !targetId || sendingRef.current) return;
    const session = sessionRef.current;
    sendingRef.current = true;
    setSending(true);
    draftSelection.current = undefined;
    setEmojiCaret(undefined);
    updateDraft("");
    setTray("none");
    const recipients = chat?.direct === false ? mentions : [];
    const signature = JSON.stringify([text, recipients]);

    const key =
      pendingSendRef.current && pendingSendRef.current.text === signature
        ? pendingSendRef.current.key
        : makeIdempotencyKey("chat-msg");
    pendingSendRef.current = { text: signature, key };

    try {
      const res = await client.sendMessage(targetId, text, recipients, key);
      if (session !== sessionRef.current) return;
      pendingSendRef.current = null;
      updateMentions(() => []);
      setMentionOpen(false);
      acceptSent(res, targetId);
    } catch (e) {
      if (session !== sessionRef.current) return;
      if (!draftRef.current) updateDraft(text);
      setError(writeError(e));
    } finally {
      sendingRef.current = false;
      if (session === sessionRef.current) setSending(false);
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
      setQuoteResult("已保存到小家相册。");
    } catch {
      if (session === sessionRef.current) setQuoteResult("这句话没保存成功，请再试一次。");
    } finally {
      quotePending.current = false;
      if (session === sessionRef.current) setQuoteSaving(false);
    }
  }

  function quoteMessageToInput(sourceText: string) {
    if (groupReadOnly || voiceBusy) return;
    const { nextDraft, truncated } = insertQuotedTextIntoDraft(draftRef.current, sourceText, MAX_MESSAGE_LENGTH);
    if (nextDraft === draftRef.current && truncated) {
      setQuote(undefined);
      setVoiceMenuMsg(undefined);
      setQuoteResult("输入框字数已满，请先删减后再引用。");
      return;
    }
    setQuote(undefined);
    setVoiceMenuMsg(undefined);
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

  const theme = resolveChatThemeStyles(themePref, ui);
  const title = chat?.title ?? (chat?.members.map(member => member.displayName).join("、") || companionName);
  const nameFor = (id: string) => chat?.members.find(member => member.companionId === id)?.displayName ?? companionName;
  const speakingIds = chat?.recording ?? [];
  const speakingNames = speakingIds.map(nameFor).join("、");
  const typingNames = (chat?.typing ?? []).filter(id => !speakingIds.includes(id)).map(nameFor).join("、");
  const replyStatus = [speakingNames && `${speakingNames} 正在说话…`, typingNames && `${typingNames} 正在输入…`]
    .filter(Boolean).join("  ");
  const showVoiceComposer = voiceMode && voiceInput && !!chat && mentions.length === 0;
  const hasDraft = Boolean(draft.trim()) && !showVoiceComposer;
  const directMember = chat?.direct ? chat.members[0] : undefined;
  const profileId = chat ? directMember?.companionId : companionId;

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 10 : 0}
    >
      <LinearGradient pointerEvents="none" colors={[theme.background[0], theme.background[1]]} style={StyleSheet.absoluteFill} />

      {/* Minimal Top Glass Header: icon-only back button */}
      <View style={styles.header}>
        <Pressable
          onPress={onBackToHome}
          style={({ pressed }) => [styles.backCircle, pressed && { opacity: 0.78 }]}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
        >
          <LiquidGlassSurface glass borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={19} color={ui.ink} />
        </Pressable>

        <Pressable
          disabled={!profileId}
          accessibilityRole={profileId ? "button" : undefined}
          accessibilityLabel={profileId ? `查看 ${title} 的主页` : undefined}
          onPress={profileId ? () => onOpenProfile(profileId, chat?.direct ? chat.id : undefined) : undefined}
          style={({ pressed }) => [styles.titleBlock, profileId && pressed && { opacity: 0.72 }]}
        >
          <ChatAvatar name={title} avatar={directMember?.avatar} size={30} />
          <View style={styles.titleCopy}>
            <Text style={styles.titleText} numberOfLines={1}>{title}</Text>
            {replyStatus ? <Text style={styles.typingText} numberOfLines={2}>{replyStatus}</Text> : null}
          </View>
        </Pressable>

        {chat ? (
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="查找聊天记录"
              style={({ pressed }) => [styles.backCircle, pressed && { opacity: 0.78 }]}
              disabled={voiceBusy || loading}
              onPress={() => {
                Keyboard.dismiss();
                setTray("none");
                clearTimeout(jumpTimer.current);
                jump.current = undefined;
                setHistorySearchOpen(true);
              }}
            >
              <LiquidGlassSurface glass borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="search-outline" size={19} color={ui.ink} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="聊天设置"
              style={({ pressed }) => [styles.backCircle, pressed && { opacity: 0.78 }]}
              disabled={sending || voiceBusy}
              onPress={() => onOpenSettings(chat.id, directMember?.companionId)}
            >
              <LiquidGlassSurface glass borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="ellipsis-horizontal" size={19} color={ui.ink} />
            </Pressable>
          </View>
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
            <View style={styles.emptyWrap}>
              <Text style={styles.mutedText}>{groupReadOnly ? "还没有群聊消息。" : `和小家里的 ${title} 说第一句话吧。`}</Text>
            </View>
          }
          ListFooterComponent={
            olderError ? <View style={styles.historyError}>
              <Text accessibilityRole="alert" style={styles.errorText}>{olderError}</Text>
              <CommunityButton label="重试加载历史消息" onPress={() => void handleLoadOlder()} />
            </View> : loadingOlder
              ? <ActivityIndicator size="small" color={ui.accent} style={styles.historySpinner} /> : undefined
          }
          renderItem={({ item, index }) => {
            const time = chatTimeDivider(item.sentAt, visibleMessages[index + 1]?.sentAt);
            const labels = <>
              {unreadDivider === item.id && <View style={styles.unreadDivider}>
                <View style={styles.unreadDividerRule} />
                <Text accessibilityRole="header" style={styles.newMessageLabel}>以下为未读消息</Text>
                <View style={styles.unreadDividerRule} />
              </View>}
              {time && <Text style={styles.timeDivider}>{time}</Text>}
            </>;
            if (item.action) return <View nativeID={messageAnchorId(item.id)}>{labels}
              <Text style={styles.actionEvent}>{formatChatAction(item.action, item.companionId)}</Text></View>;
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
            const quotePayload: QuoteInput | undefined = chat && item.body && item.status === "SENT"
              ? { chatId: chat.id, messageId: item.id, speaker: senderName, text: item.body, sentAt: item.sentAt }
              : undefined;
            const openQuote = quotePayload
              ? () => {
                  setQuoteResult("");
                  setQuote(quotePayload);
                }
              : undefined;
            const canQuoteToInput = Boolean(item.body && item.status === "SENT" && !groupReadOnly && !voiceBusy);
            const textA11yActions = quotePayload
              ? [
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用到输入框" }] : []),
                  ...(onSaveQuote ? [{ name: "save-quote", label: "保存到小家相册" }] : []),
                ]
              : undefined;
            const voiceA11yActions = item.body
              ? [
                  { name: "transcript", label: expandedVoiceIds[item.id] ? "收起文字" : "转文字" },
                  { name: "copy", label: "复制文字" },
                  ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用到输入框" }] : []),
                  ...(onSaveQuote && quotePayload ? [{ name: "save-quote", label: "保存到小家相册" }] : []),
                ]
              : undefined;

            return (
              <View nativeID={messageAnchorId(item.id)} style={highlightedMessage === item.id ? styles.highlightedMessage : undefined}>
              {labels}
              <View style={[styles.msgRow, isMine && styles.msgRowMine]}>
                <ChatAvatar name={senderName} owner={isMine} avatar={isMine ? ownerAvatar : sender?.avatar} size={32}
                  onPress={() => onOpenProfile(item.companionId, chat?.direct ? chat.id : undefined)} />
                <View style={[styles.bubbleWrap, isMine && styles.bubbleWrapMine]}>
                  {!isMine && !chat?.direct ? (
                    <Text style={styles.senderLabel}>{senderName}</Text>
                  ) : null}
                  <View
                    style={[
                      styles.bubble,
                      isMine
                        ? { backgroundColor: theme.mineBg, borderColor: theme.mineBorder, borderBottomRightRadius: 6 }
                        : { backgroundColor: theme.otherBg, borderColor: theme.otherBorder, borderBottomLeftRadius: 6 },
                    ]}
                  >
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
                        {audioLength > 0 ? (
                          <View style={{ gap: 6 }}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={voiceLabel}
                              disabled={voiceBusy || (!item.body && (!client.messageAudio || voiceStatus === "expired"))}
                              onPress={() => {
                                if (client.messageAudio && chat && voiceStatus !== "expired") {
                                  void toggle(item.id, () => client.messageAudio!(chat.id, item.id));
                                }
                              }}
                              onLongPress={item.body ? () => {
                                setQuoteResult("");
                                setVoiceMenuMsg(item);
                              } : undefined}
                              accessibilityActions={voiceA11yActions}
                              onAccessibilityAction={event => {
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
                                { minWidth: Math.min(180, 68 + audioLength * 6) },
                                isMine && { flexDirection: "row-reverse" },
                              ]}
                            >
                              <VoiceWave active={voiceStatus === "playing"} color={isMine ? theme.mineText : ui.accentInk} />
                              <Text style={[styles.voiceDuration, isMine && { color: theme.mineText }]}>
                                {audioLength}"
                              </Text>
                              {voiceStatus === "loading" && <ActivityIndicator size="small" color={isMine ? theme.mineText : ui.accent} />}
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
                          <Pressable
                            disabled={!openQuote}
                            onLongPress={openQuote}
                            accessibilityActions={textA11yActions}
                            onAccessibilityAction={event => {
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
                            <Text style={[styles.msgText, isMine && { color: theme.mineText }]}>
                              {item.body ?? "（消息暂不可显示）"}
                            </Text>
                          </Pressable>
                        )}
                      </>
                    )}
                  </View>
                  {reminderLabel && <Text style={styles.reminderLabel}>{reminderLabel}</Text>}
                </View>
              </View>
              </View>
            );
          }}
        />
        {(showReturnToLatest || newMessageCount > 0) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={newMessageCount > 0 ? `${newMessageCount} 条新消息，回到最新` : "回到底部"}
            style={styles.returnToLatest}
            onPress={() => {
              clearTimeout(jumpTimer.current);
              jump.current = undefined;
              waitingForUnread.current = undefined;
              setHighlightedMessage(undefined);
              messageList.current?.scrollToOffset({ offset: 0, animated: true });
              setShowReturnToLatest(false);
              setNewMessageCount(0);
            }}
          >
            <Ionicons name="arrow-down" size={18} color={ui.accentInk} />
            {newMessageCount > 0 && <Text accessibilityLiveRegion="polite" style={styles.newMessageLabel}>
              {newMessageCount} 条新消息
            </Text>}
          </Pressable>
        )}
        </View>
      )}

      {historySearchOpen && chat && (
        <ChatHistorySearch key={chat.id} client={client} chatId={chat.id}
          onClose={() => setHistorySearchOpen(false)} onSelect={openHistoryMessage} />
      )}

      <BottomSheet
        visible={!!quote || !!voiceMenuMsg}
        title={quote ? "聊天文字" : "语音消息"}
        onClose={() => {
          if (quoteSaving) return;
          setQuote(undefined);
          setVoiceMenuMsg(undefined);
        }}
      >
        {quote && (
          <View style={styles.quoteSheet}>
            <Text style={styles.msgText} numberOfLines={5} selectable>{quote.text}</Text>
            {quoteResult !== "" && <Text accessibilityRole="alert" style={styles.mutedText}>{quoteResult}</Text>}
            <CommunityButton
              label="复制文字"
              onPress={() => {
                const text = quote.text;
                setQuote(undefined);
                void copyMessage(text);
              }}
            />
            {!groupReadOnly && !voiceBusy && (
              <CommunityButton
                label="引用到输入框"
                onPress={() => quoteMessageToInput(quote.text)}
              />
            )}
            {onSaveQuote && (
              <CommunityButton
                label="保存到小家相册"
                primary
                disabled={quoteSaving}
                onPress={() => void saveQuoteEntry(quote)}
              />
            )}
          </View>
        )}
        {!quote && voiceMenuMsg && (
          <View style={styles.quoteSheet}>
            {!!voiceMenuMsg.body && (
              <Text style={styles.msgText} numberOfLines={5} selectable>{voiceMenuMsg.body}</Text>
            )}
            {quoteResult !== "" && <Text accessibilityRole="alert" style={styles.mutedText}>{quoteResult}</Text>}
            {!!voiceMenuMsg.body && (
              <CommunityButton
                primary
                label={expandedVoiceIds[voiceMenuMsg.id] ? "收起文字" : "转文字"}
                onPress={() => {
                  const id = voiceMenuMsg.id;
                  setExpandedVoiceIds(prev => ({ ...prev, [id]: !prev[id] }));
                  setVoiceMenuMsg(undefined);
                }}
              />
            )}
            {!!voiceMenuMsg.body && (
              <CommunityButton
                label="复制文字"
                onPress={() => {
                  if (!voiceMenuMsg.body) return;
                  const text = voiceMenuMsg.body;
                  setVoiceMenuMsg(undefined);
                  void copyMessage(text);
                }}
              />
            )}
            {!!voiceMenuMsg.body && voiceMenuMsg.status === "SENT" && !groupReadOnly && !voiceBusy && (
              <CommunityButton
                label="引用到输入框"
                onPress={() => {
                  if (!voiceMenuMsg.body) return;
                  quoteMessageToInput(voiceMenuMsg.body);
                }}
              />
            )}
            {onSaveQuote && chat && voiceMenuMsg.body && voiceMenuMsg.status === "SENT" && (
              <CommunityButton
                label="保存到小家相册"
                disabled={quoteSaving}
                onPress={() => {
                  const m = voiceMenuMsg;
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
                }}
              />
            )}
          </View>
        )}
      </BottomSheet>

      {isGroup && !groupReadOnly && (mentionOpen || mentions.length > 0) && (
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

      {/* WeChat-style single-row bottom bar */}
      {groupReadOnly ? (
        <View>
          <Text style={styles.quoteResult}>{featureLoadNotice ?? "群聊暂未开放发言，可以查看记录或删除会话。"}</Text>
          {retryFeatures && <CommunityButton label="重试读取功能状态" onPress={retryFeatures} />}
        </View>
      ) : (
        <View style={styles.composerWrap}>
          {!!attachNotice && <Text accessibilityLiveRegion="polite" style={styles.attachNotice}>{attachNotice}</Text>}
          <View style={styles.wechatBar}>
            {voiceInput && (
              <Pressable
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
                style={styles.iconBtn}
              >
                <Ionicons name={voiceMode ? "keypad-outline" : "mic-outline"} size={23} color={ui.ink} />
              </Pressable>
            )}

            {showVoiceComposer ? (
              <View style={{ flex: 1 }}>
                <VoiceComposer disabled={sending} onRecord={stopPlayback} onChange={setVoiceBusy} onSend={sendVoice} />
              </View>
            ) : (
              <View style={styles.inputPill}>
                {chat?.direct === false && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="提及家机"
                    disabled={voiceBusy}
                    onPress={() => setMentionOpen(value => !value)}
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
                    if (tray !== "none") setAttachNotice("");
                    setTray("none");
                  }}
                  onBlur={() => { inputFocused.current = false; }}
                  onSelectionChange={({ nativeEvent }) => {
                    if (inputFocused.current) draftSelection.current = nativeEvent.selection;
                  }}
                  selection={emojiCaret}
                  placeholder="发消息…"
                  placeholderTextColor={ui.muted}
                  style={styles.input}
                  multiline
                  editable={!!chat && !voiceBusy}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleSend()}
                />
              </View>
            )}

            <Pressable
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
              style={styles.iconBtn}
            >
              <Ionicons name={tray === "emoji" ? "keypad-outline" : "happy-outline"} size={23} color={ui.ink} />
            </Pressable>

            {hasDraft ? (
              <Pressable
                onPress={() => void handleSend()}
                disabled={sending || voiceBusy || !chat}
                accessibilityRole="button"
                accessibilityLabel="发送消息"
                style={({ pressed }) => [styles.sendBtn, pressed && { transform: [{ scale: 0.94 }] }]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color={ui.onAccent} />
                ) : (
                  <Ionicons name="paper-plane-outline" size={16} color={ui.onAccent} />
                )}
              </Pressable>
            ) : CHAT_ATTACHMENTS_AVAILABLE ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="更多功能"
                disabled={voiceBusy || sending}
                onPress={() => {
                  setVoiceMode(false);
                  setAttachNotice("");
                  Keyboard.dismiss();
                  setMentionOpen(false);
                  setTray(prev => (prev === "plus" ? "none" : "plus"));
                }}
                style={styles.iconBtn}
              >
                <Ionicons name="add-circle-outline" size={25} color={ui.ink} />
              </Pressable>
            ) : null}
          </View>

          {tray === "emoji" && <ChatEmojiPanel key={ownerId} ownerId={ownerId} onInsert={insertEmoji} />}

          {CHAT_ATTACHMENTS_AVAILABLE && tray === "plus" && (
            <View style={styles.plusTray}>
              {[
                { icon: "image-outline" as const, label: "照片" },
                { icon: "camera-outline" as const, label: "拍照" },
                { icon: "document-outline" as const, label: "文件" },
              ].map(item => (
                <Pressable
                  key={item.label}
                  accessibilityRole="button"
                  onPress={() => setAttachNotice(`${item.label}消息需要后端多媒体接口就绪后开放发送，目前已在排期中。`)}
                  style={styles.plusItem}
                >
                  <View style={styles.plusIconBox}>
                    <Ionicons name={item.icon} size={24} color={ui.accentInk} />
                  </View>
                  <Text style={styles.plusLabel}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function VoiceWave({ active, color }: { active: boolean; color: string }) {
  const [pulse] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!active) return;
    const wave = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: .45, duration: 320, useNativeDriver: Platform.OS !== "web" }),
      Animated.timing(pulse, { toValue: 1, duration: 320, useNativeDriver: Platform.OS !== "web" }),
    ]));
    wave.start();
    return () => {
      wave.stop();
      pulse.setValue(1);
    };
  }, [active, pulse]);
  return <Animated.View style={{ opacity: pulse }}>
    <Ionicons name={active ? "volume-high" : "volume-medium-outline"} size={18} color={color} />
  </Animated.View>;
}

function ChatAvatar({ name, owner, avatar, size, onPress }: {
  name: string;
  owner?: boolean;
  avatar?: string | null;
  size: number;
  onPress?: () => void;
}) {
  const face = <PixelAvatar name={name} role={owner ? "owner" : "companion"} uri={avatar} size={size} />;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={`查看 ${name} 的主页`}
    hitSlop={6} onPress={onPress}>{face}</Pressable> : face;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  voiceBubble: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 2 },
  voiceDuration: { fontSize: 14, fontWeight: "600", color: ui.ink },
  voiceTranscript: { fontSize: 13.5, lineHeight: 20, color: ui.ink, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
  reminderLabel: { color: ui.muted, fontSize: 12, marginTop: 4 },
  voiceMeta: { fontSize: 12, color: ui.accentInk },
  mentionsBar: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 14, gap: 6, paddingBottom: 6 },
  root: { flex: 1 },
  timeline: { flex: 1 },
  timeDivider: { alignSelf: "center", color: ui.muted, fontSize: 12, paddingVertical: 8 },
  unreadDivider: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  unreadDividerRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  newMessageLabel: { color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  historyError: { alignItems: "center", gap: 8, padding: CHROME.screenInset },
  historySpinner: { marginVertical: 12 },
  returnToLatest: {
    position: "absolute", right: CHROME.screenInset, bottom: CHROME.screenInset,
    minWidth: 44, minHeight: 44, borderRadius: RADIUS.pill,
    flexDirection: "row", gap: 6, paddingHorizontal: 12,
    alignItems: "center", justifyContent: "center", backgroundColor: ui.white,
    borderWidth: 1, borderColor: ui.line, elevation: 2,
  },
  quoteResult: { color: ui.muted, textAlign: "center", paddingVertical: 8 },
  quoteSheet: { gap: 10 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 10,
  },
  backCircle: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  headerSpacer: { width: 38 },
  headerActions: { flexDirection: "row", gap: 4 },
  highlightedMessage: { backgroundColor: ui.accentWash, borderRadius: RADIUS.bubble },
  titleBlock: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1, minWidth: 0 },
  titleCopy: { flexShrink: 1, minWidth: 0 },
  titleText: { fontSize: 16, fontWeight: "700", color: ui.ink },
  typingText: { fontSize: 11, color: ui.accent, marginTop: 1 },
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
  emptyWrap: { paddingVertical: 48, alignItems: "center" },
  mutedText: { fontSize: 13.5, color: ui.muted },
  listContent: { paddingHorizontal: CHROME.screenInset, paddingVertical: 14, gap: 12 },
  actionEvent: { textAlign: "center", color: ui.muted, fontSize: 12, paddingVertical: 7 },
  msgRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginBottom: 4 },
  msgRowMine: { flexDirection: "row-reverse" },
  bubbleWrap: { maxWidth: "74%" },
  bubbleWrapMine: { alignItems: "flex-end" },
  senderLabel: { fontSize: 11, color: ui.muted, marginBottom: 3, marginLeft: 4 },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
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
    backgroundColor: ui.white,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ui.line,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: Platform.OS === "ios" ? 20 : 12,
    gap: 8,
  },
  attachNotice: { fontSize: 12, color: ui.accentInk, textAlign: "center" },
  wechatBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  inputPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: ui.background[0],
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ui.line,
    paddingHorizontal: 14,
    minHeight: 40,
    gap: 6,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    fontSize: 14.5,
    color: ui.ink,
    paddingVertical: 8,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: ui.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  plusTray: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  plusItem: { alignItems: "center", gap: 6 },
  plusIconBox: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: ui.background[0],
    borderWidth: 1,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  plusLabel: { fontSize: 12, color: ui.muted },
});
