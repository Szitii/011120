import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type RefObject } from "react";
import { Platform, type FlatList } from "react-native";
import type { Chat, ChatMessage, ChatRecallResult, ChatSendResult } from "../../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../../api/errors";
import { clearChatUnreadReminder } from "../../messages/chat-preferences";
import { isConnectionError } from "../../state/connection-status";
import { poll } from "../../state/polling";
import { applyChatRecall, mergeChatMessages, projectChatHead, retainUnchangedTimeline } from "../chat-recall";
import { jumpTo, tryJumpAgain, type Jump } from "../chat-viewport";
import type { ChatDraftStore } from "../draftStore";
import type { HistorySelection } from "../history-search";
import type { withLocalMessages } from "../localMessages";
import { chatDay } from "../message-time";
import type { ReadReceiptStore } from "../readReceiptCompensation";
import { remindersChanged } from "../reminders";
import { compareChatMessages, incomingChatMessages, visibleUnreadMessageId } from "../unread";
import { favoriteDeliveries, localDeliveries, messageAnchorId, readBack, timelineRows } from "./timeline";

const RETURN_TO_LATEST_SCROLL_DISTANCE = 360;
const LATEST_SCROLL_DISTANCE = 24;
const REPLY_POLL_MS = 1_500;
const IDLE_CHAT_POLL_MS = 10_000;
/** The page has slid in by then. */
const FIRST_FOCUS_MS = 220;
export const KEEP_VISIBLE_MESSAGE = { minIndexForVisible: 0, autoscrollToTopThreshold: LATEST_SCROLL_DISTANCE };
type ListProps = ComponentProps<typeof FlatList<ChatMessage>>;

/** What the page does when something happens here. */
type TimelineEvents = {
  toast: (text: string) => void;
  /** The chat is known, before anything of it is read. */
  onFound: (chatId: string) => void;
  /** The first read is done, and nobody came for a certain message. */
  onReady: () => void;
  /** The server does not give this chat any more. */
  onClosed: () => void;
  onHistoryApplied?: () => void;
  onRead?: () => void;
  /** A group took nothing just now: whether one can speak in it has to be asked again. */
  onAvailabilityChanged: () => void;
};

/**
 * The messages of one conversation: finding the chat, reading and reading again, older pages, what waits to be sent among
 * them, what is unread and has been seen, and the way to a certain message. It lives as long as the page; one that starts
 * over is a new one.
 */
export function useTimeline({ client, ownerId, draftStore, readReceipts, initialChatId, companionId, historySelection, visible, appActive, topSentAt, ...on }: {
  client: ReturnType<typeof withLocalMessages>;
  ownerId: string;
  draftStore: ChatDraftStore;
  readReceipts?: ReadReceiptStore;
  initialChatId?: string;
  companionId?: string;
  /** A search result to show: with the page, or later while it is open. */
  historySelection?: HistorySelection;
  visible: boolean;
  appActive: boolean;
  /** Takes the time of the uppermost message on the screen. */
  topSentAt: RefObject<string | undefined>;
} & TimelineEvents) {
  const events = useRef<TimelineEvents>(on);
  events.current = on;
  const { toast } = on;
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
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const seed = summary();
    const cached = initialChatId ? client.localHistory?.().get(initialChatId)
      : seed ? client.localHistory?.().get(seed.id) : undefined;
    return mergeChatMessages(cached ?? [], seed?.lastMessage ? [seed.lastMessage] : [],
      client.isMessageRecalled, client.isShareUnavailable).slice(0, 40);
  });
  const recalledIds = useMemo(() => new Set(messages.filter(item => item.status === "RECALLED").map(item => item.id)), [messages]);
  const isRecalled = useCallback((id: string) => recalledIds.has(id)
    || !!client.isMessageRecalled?.(id), [client, recalledIds]);
  const unavailableShares = useMemo(() => new Set(messages.filter(item => item.share?.available === false).map(item => item.id)), [messages]);
  const isUnavailableShare = (id: string) => unavailableShares.has(id) || !!client.isShareUnavailable?.(id);
  const latestFetched = useRef<ChatMessage | undefined>(undefined);
  const [unreadDivider, setUnreadDivider] = useState<string>();
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [viewedIds, setViewedIds] = useState<ReadonlySet<string>>(() => new Set());
  const latestOffset = useRef(0);
  const waitingForUnread = useRef<string | undefined>(undefined);
  const visibleAnchor = useRef<string | undefined>(undefined);
  const webAnchor = useRef<{ id: string; top: number } | "latest" | undefined>(undefined);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const [showReturnToLatest, setShowReturnToLatest] = useState(false);
  const messageList = useRef<FlatList<ChatMessage>>(null);
  const historySelectionRef = useRef(historySelection);
  const [highlightedMessage, setHighlightedMessage] = useState<string>();
  const jump = useRef<Jump | undefined>(undefined);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const textQueue = draftStore.outbox;
  const textRows = useSyncExternalStore(textQueue.subscribe, () => textQueue.read(chat?.id ?? ""), () => textQueue.read(""));
  const favorites = useMemo(() => favoriteDeliveries(mediaRows), [mediaRows]);
  const local = useMemo(() => localDeliveries(messages, chat?.id ? textRows : [], chat?.id ? mediaRows : [], textQueue.arrived),
    [chat?.id, messages, textQueue, textRows, mediaRows]);
  const rows = useMemo(() => timelineRows(messages, favorites, local), [favorites, messages, local]);
  useEffect(() => {
    if (!chat) return;
    if (textRows.some(row => row.state === "failed")) textQueue.reconcile(chat.id, messages);
    if (mediaRows.some(row => row.state === "failed")) mediaQueue.reconcile(chat.id, messages);
  }, [chat, mediaQueue, mediaRows, messages, textQueue, textRows]);

  const renderedRows = useRef(rows);
  renderedRows.current = rows;
  const scrollToMessage = useCallback(() => {
    const target = jump.current;
    if (!target || !messageList.current) return;
    const index = renderedRows.current.findIndex(message => message.id === target.id);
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
  const jumpIndex = jumpId ? rows.findIndex(message => message.id === jumpId) : -1;
  useEffect(() => {
    if (loading || !jump.current || jumpIndex < 0) return;
    const target = jump.current;
    const frame = requestAnimationFrame(() => {
      if (jump.current === target) scrollToMessage();
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, jumpId, jumpIndex, scrollToMessage]);

  // Which rows are on screen only matters here while something is unread; the page is not drawn again for it otherwise.
  const viewed = useRef<ReadonlySet<string>>(new Set());
  const unread = useRef(false);
  unread.current = !!chat?.unreadCount;
  useEffect(() => { if (chat?.unreadCount) setViewedIds(viewed.current); }, [chat?.unreadCount]);
  const onViewableItemsChanged = useCallback<NonNullable<ListProps["onViewableItemsChanged"]>>(({ viewableItems }) => {
    const shown = viewableItems.filter(row => row.isViewable);
    const ids = new Set<string>(shown.map(row => row.item.id));
    const topRow = shown[shown.length - 1];
    if (topRow?.item?.sentAt) topSentAt.current = topRow.item.sentAt;
    if (waitingForUnread.current && !ids.has(waitingForUnread.current)) return;
    waitingForUnread.current = undefined;
    visibleAnchor.current = ids.values().next().value;
    viewed.current = ids;
    if (unread.current) setViewedIds(ids);
  }, [topSentAt]);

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

  const [error, setError] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const offline = useRef(false);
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

  // A reminder set or cancelled in this chat has to reach the phone's own schedule.
  const reminderMarks = messages.flatMap(item => item.reminder ? `${item.reminder.id}:${item.reminder.status}` : []).join();
  const reminderCompanionId = chat?.direct ? chat.members[0]?.companionId : undefined;
  useEffect(() => {
    if (reminderMarks && reminderCompanionId) remindersChanged(reminderCompanionId);
  }, [reminderMarks, reminderCompanionId]);

  const { onRead } = on;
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
      const found = await readBack(page, cursor => client.getChat(targetChatId, cursor), { repeated: silent, since: previousHead, selection,
        wanted: current, isRecalled: client.isMessageRecalled, isShareUnavailable: client.isShareUnavailable });
      if (!found) return overtaken();
      const { items, cursor, firstUnread } = found;

      if (!silent) {
        if (selection) {
          if (items.some(item => item.id === selection.id)) {
            waitingForUnread.current = selection.id;
            jump.current = jumpTo(selection.id, "search");
            setHighlightedMessage(selection.id);
          } else {
            events.current.toast("这条消息暂不可查看。");
          }
        } else if (firstUnread) {
          waitingForUnread.current = firstUnread;
          jump.current = jumpTo(firstUnread, "unread");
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
        events.current.onClosed();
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
          if (!offline.current) events.current.toast("没能更新，先显示本机的聊天记录。");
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
        events.current.onFound(targetId);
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
          events.current.onHistoryApplied?.();
        }
        if (active && !selection) focusTimer = setTimeout(() => events.current.onReady(), FIRST_FOCUS_MS);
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
    };
  }, [client, initialChatId, companionId, loadLatest]);

  useEffect(() => {
    // The one the page opened with is read by the first load, which also needs to find the chat.
    if (!historySelection || historySelection === historySelectionRef.current) return;
    historySelectionRef.current = historySelection;
    const id = chatIdRef.current;
    if (id) void loadLatest(id, false, historySelection).then(loaded => {
      if (!loaded || historySelectionRef.current !== historySelection) return;
      historySelectionRef.current = undefined;
      events.current.onHistoryApplied?.();
    });
  }, [historySelection, loadLatest]);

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

  /** A message that was sent, or taken back, in place of what is here of it. An answer the server gave before is old now. */
  function put(message: ChatMessage) {
    reqVersionRef.current++;
    setMessages(previous => mergeChatMessages(previous, [message], client.isMessageRecalled, client.isShareUnavailable));
  }

  /** The server has something that was written here. */
  function accept(result: ChatSendResult, targetId: string) {
    put(result.message);
    setChat(previous => previous ? { ...previous, typing: result.typing, replying: result.replying } : previous);
    setError(null);
    if (result.replying) void loadLatest(targetId, true);
  }

  function recalled(result: ChatRecallResult) {
    if (latestFetched.current?.id === result.message.id) latestFetched.current = result.message;
    put(result.message);
    setChat(previous => previous ? applyChatRecall(previous, result) : previous);
  }

  /** Deleted on this phone. */
  function removed(ids: readonly string[]) {
    reqVersionRef.current++;
    setMessages(previous => previous.filter(item => !ids.includes(item.id)));
    setChat(previous => previous?.lastMessage && ids.includes(previous.lastMessage.id) ? { ...previous, lastMessage: null } : previous);
  }

  function retryFailure(err: unknown) {
    if (chat?.direct !== false || !(err instanceof ApiProblemError) || err.status !== 409 || err.code !== "INVALID_STATE") return safeClientMessage(err).title;
    events.current.onAvailabilityChanged();
    return "群聊暂时无法重新生成回复，请稍后再试。";
  }

  /** Asks for a reply that failed once more. */
  async function retry(messageId: string) {
    const targetId = chatIdRef.current;
    if (!targetId || retryingRef.current.has(messageId)) return;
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
      if (session === sessionRef.current) setError(retryFailure(e));
    } finally {
      retryingRef.current.delete(messageId);
      if (session === sessionRef.current) setRetrying(new Set(retryingRef.current));
    }
  }

  function jumpToMessage(id: string) {
    clearTimeout(jumpTimer.current);
    waitingForUnread.current = viewed.current.has(id) ? undefined : id;
    jump.current = jumpTo(id, "search");
    setHighlightedMessage(id);
    requestAnimationFrame(scrollToMessage);
  }

  /** The next older page; with `quotedId`, as many as it takes to find that message. */
  async function loadOlder(quotedId?: string) {
    const targetId = chatIdRef.current;
    if (quotedId && renderedRows.current.some(message => message.id === quotedId)) {
      jumpToMessage(quotedId);
      return;
    }
    if (!targetId || !nextCursor || loadingOlderRef.current) {
      if (quotedId) toast(loadingOlderRef.current ? "正在读取更早消息，请稍后再试。" : "这条原消息暂不可查看。");
      return;
    }
    const session = sessionRef.current;
    loadingOlderRef.current = true;
    setOlderError("");
    setLoadingOlder(true);
    try {
      let cursor: string | null = nextCursor;
      const seen = new Set<string>();
      if (quotedId) toast("正在找这条消息…");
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
          toast("");
          return;
        }
        if (older.items.some(message => message.id === quotedId)) {
          toast("");
          jumpToMessage(quotedId);
          return;
        }
        const oldest = older.items.at(-1);
        if (oldest) toast(`正在找这条消息，已翻到${chatDay(new Date(oldest.sentAt))}…`);
      }
      if (quotedId) toast("这条原消息暂不可查看。");
    } catch (error) {
      if (session === sessionRef.current) {
        if (quotedId) toast(safeClientMessage(error).title);
        else setOlderError(safeClientMessage(error).title);
      }
    } finally {
      if (session === sessionRef.current) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }

  const toNewest = useCallback(() => messageList.current?.scrollToOffset({ offset: 0, animated: false }), []);

  return {
    chat, messages, rows, local, favorites, textRows, mediaRows,
    loading, readFailed, error, dismissError: () => setError(null),
    isRecalled, isUnavailableShare,
    /** The conversation as whatever is still under way finds it (useComposer). */
    thread: { chatId: chatIdRef, session: sessionRef, offline },
    accept, recalled, removed, retry, retrying,
    unreadDivider, highlightedMessage, loadingOlder, olderError, loadOlder,
    list: messageList, latestOffset, jump, stopJump, toNewest,
    /** Something goes out: its row is at the bottom. */
    showSent() { if (latestOffset.current > LATEST_SCROLL_DISTANCE) toNewest(); },
    newMessageCount, showReturnToLatest,
    returnToLatest(animated: boolean) {
      stopJump();
      setHighlightedMessage(undefined);
      messageList.current?.scrollToOffset({ offset: 0, animated });
      setShowReturnToLatest(false);
      setNewMessageCount(0);
    },
    onViewableItemsChanged,
    /** Remembers how far from the newest message the list is; returns how far it was. */
    scrolledTo(offset: number): number {
      const previous = latestOffset.current;
      latestOffset.current = offset;
      setShowReturnToLatest(offset > RETURN_TO_LATEST_SCROLL_DISTANCE);
      if (offset <= LATEST_SCROLL_DISTANCE && !waitingForUnread.current) setNewMessageCount(0);
      return previous;
    },
    onScrollToIndexFailed: (({ index, averageItemLength, highestMeasuredFrameIndex }) => {
      const target = jump.current;
      if (!target) return;
      if (!target.attempts && target.kind === "search") toast("正在翻到那一句…");
      if (!tryJumpAgain(target, highestMeasuredFrameIndex)) {
        stopJump();
        if (target.kind === "search") toast("没能翻到这条消息，请往上滑继续找。");
        return;
      }
      messageList.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
      clearTimeout(jumpTimer.current);
      jumpTimer.current = setTimeout(() => {
        if (jump.current === target) scrollToMessage();
      }, 180);
    }) satisfies ListProps["onScrollToIndexFailed"],
  };
}
