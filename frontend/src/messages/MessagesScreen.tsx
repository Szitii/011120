import { UnreadCountBadge } from "../components/UnreadCountBadge";
import { useConnectionIssue } from "../state/ConnectionBanner";
import { GlassActionGroups } from "../components/GlassActionGroups";
import { GlobalChatSearch } from "./GlobalChatSearch";
import type { HistorySelection } from "../chat/history-search";
import type { BeginNoticeRead } from "./notice-read";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Keyboard, PanResponder, Platform, RefreshControl, FlatList, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, SupportMessage } from "../../../contracts/chat";
import type { DmConversation } from "../../../contracts/dms";
import type { ActorContext } from "../../../contracts/community";
import { useDmPages } from "./useDmPages";
import { safeClientMessage } from "../adapters/real-api";
import { decodeRecord, stripChatToolMarkup } from "../chat/chat-content";
import type { DmClient } from "../dms/client";
import { effectiveConversationTime, mergeMixedInboxRows, splitPendingDmRequests, type MixedMessageRow } from "./mixed-inbox";
import { officialConversationIndex } from "../feedback/support";
import { chatReadTarget, type ChatClient } from "../chat/client";
import { remindersChanged } from "../chat/reminders";
import { deleteChatMessage } from "../chat/settings-notes";
import { applyPendingReadToDms, type PendingReadReceipt, type ReadReceiptStore } from "../chat/readReceiptCompensation";
import { chatDraftKey, type ChatDraftStore } from "../chat/draftStore";
import { CommunityButton as Button } from "../community/components";
import { StableAvatar } from "../components/StableAvatar";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { PressableScale } from "../components/PressableScale";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { TopGlassToast } from "../components/TopGlassToast";
import { StartChatSheet } from "./StartChatSheet";
import { UnifiedNotices } from "./UnifiedNotices";
import { conversationSummary, dmConversationSummary } from "./conversation-summary";
import { saveChatPreference, useChatPreferences, type ChatLocalPreference, type ChatPreferenceMap } from "./chat-preferences";
import { dmPreferenceKey, SUPPORT_PREFERENCE_KEY } from "./chat-preference-model";
import { hideDm } from "./hide-dm";
import type { useConversationInbox } from "./useConversationInbox";
import { GlassEmptyState } from "../components/GlassEmptyState";
import type { ClientApi, LifeEventInboxItem, OwnerCompanionSummary } from "../contracts";
import type { CommunityTarget } from "../state/navigation";
import { useAppIsActive } from "../state/useAppIsActive";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { MOTION_SPRING, resistedDrag, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { formatChineseShortDate as formatShortTime } from "../utils/dateFormat";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

function sortPinnedChats(chats: readonly Chat[], prefs: ChatPreferenceMap): Chat[] {
  return [...chats].sort((a, b) => Number(prefs[b.id]?.pinned === true) - Number(prefs[a.id]?.pinned === true));
}

function unreadLabel(label: string, count: number) {
  return count > 0 ? `${label}，${count} 条未读` : label;
}

type ConversationInbox = ReturnType<typeof useConversationInbox>;

export function MessagesHeaderActions({ onSearch, onStart, onOpenNotices, noticesUnread = 0, searching }: {
  onSearch: () => void;
  onStart?: () => void;
  onOpenNotices?: () => void;
  noticesUnread?: number;
  searching: boolean;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  return (
    <>
      <PressableScale variant="capsule" haptic="selection" accessibilityRole="button" accessibilityLabel="搜索消息"
        accessibilityState={{ expanded: searching }} onPress={onSearch} style={styles.composeBtnWrap} contentStyle={styles.composeBtnInner}>
        <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons name={searching ? "close" : "search-outline"} size={19} color={ui.ink} />
      </PressableScale>
      {onOpenNotices && (
        <PressableScale variant="capsule" haptic="selection" accessibilityRole="button" accessibilityLabel={unreadLabel("互动与系统通知", noticesUnread)}
          onPress={onOpenNotices} style={styles.composeBtnWrap} contentStyle={styles.composeBtnInner}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <View style={styles.bellBox}>
            <Ionicons name="notifications-outline" size={19} color={ui.ink} />
            {noticesUnread > 0 && <View style={styles.bellDot} />}
          </View>
        </PressableScale>
      )}
      {onStart && (
        <PressableScale variant="capsule" haptic="selection" accessibilityRole="button" accessibilityLabel="发起聊天"
          onPress={onStart} style={styles.composeBtnWrap} contentStyle={styles.composeBtnInner}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="add" size={22} color={ui.ink} />
        </PressableScale>
      )}
    </>
  );
}

export function MessagesScreen({
  api, viewer, chatClient, dmClient, dmsEnabled = false, ownerId, draftStore, readReceipts, pendingDmReads, inbox, unread, companions, visible, onChat, onDmThread, onStartChat, onBringCompanion,
  onOpenCompanionProfile, onCreateGroup, onCommunityTarget, onLife, onRead, supportUnread = 0, onOpenSupport,
  headerMode, onCloseHeaderMode, onPreferences, onOptimisticRead,
}: {
  api: ClientApi;
  viewer: ActorContext;
  chatClient?: ChatClient;
  dmClient?: DmClient;
  dmsEnabled?: boolean;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  readReceipts?: ReadReceiptStore;
  pendingDmReads?: ReadonlyMap<string, PendingReadReceipt>;
  inbox: ConversationInbox;
  unread: { chats: number; community: number; owner: number };
  companions: OwnerCompanionSummary[];
  visible: boolean;
  onChat: (chat: Chat, selection?: HistorySelection) => void;
  onDmThread?: (conversationId: string) => void;
  onStartChat: (companion: OwnerCompanionSummary) => void;
  /** Only while the user has no companion. */
  onBringCompanion?: () => void;
  onOpenCompanionProfile?: (companionId: string, chatId?: string) => void;
  onCommunityTarget: (target: CommunityTarget) => void;
  onLife: (item: LifeEventInboxItem, grouped?: boolean) => void;
  onRead: () => void;
  onOptimisticRead: BeginNoticeRead;
  onCreateGroup?: () => void;
  supportUnread?: number;
  onOpenSupport?: () => void;
  headerMode?: "search" | "start";
  onCloseHeaderMode: () => void;
  onPreferences: (prefs: ChatPreferenceMap) => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [query, setQuery] = useState("");
  const appActive = useAppIsActive();
  const active = appActive && visible;
  const searching = headerMode === "search";
  const inboxPage = useDmPages(dmsEnabled && chatClient ? dmClient : undefined, ownerId, active, "inbox");
  const searchChats = Boolean(chatClient) && searching && Boolean(query.trim());
  useEffect(() => {
    if (!searching || !visible) setQuery("");
  }, [searching, visible]);

  return (
    <View style={styles.page}>
      {searching && (
        <View style={styles.searchBar}>
          <NeumorphicWell borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
          <Ionicons name="search-outline" size={17} color={ui.secondaryIcon} />
          <TextInput autoFocus accessibilityLabel={chatClient ? "搜索会话" : "搜索通知"}
            placeholder={chatClient ? "搜索会话、成员或聊天记录" : "搜索通知"}
            placeholderTextColor={ui.placeholder} value={query} onChangeText={setQuery}
            returnKeyType="search" autoCapitalize="none" autoCorrect={false} style={styles.searchInput} />
          {!!query && <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" onPress={() => setQuery("")} hitSlop={8}>
            <Ionicons name="close-circle" size={17} color={ui.secondaryIcon} />
          </Pressable>}
        </View>
      )}
      <View style={styles.listViewport}>
        {chatClient ? (
          <>
            <View style={[styles.listViewport, searchChats && styles.hiddenPane]}>
              <ConversationList inboxPage={inboxPage} client={chatClient} dmClient={dmClient} dmsEnabled={dmsEnabled} ownerId={ownerId} draftStore={draftStore}
                readReceipts={readReceipts} pendingDmReads={pendingDmReads}
                active={active && !searchChats} onChat={onChat} onDmThread={onDmThread} onOpenSupport={onOpenSupport}
                supportUnread={supportUnread} onOpenCompanionProfile={onOpenCompanionProfile} onBringCompanion={onBringCompanion}
                inbox={inbox} onPreferences={onPreferences} onRead={onRead} />
            </View>
            {searchChats && <GlobalChatSearch chats={inbox.items} dms={inboxPage.items} onDmThread={onDmThread}
              dmFailure={inboxPage.failed} retryDms={inboxPage.refresh}
              moreDms={inboxPage.next ? inboxPage.more : undefined} loadingDms={inboxPage.initializing || inboxPage.busy}
              error={inbox.error} onRefresh={() => void inbox.refresh(true)}
              client={chatClient} query={query} onChat={onChat} onOpenSupport={onOpenSupport} />}
          </>
        ) : (
          <UnifiedNotices api={api} viewer={viewer} active={appActive} visible={visible} query={query}
            companions={companions} onCommunity={onCommunityTarget} onLife={onLife} onRead={onRead} onOptimisticRead={onOptimisticRead} />
        )}
        <ProgressiveBlurEdge edge="top" height={22} />
      </View>
      {chatClient && <StartChatSheet visible={visible && headerMode === "start"} onClose={onCloseHeaderMode}
        companions={companions} chats={inbox.items} client={api.community} viewer={viewer}
        onChat={onChat} onStartChat={onStartChat} onCreateGroup={onCreateGroup}
        onFriend={id => onCommunityTarget({ type: "profile", id })} />}
    </View>
  );
}

type OpenSwipeRow = { id: string; close: () => void };

function ConversationList({ client, inboxPage, dmClient, dmsEnabled, ownerId, draftStore, readReceipts, pendingDmReads, active, onChat, onDmThread, onOpenCompanionProfile, onBringCompanion, onOpenSupport, supportUnread,
  inbox, onPreferences, onRead }: {
  client: ChatClient;
  inboxPage: ReturnType<typeof useDmPages>;
  dmClient?: DmClient;
  dmsEnabled: boolean;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  readReceipts?: ReadReceiptStore;
  pendingDmReads?: ReadonlyMap<string, PendingReadReceipt>;
  active: boolean;
  onChat: (chat: Chat) => void;
  onDmThread?: (conversationId: string) => void;
  onOpenCompanionProfile?: (companionId: string, chatId?: string) => void;
  onBringCompanion?: () => void;
  onOpenSupport?: () => void;
  supportUnread: number;
  inbox: ConversationInbox;
  onPreferences: (prefs: ChatPreferenceMap) => void;
  onRead: () => void;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const styles = useThemedStyles(createStyles);
  const { items, error, refreshing, refresh, forget } = inbox;
  const requestsPage = useDmPages(dmsEnabled ? dmClient : undefined, ownerId, active, "requests");
  const connectionIssue = useConnectionIssue();
  const dmInbox = useMemo(
    () => (pendingDmReads?.size ? applyPendingReadToDms(inboxPage.items, pendingDmReads) : inboxPage.items),
    [inboxPage.items, pendingDmReads],
  );
  const initializing = (!items && !error) || inboxPage.initializing || requestsPage.initializing;
  const dmRequests = useMemo(() => {
    const accepted = new Set(dmInbox.map(row => row.id));
    return splitPendingDmRequests(requestsPage.items).filter(row => !accepted.has(row.id));
  }, [dmInbox, requestsPage.items]);
  const [requestsExpanded, setRequestsExpanded] = useState(false);
  const [supportLatest, setSupportLatest] = useState<SupportMessage>();
  const support = onOpenSupport ? client.support : undefined;
  const { prefs, ready: prefsReady, failed: prefsReadFailed, busy: prefsBusy, retry: retryPrefs, update: writePrefs } = useChatPreferences(ownerId);
  const [readingChat, setReadingChat] = useState<string>();
  const readInFlight = useRef(false);
  const [menuChat, setMenuChat] = useState<Chat | null>(null);
  const [menuDm, setMenuDm] = useState<DmConversation | null>(null);
  const [menuSupport, setMenuSupport] = useState(false);
  const [deleteChat, setDeleteChat] = useState<Chat | null>(null);
  const [deleteDm, setDeleteDm] = useState<DmConversation | null>(null);
  const [hideSupportConfirm, setHideSupportConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletionPending = useRef(false);
  const [toast, setToast] = useState("");
  const swipeRow = useRef<OpenSwipeRow | undefined>(undefined);
  const listRef = useRef<FlatList<MixedMessageRow>>(null);
  const [listScrollEnabled, setListScrollEnabled] = useState(true);
  const [draftRevision, bumpDraftRevision] = useState(0);
  const setSwipeLock = useCallback((locked: boolean) => {
    // Locks without waiting for a render; react-native-web's list has no such method.
    if (Platform.OS !== "web") listRef.current?.setNativeProps({ scrollEnabled: !locked });
    setListScrollEnabled(!locked);
  }, []);
  const closeSwipe = useCallback((except?: string) => {
    const open = swipeRow.current;
    if (open && open.id !== except) {
      swipeRow.current = undefined;
      open.close();
    }
  }, []);

  const ownSwipe = useCallback((row: OpenSwipeRow) => {
    closeSwipe(row.id);
    swipeRow.current = row;
  }, [closeSwipe]);

  const releaseSwipe = useCallback((id: string) => {
    if (swipeRow.current?.id === id) swipeRow.current = undefined;
  }, []);

  useEffect(() => { if (!active) closeSwipe(); }, [active, closeSwipe]);
  useEffect(() => { if (prefsReady) onPreferences(prefs); }, [onPreferences, prefs, prefsReady]);

  async function confirmDelete() {
    if (deletionPending.current) return;
    if (deleteDm) {
      const dm = deleteDm;
      setDeleteDm(null);
      if (!ownerId || !dmClient || !readReceipts) return;
      await hideDm(dm, { client: dmClient, readReceipts,
        hide: (key, patch) => saveChatPreference(ownerId, key, patch).then(() => draftStore?.dmOutbox.clear(dm.id)) })
        .catch(() => setToast("会话设置未保存，请重试。"));
      onRead();
      return;
    }
    if (hideSupportConfirm) {
      deletionPending.current = true;
      setDeleting(true);
      try {
        // A row with something unread is always shown.
        if (supportUnread > 0) await client.readSupport?.(supportLatest?.id);
        updateChatPref(SUPPORT_PREFERENCE_KEY, { hiddenAt: supportLatest?.createdAt ?? new Date().toISOString(), pinned: false, unreadReminder: false });
        onRead();
      } catch {
        setToast("未能隐藏，联网后请重试。");
      } finally {
        deletionPending.current = false;
        setDeleting(false);
        setHideSupportConfirm(false);
      }
      return;
    }
    if (!deleteChat) return;
    const id = deleteChat.id;
    const companionId = deleteChat.direct ? deleteChat.members[0]?.companionId : undefined;
    deletionPending.current = true;
    setDeleting(true);
    try {
      await client.deleteChat(id);
      draftStore?.outbox.clear(id);
      void readReceipts?.remove("chat", id);
      forget(id);
      // Its reminders went with it: the phone must not ring for them.
      if (companionId) remindersChanged(companionId);
      setDeleteChat(null);
      onRead();
    } catch (error) {
      setDeleteChat(null);
      setToast(safeClientMessage(error).title);
    } finally {
      deletionPending.current = false;
      setDeleting(false);
    }
  }

  useEffect(() => {
    if (!active || !draftStore?.subscribe) return;
    const refresh = () => bumpDraftRevision(value => value + 1);
    const drafts = draftStore.subscribe(refresh);
    const queue = draftStore.outbox.subscribe(refresh);
    const dmQueue = draftStore.dmOutbox.subscribe(refresh);
    refresh();
    return () => { drafts(); queue(); dmQueue(); };
  }, [active, draftStore]);

  function updateChatPref(id: string, patch: ChatLocalPreference) {
    void writePrefs(id, patch).catch(() => setToast("会话设置未保存，请重试。"));
  }

  async function toggleUnread(chat: Chat) {
    if (readInFlight.current) return;
    const reminder = prefs[chat.id]?.unreadReminder === true;
    if (!chat.unreadCount) {
      updateChatPref(chat.id, { unreadReminder: !reminder });
      return;
    }
    const target = chatReadTarget(chat, chat.lastMessage ?? undefined);
    if (!client.markRead || !target) {
      setToast("暂时无法标为已读，请打开会话查看。");
      return;
    }
    readInFlight.current = true;
    setReadingChat(chat.id);
    try {
      await client.markRead(chat.id, target);
      void readReceipts?.clearIfCovered("chat", chat.id, chat.lastMessage?.sentAt, target);
      onRead();
      void refresh();
      if (reminder) await writePrefs(chat.id, { unreadReminder: false });
    } catch (failure) {
      const status = (failure as { status?: unknown } | null)?.status;
      if (readReceipts && typeof status !== "number") {
        await readReceipts.record({ kind: "chat", conversationId: chat.id, messageId: target, sentAt: chat.lastMessage?.sentAt });
        if (reminder) await writePrefs(chat.id, { unreadReminder: false });
        onRead();
      } else {
        setToast("未能完成标为已读，请重试。");
      }
    } finally {
      readInFlight.current = false;
      setReadingChat(undefined);
    }
  }

  async function toggleDmUnread(dm: DmConversation) {
    if (readInFlight.current) return;
    const prefKey = dmPreferenceKey(dm.id);
    const reminder = prefs[prefKey]?.unreadReminder === true;
    if (!dm.unread) {
      updateChatPref(prefKey, { unreadReminder: !reminder });
      return;
    }
    const target = dm.lastMessage?.id;
    if (!dmClient?.markRead || !target) {
      setToast("暂时无法标为已读，请打开会话查看。");
      return;
    }
    readInFlight.current = true;
    setReadingChat(prefKey);
    try {
      await dmClient.markRead(dm.id, target);
      void readReceipts?.clearIfCovered("dm", dm.id, dm.lastMessage?.sentAt, target);
      onRead();
      void inboxPage.refresh();
      if (reminder) await writePrefs(prefKey, { unreadReminder: false });
    } catch (failure) {
      const status = (failure as { status?: unknown } | null)?.status;
      if (readReceipts && typeof status !== "number") {
        await readReceipts.record({ kind: "dm", conversationId: dm.id, messageId: target, sentAt: dm.lastMessage?.sentAt });
        if (reminder) await writePrefs(prefKey, { unreadReminder: false });
        onRead();
      } else {
        setToast("未能完成标为已读，请重试。");
      }
    } finally {
      readInFlight.current = false;
      setReadingChat(undefined);
    }
  }

  async function toggleSupportUnread() {
    if (readInFlight.current) return;
    const reminder = prefs[SUPPORT_PREFERENCE_KEY]?.unreadReminder === true;
    if (supportUnread <= 0) {
      updateChatPref(SUPPORT_PREFERENCE_KEY, { unreadReminder: !reminder });
      return;
    }
    if (!client.readSupport) {
      setToast("暂时无法标为已读，请打开会话查看。");
      return;
    }
    readInFlight.current = true;
    setReadingChat(SUPPORT_PREFERENCE_KEY);
    try {
      await client.readSupport(supportLatest?.id);
      onRead();
      if (reminder) await writePrefs(SUPPORT_PREFERENCE_KEY, { unreadReminder: false });
    } catch {
      setToast("未能标为已读，联网后请重试。");
    } finally {
      readInFlight.current = false;
      setReadingChat(undefined);
    }
  }

  useEffect(() => {
    if (!active || !support) return;
    let current = true;
    void support().then(page => { if (current) setSupportLatest(page.items[0]); })
      .catch(() => { /* The official row still opens the conversation for retry. */ });
    return () => { current = false; };
  }, [active, support, supportUnread, refreshing]);



  const visibleChats = useMemo(
    () => (items ? sortPinnedChats(items, prefs) : undefined),
    [items, prefs],
  );
  const supportIndex = useMemo(
    () => onOpenSupport ? officialConversationIndex(visibleChats ?? [], supportLatest, id => prefs[id]?.pinned === true) : undefined,
    [onOpenSupport, visibleChats, supportLatest, prefs],
  );
  const rows: MixedMessageRow[] = useMemo(
    () => mergeMixedInboxRows(
      visibleChats ?? [],
      dmsEnabled ? dmInbox : [],
      prefs,
      supportIndex,
      draftStore
        ? (kind, id) => {
            if (kind === "chat") return draftStore.outbox.latestAt(id);
            const dmRows = draftStore.dmOutbox.list(id);
            let latestIso: string | undefined;
            let latestMs = -Infinity;
            for (const item of dmRows) {
              const ms = Date.parse(item.createdAt);
              if (Number.isFinite(ms) && ms > latestMs) {
                latestMs = ms;
                latestIso = item.createdAt;
              }
            }
            return latestIso;
          }
        : undefined,
      { latestAt: supportLatest?.createdAt, unread: supportUnread },
    ),
    [visibleChats, dmsEnabled, dmInbox, prefs, supportIndex, supportLatest?.createdAt, supportUnread, draftStore, draftRevision],
  );
  const menuTitle = menuChat
    ? menuChat.title ?? (menuChat.members.map(member => member.displayName).join("、") || "会话")
    : "";
  const menuPref = menuChat ? prefs[menuChat.id] : undefined;
  const currentMenuChat = menuChat && (items?.find(item => item.id === menuChat.id) ?? menuChat);
  const menuUnread = Boolean(currentMenuChat?.unreadCount || menuPref?.unreadReminder);

  return (
    <View style={styles.listViewport}>
      <FlatList
        data={rows}
        ref={listRef}
        scrollEnabled={listScrollEnabled}
        keyExtractor={row => row.kind === "support" ? "official-support" : row.kind === "dm" ? "dm:" + row.dm.id : "chat:" + row.chat.id}
        initialNumToRender={12}
        windowSize={7}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => closeSwipe()}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={ui.accent}
          onRefresh={() => { closeSwipe(); void refresh(true); void inboxPage.refresh(); void requestsPage.refresh(); }} />}
        ListHeaderComponent={<>
        {(dmRequests.length > 0 || !!requestsPage.next) && (
          <View style={styles.requestBannerWrap}>
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              accessibilityState={{ expanded: requestsExpanded }}
              onPress={() => setRequestsExpanded(v => !v)}
              style={styles.requestBannerBtn}
              contentStyle={styles.requestBannerInner}
            >
              <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
              <View style={styles.requestBannerLeft}>
                <Ionicons name="mail-unread-outline" size={17} color={ui.accentInk} />
                <Text style={styles.requestBannerTitle}>陌生人消息（{dmRequests.length}{requestsPage.next ? "+" : ""}）</Text>
              </View>
              <Ionicons name={requestsExpanded ? "chevron-up" : "chevron-down"} size={16} color={ui.muted} />
            </PressableScale>
            {requestsExpanded && (
              <View style={styles.requestExpandedList}>
                {dmRequests.map(req => {
                  const lastText = req.lastMessage?.body ? decodeRecord(req.lastMessage.body)?.title ?? stripChatToolMarkup(req.lastMessage.body).replace(/\s+/g, " ") : "发送了一条消息请求";
                  return (
                    <PressableScale
                      key={req.id}
                      haptic="selection"
                      accessibilityRole="button"
                      onPress={() => onDmThread?.(req.id)}
                      style={styles.chatCard}
                      contentStyle={styles.chatRow}
                    >
                      <View style={styles.avatarWrap}>
                        <StableAvatar entityId={req.other.id} name={req.other.displayName} role="owner" uri={req.other.avatar} size={40} />
                        {req.unread > 0 && <View style={styles.unreadDot} />}
                      </View>
                      <View style={styles.chatMain}>
                        <View style={styles.chatHeaderRow}>
                          <Text style={styles.chatTitle} numberOfLines={1}>{req.other.displayName}</Text>
                          {req.lastMessage && <Text style={styles.chatTime}>{formatShortTime(req.lastMessage.sentAt)}</Text>}
                        </View>
                        <Text style={styles.chatPreview} numberOfLines={1}>{lastText}</Text>
                      </View>
                    </PressableScale>
                  );
                })}
                {!!requestsPage.next && <Button label="更多请求" disabled={requestsPage.busy} onPress={() => void requestsPage.more()} />}
              </View>
            )}
          </View>
        )}
        {!initializing && (error || inboxPage.failed || requestsPage.failed) && !items?.length && !dmInbox.length && !dmRequests.length &&
          <GlassEmptyState icon="cloud-offline-outline" title={connectionIssue ? "本机暂无会话记录" : "暂时无法更新会话"} actionLabel="重试"
            onAction={() => { void refresh(true); void inboxPage.refresh(); void requestsPage.refresh(); }} compact />}
        {initializing && !items?.length && !dmInbox.length && !dmRequests.length && <DewdropLoader size="sm" label="正在读取会话" />}

        </>}
        renderItem={({ item: row }) => {
              if (row.kind === "support") {
                const supportPref = prefs[SUPPORT_PREFERENCE_KEY];
                const supportPinned = supportPref?.pinned === true;
                const supportMuted = supportPref?.muted === true;
                const supportManualUnread = supportPref?.unreadReminder === true;
                const supportHasUnread = supportUnread > 0;
                const supportReadLabel = supportHasUnread || supportManualUnread ? "标为已读" : "标为未读";
                const openSupportMenu = () => { closeSwipe(); Keyboard.dismiss(); setMenuSupport(true); };
                const requestHideSupport = () => { closeSwipe(); Keyboard.dismiss(); setHideSupportConfirm(true); };
                return (
                  <ConversationSwipeRow
                    key="official-support"
                    glassTint={glassTint}
                    readLabel={supportReadLabel}
                    readDisabled={!prefsReady || prefsBusy || !!readingChat}
                    onToggleUnread={() => void toggleSupportUnread()}
                    onMore={openSupportMenu}
                    onDelete={requestHideSupport}
                    id={SUPPORT_PREFERENCE_KEY}
                    ownSwipe={ownSwipe}
                    releaseSwipe={releaseSwipe}
                    closeOther={closeSwipe}
                    onSwipeLockChange={setSwipeLock}
                  >
                    <View style={[styles.chatCard, supportPinned && styles.chatRowPinned]}>
                      <PressableScale
                        haptic="selection"
                        accessibilityRole="button"
                        accessibilityLabel={unreadLabel(`打开官方对话${supportManualUnread ? "，已标为未读" : ""}`, supportUnread)}
                        accessibilityActions={[{ name: "menu", label: "会话设置" }, { name: "delete", label: "隐藏会话" }]}
                        onAccessibilityAction={({ nativeEvent }) => {
                          if (nativeEvent.actionName === "menu") openSupportMenu();
                          if (nativeEvent.actionName === "delete") requestHideSupport();
                        }}
                        onPress={() => { closeSwipe(); onOpenSupport?.(); }}
                        onLongPress={openSupportMenu}
                        delayLongPress={320}
                        style={styles.chatRowBtn}
                        contentStyle={styles.chatRow}
                      >
                        <View style={styles.avatarWrap}>
                          <View style={styles.officialAvatar}><Ionicons name="shield-checkmark" size={22} color={ui.accentInk} /></View>
                          {supportHasUnread && !supportMuted
                            ? <UnreadCountBadge count={supportUnread} style={styles.avatarBadge} />
                            : (supportHasUnread || supportManualUnread) && <View style={[styles.unreadDot, supportMuted && styles.unreadDotMuted]} />}
                        </View>
                        <View style={styles.chatMain}>
                          <View style={styles.chatHeaderRow}>
                            <View style={styles.chatTitleWrap}>
                              {supportPinned && (
                                <Ionicons name="pin-outline" size={13} color={ui.accentInk} accessibilityLabel="已置顶" style={styles.pinIcon} />
                              )}
                              <Text style={styles.chatTitle}>官方</Text>
                              <Text style={styles.officialBadge}>平台官方</Text>
                            </View>
                            {supportLatest && <Text style={styles.chatTime}>{formatShortTime(supportLatest.createdAt)}</Text>}
                          </View>
                          <View style={styles.chatFooterRow}>
                            <Text style={styles.chatPreview} numberOfLines={1}>{supportLatest?.body ?? "人工客服、系统通知与公告"}</Text>
                            <View style={styles.chatFooterRight}>
                              {supportMuted && (
                                <Ionicons name="notifications-off-outline" size={14} color={ui.muted} accessibilityLabel="已免打扰" />
                              )}
                            </View>
                          </View>
                        </View>
                      </PressableScale>
                    </View>
                  </ConversationSwipeRow>
                );
              }
              if (row.kind === "dm") {
                const dm = row.dm;
                const dmPrefKey = dmPreferenceKey(dm.id);
                const dmPref = prefs[dmPrefKey];
                const dmPinned = dmPref?.pinned === true;
                const dmMuted = dmPref?.muted === true;
                const dmManualUnread = dmPref?.unreadReminder === true;
                const dmLocalRows = draftStore?.dmOutbox.list(dm.id) ?? [];
                const dmFailed = dmLocalRows.some(item => item.state === "failed");
                const dmSending = !dmFailed && dmLocalRows.length > 0;
                const dmLatestAt = dmLocalRows.reduce<string | undefined>((latest, item) => {
                  const ms = Date.parse(item.createdAt);
                  const latestMs = latest ? Date.parse(latest) : -Infinity;
                  return Number.isFinite(ms) && ms > latestMs ? item.createdAt : latest;
                }, undefined);
                const effectiveDmTime = effectiveConversationTime(dm.lastMessage?.sentAt, dmLatestAt);
                const dmTimeStr = formatShortTime(effectiveDmTime);
                const lastText = dmConversationSummary(dm.lastMessage);
                const dmDraft = draftStore?.read(chatDraftKey(ownerId, { dmId: dm.id })).text.replace(/\s+/g, " ").trim();
                const dmUnread = dm.unread ?? 0;
                const dmHasUnread = dmUnread > 0;
                const dmReadLabel = dmHasUnread || dmManualUnread ? "标为已读" : "标为未读";
                const openDmMenu = () => { closeSwipe(); Keyboard.dismiss(); setMenuDm(dm); };
                const requestDeleteDm = () => { closeSwipe(); Keyboard.dismiss(); setDeleteDm(dm); };
                return (
                  <ConversationSwipeRow
                    key={"dm:" + dm.id}
                    glassTint={glassTint}
                    readLabel={dmReadLabel}
                    readDisabled={!prefsReady || prefsBusy || !!readingChat}
                    onToggleUnread={() => void toggleDmUnread(dm)}
                    onMore={openDmMenu}
                    onDelete={requestDeleteDm}
                    id={dmPrefKey}
                    ownSwipe={ownSwipe}
                    releaseSwipe={releaseSwipe}
                    closeOther={closeSwipe}
                    onSwipeLockChange={setSwipeLock}
                  >
                    <View style={[styles.chatCard, dmPinned && styles.chatRowPinned]}>
                      <PressableScale
                        haptic="selection"
                        accessibilityRole="button"
                        accessibilityLabel={unreadLabel(`${dm.other.displayName}${dmManualUnread ? "，已标为未读" : ""}`, dmUnread)}
                        accessibilityActions={[{ name: "menu", label: "会话设置" }, { name: "delete", label: "删除会话" }]}
                        onAccessibilityAction={({ nativeEvent }) => {
                          if (nativeEvent.actionName === "menu") openDmMenu();
                          if (nativeEvent.actionName === "delete") requestDeleteDm();
                        }}
                        onPress={() => { closeSwipe(); onDmThread?.(dm.id); }}
                        onLongPress={openDmMenu}
                        delayLongPress={320}
                        style={styles.chatRowBtn}
                        contentStyle={styles.chatRow}
                      >
                        <View style={styles.avatarWrap}>
                          <StableAvatar entityId={dm.other.id} name={dm.other.displayName} role="owner" uri={dm.other.avatar} size={46} />
                          {dmHasUnread && !dmMuted
                            ? <UnreadCountBadge count={dmUnread} style={styles.avatarBadge} />
                            : (dmHasUnread || dmManualUnread) && <View style={[styles.unreadDot, dmMuted && styles.unreadDotMuted]} />}
                        </View>
                        <View style={styles.chatMain}>
                          <View style={styles.chatHeaderRow}>
                            <View style={styles.chatTitleWrap}>
                              {dmPinned && (
                                <Ionicons name="pin-outline" size={13} color={ui.accentInk} accessibilityLabel="已置顶" style={styles.pinIcon} />
                              )}
                              <Text style={styles.chatTitle} numberOfLines={1}>{dm.other.displayName}</Text>
                              <Text style={styles.userBadge}>用户</Text>
                            </View>
                            {!!dmTimeStr && <Text style={styles.chatTime}>{dmTimeStr}</Text>}
                          </View>
                          <View style={styles.chatFooterRow}>
                            {dmFailed || dmSending ? (
                              <Text style={styles.chatPreview} numberOfLines={1}>
                                <Text style={styles.draftTag}>[{dmFailed ? "发送失败" : "发送中"}] </Text>
                                {dmDraft ? "另有草稿" : dmFailed ? "打开会话重试" : ""}
                              </Text>
                            ) : dmDraft ? (
                              <Text style={styles.chatPreview} numberOfLines={1}>
                                <Text style={styles.draftTag}>[草稿] </Text>
                                {dmDraft}
                              </Text>
                            ) : (
                              <Text style={styles.chatPreview} numberOfLines={1}>{lastText}</Text>
                            )}
                            <View style={styles.chatFooterRight}>
                              {dmFailed && (
                                <Ionicons
                                  name="alert-circle"
                                  size={15}
                                  color={ui.danger}
                                  style={styles.failedStatusIcon}
                                  accessibilityLabel="存在发送失败的消息"
                                />
                              )}
                              {dmMuted && (
                                <Ionicons
                                  name="notifications-off-outline"
                                  size={14}
                                  color={ui.muted}
                                  accessibilityLabel="已免打扰"
                                />
                              )}
                            </View>
                          </View>
                        </View>
                      </PressableScale>
                    </View>
                  </ConversationSwipeRow>
                );
              }
              const chat = row.chat;
              const title = chat.title ?? (chat.members.map(member => member.displayName).join("、") || "会话");
              const last = chat.lastMessage;
              const deliveryStatus = draftStore?.outbox.status(chat.id);
              const draft = draftStore?.readByChatId(ownerId, chat.id);
              const draftPreviewText = draft ? draft.text.replace(/\s+/g, " ").trim() : "";
              const hasDraft = Boolean(draft && (draftPreviewText !== "" || draft.mentions.length > 0));
              const fallbackPreview = conversationSummary(last);
              const localAt = draftStore?.outbox.latestAt(chat.id);
              const timeStr = formatShortTime(effectiveConversationTime(last?.sentAt ?? chat.activeAt, localAt));
              const pref = prefs[chat.id];
              const isPinned = pref?.pinned === true;
              const isMuted = pref?.muted === true;
              const hasUnread = Boolean(chat.unreadCount && chat.unreadCount > 0);
              const manualUnread = pref?.unreadReminder === true;
              const readLabel = hasUnread || manualUnread ? "标为已读" : "标为未读";
              const member = chat.direct ? chat.members[0] : undefined;
              const openChat = () => { closeSwipe(); onChat(chat); };
              const openMenu = () => { closeSwipe(); Keyboard.dismiss(); setMenuChat(chat); };
              const requestDelete = () => { closeSwipe(); Keyboard.dismiss(); setDeleteChat(chat); };
              const openProfile = member && onOpenCompanionProfile
                ? () => { closeSwipe(); onOpenCompanionProfile(member.companionId, chat.id); }
                : undefined;
              return (
                <ConversationSwipeRow
                  key={chat.id}
                  glassTint={glassTint}
                  readLabel={readLabel}
                  readDisabled={!prefsReady || prefsBusy || !!readingChat}
                  onToggleUnread={() => void toggleUnread(chat)}
                  onMore={openMenu}
                  id={chat.id}
                  ownSwipe={ownSwipe}
                  releaseSwipe={releaseSwipe}
                  closeOther={closeSwipe}
                  onSwipeLockChange={setSwipeLock}
                  onDelete={requestDelete}
                >
                  <View style={[styles.chatCard, styles.threadRow, isPinned && styles.chatRowPinned]}>
                    <Pressable
                      accessible={!!openProfile}
                      accessibilityRole="button"
                      accessibilityLabel={openProfile ? `查看 ${title} 的主页` : `打开 ${title} 的会话`}
                      onPress={openProfile ?? openChat}
                      onLongPress={openMenu}
                      delayLongPress={320}
                      style={styles.threadAvatar}
                    >
                      <View style={styles.avatarWrap}>
                        <StableAvatar entityId={member?.companionId ?? chat.id} name={title} role="companion" uri={member?.avatar} size={46} />
                        {hasUnread && !isMuted
                          ? <UnreadCountBadge count={chat.unreadCount ?? 0} style={styles.avatarBadge} />
                          : (hasUnread || manualUnread) && <View style={[styles.unreadDot, isMuted && styles.unreadDotMuted]} />}
                      </View>
                    </Pressable>
                    <PressableScale
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityLabel={unreadLabel(`打开 ${title} 的会话${manualUnread ? "，已标为未读" : ""}`, chat.unreadCount ?? 0)}
                      accessibilityActions={[{ name: "menu", label: "会话设置" }, { name: "delete", label: "删除会话" }]}
                      onAccessibilityAction={({ nativeEvent }) => {
                        if (nativeEvent.actionName === "menu") openMenu();
                        if (nativeEvent.actionName === "delete") requestDelete();
                      }}
                      onPress={openChat}
                      onLongPress={openMenu}
                      delayLongPress={320}
                      style={styles.threadButton}
                      contentStyle={styles.threadContent}
                    >
                      <View style={styles.chatMain}>
                        <View style={styles.chatHeaderRow}>
                          <View style={styles.chatTitleWrap}>
                            {isPinned && (
                              <Ionicons
                                name="pin-outline"
                                size={13}
                                color={ui.accentInk}
                                accessibilityLabel="已置顶"
                                style={styles.pinIcon}
                              />
                            )}
                            <Text style={styles.chatTitle} numberOfLines={1}>
                              {title}{chat.direct ? "" : " · 群聊"}
                            </Text>
                          </View>
                          {!!timeStr && <Text style={styles.chatTime}>{timeStr}</Text>}
                        </View>
                        <View style={styles.chatFooterRow}>
                          {deliveryStatus ? (
                            <Text style={styles.chatPreview} numberOfLines={1}>
                              <Text style={styles.draftTag}>[{deliveryStatus}] </Text>
                              {hasDraft ? "另有草稿" : deliveryStatus === "发送失败" ? "打开会话重试" : ""}
                            </Text>
                          ) : hasDraft ? (
                            <Text style={styles.chatPreview} numberOfLines={1}>
                              <Text style={styles.draftTag}>[草稿] </Text>
                              {draftPreviewText || "已提及成员"}
                            </Text>
                          ) : (
                            <Text style={styles.chatPreview} numberOfLines={1}>{fallbackPreview}</Text>
                          )}
                          <View style={styles.chatFooterRight}>
                            {deliveryStatus === "发送失败" && (
                              <Ionicons
                                name="alert-circle"
                                size={15}
                                color={ui.danger}
                                style={styles.failedStatusIcon}
                                accessibilityLabel="存在发送失败的消息"
                              />
                            )}
                            {isMuted && (
                              <Ionicons
                                name="notifications-off-outline"
                                size={14}
                                color={ui.muted}
                                accessibilityLabel="已免打扰"
                              />
                            )}
                          </View>
                        </View>
                      </View>
                    </PressableScale>
                  </View>
                </ConversationSwipeRow>
              );
        }}
        ListFooterComponent={<>
          <View style={styles.footerActions}>
          {!initializing && !error && !dmRequests.length && !inboxPage.failed && !requestsPage.failed && rows.every(row => row.kind === "support") && <>
            <GlassEmptyState icon="chatbubbles-outline" title="还没有会话" subtitle={onBringCompanion && "把 TA 带过来，就能在这里聊天。"} compact />
            {onBringCompanion && <Button label="带 TA 过来" primary onPress={onBringCompanion} />}
          </>}
          {!connectionIssue && (inboxPage.failed || requestsPage.failed) && (!!items?.length || dmInbox.length > 0 || dmRequests.length > 0) &&
            <Button label="重试更新私信" onPress={() => { void inboxPage.refresh(); void requestsPage.refresh(); }} />}
          {!!inboxPage.next && <Button label="更早的私信" disabled={inboxPage.busy} onPress={() => void inboxPage.more()} />}
          </View>
          <Pressable accessible={false} style={styles.listSpacer} onPress={() => closeSwipe()} />
        </>}
        ListFooterComponentStyle={{ flexGrow: 1 }}
      />
      <BottomSheet
        visible={menuChat !== null}
        title={menuTitle}
        onClose={() => setMenuChat(null)}
      >
        {dismiss => <>
        {menuChat && !prefsReady && (
          prefsReadFailed
            ? <Button label="重新加载会话偏好" onPress={retryPrefs} />
            : <Text style={styles.menuFootnote}>{ownerId ? "正在读取会话偏好…" : "当前账号无法保存会话偏好。"}</Text>
        )}
        {menuChat && prefsReady && (
          <View style={styles.menuList}>
            <GlassActionGroups main={[
              { key: "unread", label: menuUnread ? "标为已读" : "标为未读", icon: menuUnread ? "mail-open-outline" : "mail-unread-outline",
                disabled: prefsBusy || !!readingChat, onPress: () => {
                  if (currentMenuChat) void toggleUnread(currentMenuChat);
                  setMenuChat(null);
                } },
              { key: "pin", label: menuPref?.pinned ? "取消置顶" : "置顶会话", icon: "pin-outline",
                disabled: prefsBusy, onPress: () => {
                  updateChatPref(menuChat.id, { pinned: !menuPref?.pinned });
                  setMenuChat(null);
                } },
              { key: "mute", label: menuPref?.muted ? "取消免打扰" : "设为免打扰",
                icon: menuPref?.muted ? "notifications-off-outline" : "notifications-outline",
                disabled: prefsBusy, onPress: () => {
                  updateChatPref(menuChat.id, { muted: !menuPref?.muted });
                  setMenuChat(null);
                } },
            ]} danger={[{ key: "delete", label: "删除会话", icon: "trash-outline", onPress: () => dismiss(() => setDeleteChat(menuChat)) }]} />
            <Text style={styles.menuFootnote}>设置仅保存在当前设备。免打扰会收起新消息横幅并淡化未读提示。</Text>
          </View>
        )}
        </>}
      </BottomSheet>

      <BottomSheet
        visible={menuDm !== null}
        title={menuDm?.other.displayName ?? ""}
        onClose={() => setMenuDm(null)}
      >
        {dismiss => <>
        {menuDm && !prefsReady && (
          prefsReadFailed
            ? <Button label="重新加载会话偏好" onPress={retryPrefs} />
            : <Text style={styles.menuFootnote}>{ownerId ? "正在读取会话偏好…" : "当前账号无法保存会话偏好。"}</Text>
        )}
        {menuDm && prefsReady && (() => {
          const currentDm = dmInbox.find(item => item.id === menuDm.id) ?? menuDm;
          const dmPrefKey = dmPreferenceKey(menuDm.id);
          const dmMenuPref = prefs[dmPrefKey];
          const dmMenuUnread = Boolean(currentDm.unread || dmMenuPref?.unreadReminder);
          return (
            <View style={styles.menuList}>
              <GlassActionGroups main={[
                { key: "unread", label: dmMenuUnread ? "标为已读" : "标为未读", icon: dmMenuUnread ? "mail-open-outline" : "mail-unread-outline",
                  disabled: prefsBusy || !!readingChat, onPress: () => {
                    void toggleDmUnread(currentDm);
                    setMenuDm(null);
                  } },
                { key: "pin", label: dmMenuPref?.pinned ? "取消置顶" : "置顶会话", icon: "pin-outline",
                  disabled: prefsBusy, onPress: () => {
                    updateChatPref(dmPrefKey, { pinned: !dmMenuPref?.pinned });
                    setMenuDm(null);
                  } },
                { key: "mute", label: dmMenuPref?.muted ? "取消免打扰" : "设为免打扰",
                  icon: dmMenuPref?.muted ? "notifications-off-outline" : "notifications-outline",
                  disabled: prefsBusy, onPress: () => {
                    updateChatPref(dmPrefKey, { muted: !dmMenuPref?.muted });
                    setMenuDm(null);
                  } },
              ]} danger={[{ key: "delete", label: "删除会话", icon: "trash-outline", onPress: () => dismiss(() => setDeleteDm(currentDm)) }]} />
              <Text style={styles.menuFootnote}>设置仅保存在当前设备。免打扰会淡化未读提示，标为未读会在打开私信后自动清除。</Text>
            </View>
          );
        })()}
        </>}
      </BottomSheet>

      <BottomSheet
        visible={menuSupport}
        title="官方"
        onClose={() => setMenuSupport(false)}
      >
        {dismiss => <>
        {menuSupport && !prefsReady && (
          prefsReadFailed
            ? <Button label="重新加载会话偏好" onPress={retryPrefs} />
            : <Text style={styles.menuFootnote}>{ownerId ? "正在读取会话偏好…" : "当前账号无法保存会话偏好。"}</Text>
        )}
        {menuSupport && prefsReady && (() => {
          const supportMenuPref = prefs[SUPPORT_PREFERENCE_KEY];
          const supportMenuUnread = Boolean(supportUnread > 0 || supportMenuPref?.unreadReminder);
          return (
            <View style={styles.menuList}>
              <GlassActionGroups main={[
                { key: "unread", label: supportMenuUnread ? "标为已读" : "标为未读", icon: supportMenuUnread ? "mail-open-outline" : "mail-unread-outline",
                  disabled: prefsBusy || !!readingChat, onPress: () => {
                    void toggleSupportUnread();
                    setMenuSupport(false);
                  } },
                { key: "pin", label: supportMenuPref?.pinned ? "取消置顶" : "置顶会话", icon: "pin-outline",
                  disabled: prefsBusy, onPress: () => {
                    updateChatPref(SUPPORT_PREFERENCE_KEY, { pinned: !supportMenuPref?.pinned });
                    setMenuSupport(false);
                  } },
                { key: "mute", label: supportMenuPref?.muted ? "取消免打扰" : "设为免打扰",
                  icon: supportMenuPref?.muted ? "notifications-off-outline" : "notifications-outline",
                  disabled: prefsBusy, onPress: () => {
                    updateChatPref(SUPPORT_PREFERENCE_KEY, { muted: !supportMenuPref?.muted });
                    setMenuSupport(false);
                  } },
              ]} danger={[{ key: "hide", label: "隐藏会话", icon: "eye-off-outline", onPress: () => dismiss(() => setHideSupportConfirm(true)) }]} />
              <Text style={styles.menuFootnote}>设置仅保存在当前设备。免打扰会淡化未读提示。</Text>
            </View>
          );
        })()}
        </>}
      </BottomSheet>

      <GlassConfirmSheet
        visible={deleteChat !== null || deleteDm !== null || hideSupportConfirm}
        busy={deleting}
        danger
        title={hideSupportConfirm ? "隐藏官方对话" : "删除会话"}
        message={deleteDm
          ? `将从本机消息列表移除这段私信；对方发来新消息后会重新显示。${draftStore?.dmOutbox.list(deleteDm.id).length ? "没发出去的消息会一起删掉。" : ""}`
          : hideSupportConfirm
            ? "将暂时从本机消息列表隐藏官方对话；收到新通知或从设置打开后会重新显示。"
            : deleteChatMessage(deleteChat?.direct === true)}
        confirmLabel={hideSupportConfirm ? "隐藏" : "删除"}
        onClose={() => { setDeleteChat(null); setDeleteDm(null); setHideSupportConfirm(false); }}
        onConfirm={() => void confirmDelete()}
      />
      <TopGlassToast message={toast || undefined} onHide={() => setToast("")} />
    </View>
  );
}

const SWIPE_WIDTH = 174;
const BACK_EDGE_WIDTH = 24;

function ConversationSwipeRow({ id, children, glassTint, readLabel, readDisabled, onToggleUnread, onMore, onDelete,
  ownSwipe, releaseSwipe, closeOther, onSwipeLockChange }: {
  id: string;
  children: ReactNode;
  glassTint: "light" | "dark";
  readLabel: string;
  readDisabled: boolean;
  onToggleUnread: () => void;
  onMore: () => void;
  onDelete?: () => void;
  ownSwipe: (row: OpenSwipeRow) => void;
  releaseSwipe: (id: string) => void;
  closeOther: (id: string) => void;
  onSwipeLockChange?: (locked: boolean) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const styles = useThemedStyles(createStyles);
  const swipeWidth = onDelete ? SWIPE_WIDTH : 118;
  const translateX = useRef(new Animated.Value(0)).current;
  const settledOpen = useRef(false);
  const drag = useRef<{ start: number; crossed: boolean } | null>(null);
  const lockCb = useRef(onSwipeLockChange);
  lockCb.current = onSwipeLockChange;
  const [exposed, setExposed] = useState(false);
  const [showActions, setShowActions] = useState(false);

  const snap = useCallback((open: boolean) => {
    drag.current = null;
    lockCb.current?.(false);
    settledOpen.current = open;
    setExposed(open);
    if (!open) releaseSwipe(id);
    const toValue = open ? -swipeWidth : 0;
    if (reducedMotion) {
      translateX.setValue(toValue);
      setShowActions(open);
    }
    else Animated.spring(translateX, {
      toValue, ...MOTION_SPRING.snappy, useNativeDriver: Platform.OS !== "web", isInteraction: false,
    }).start(({ finished }) => {
      if (finished && !open && !drag.current && !settledOpen.current) setShowActions(false);
    });
  }, [id, reducedMotion, releaseSwipe, swipeWidth, translateX]);

  useEffect(() => () => {
    if (drag.current) lockCb.current?.(false);
    releaseSwipe(id);
    translateX.stopAnimation();
  }, [id, releaseSwipe, translateX]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, moveX }) =>
      Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy) * 1.1
      && (dx < 0 || (settledOpen.current && moveX - dx > BACK_EDGE_WIDTH)),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: () => {
      const gesture = { start: settledOpen.current ? -swipeWidth : 0, crossed: false };
      drag.current = gesture;
      lockCb.current?.(true);
      setShowActions(true);
      ownSwipe({ id, close: () => snap(false) });
      translateX.stopAnimation(value => {
        if (drag.current === gesture) gesture.start = value;
      });
    },
    onPanResponderMove: (_, { dx }) => {
      const gesture = drag.current;
      if (!gesture) return;
      const value = -resistedDrag(-gesture.start - dx, swipeWidth);
      translateX.setValue(value);
      if (value <= -swipeWidth / 2 && !gesture.crossed) {
        gesture.crossed = true;
        if (!settledOpen.current) hapticImpactLight();
      }
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      const gesture = drag.current;
      lockCb.current?.(false);
      if (gesture) {
        const currentX = gesture.start + dx;
        const shouldOpen = settledOpen.current
          ? !(vx > 0.2 || dx > 24 || currentX > -swipeWidth * 0.65)
          : vx < -0.25 || currentX < -swipeWidth * 0.35;
        snap(shouldOpen);
      }
    },
    onPanResponderTerminate: () => {
      lockCb.current?.(false);
      if (drag.current) snap(settledOpen.current);
    },
  }), [id, ownSwipe, snap, swipeWidth, translateX]);

  const actionsOpacity = translateX.interpolate({ inputRange: [-swipeWidth, -16, 0], outputRange: [1, 0.35, 0], extrapolate: "clamp" });
  const actionsOffset = useMemo(() => Animated.add(translateX, swipeWidth), [swipeWidth, translateX]);
  const actions = [
    { label: readLabel, icon: "mail-outline" as const, onPress: onToggleUnread, disabled: readDisabled },
    { label: "更多", icon: "ellipsis-horizontal" as const, onPress: onMore },
    ...(onDelete ? [{ label: "删除", icon: "trash-outline" as const, onPress: onDelete, danger: true }] : []),
  ];
  return (
    <View style={styles.swipeContainer} onTouchStart={() => closeOther(id)}>
      {showActions && <Animated.View pointerEvents={exposed ? "auto" : "none"} accessibilityElementsHidden={!exposed}
        importantForAccessibility={exposed ? "auto" : "no-hide-descendants"}
        style={[styles.swipeActions, { opacity: actionsOpacity, transform: [{ translateX: actionsOffset }] }]}>
        {actions.map(action => (
          <PressableScale key={action.icon} haptic="selection" accessibilityRole="button" accessibilityLabel={action.label}
            disabled={"disabled" in action && action.disabled}
            onPress={() => { snap(false); action.onPress(); }} style={styles.swipeOrbWrap} contentStyle={styles.swipeOrbInner}>
            <LiquidGlassSurface glass blur={false} tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name={action.icon} size={16} color={"danger" in action ? ui.danger : ui.accentInk} />
            <Text style={[styles.swipeLabel, "danger" in action && styles.danger]} numberOfLines={1} adjustsFontSizeToFit>{action.label}</Text>
          </PressableScale>
        ))}
      </Animated.View>}
      <Animated.View style={{ transform: [{ translateX }] }} {...pan.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  listViewport: { flex: 1, position: "relative" },
  hiddenPane: { display: "none" },
  tabs: { flexDirection: "row", gap: 24, paddingHorizontal: CHROME.screenInset, alignItems: "center" },
  tab: { minHeight: 42, justifyContent: "center", alignItems: "center", minWidth: 48 },
  tabLabel: { flexDirection: "row", alignItems: "center", gap: 4 },
  tabText: { color: ui.muted, fontWeight: "600", fontSize: 15 },
  tabTextSelected: { color: ui.ink, fontWeight: "700" },
  underline: { position: "absolute", bottom: 3, height: 2, width: 22, borderRadius: RADIUS.pill, backgroundColor: ui.ink },
  tabUnreadDot: { position: "absolute", right: -9, top: 1, width: 6, height: 6, borderRadius: RADIUS.pill, backgroundColor: ui.danger },
  content: { flexGrow: 1, paddingTop: 4 },
  footerActions: { paddingHorizontal: CHROME.screenInset },
  listSpacer: { flexGrow: 1, minHeight: CHROME.scrollBottomClearance + 16 },
  searchBar: {
    marginHorizontal: CHROME.screenInset,
    marginVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  searchInput: {
    flex: 1,
    paddingVertical: 8,
    fontSize: 14,
    color: ui.ink,
  },
  composeSlot: { width: 40, height: 40 },
  composeBtnWrap: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.highlight,
    overflow: "hidden",
  },
  composeBtnInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  bellBox: {
    position: "relative",
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  bellDot: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: ui.danger,
  },
  swipeContainer: {
    position: "relative",
    justifyContent: "center",
    overflow: "hidden",
  },
  swipeActions: {
    position: "absolute",
    right: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  swipeOrbWrap: {
    width: 52,
    height: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  swipeOrbInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  swipeLabel: { fontSize: 10, color: ui.accentInk, marginTop: 2 },
  danger: { color: ui.danger },
  chatCard: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    backgroundColor: "transparent",
  },
  chatRowBtn: {
    width: "100%",
  },
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: 11,
    gap: 12,
  },
  threadRow: { flexDirection: "row", alignItems: "stretch" },
  threadAvatar: { paddingLeft: CHROME.screenInset, paddingVertical: 11, justifyContent: "center" },
  threadButton: { flex: 1, justifyContent: "center" },
  threadContent: { flexDirection: "row", paddingLeft: 12, paddingRight: CHROME.screenInset, paddingVertical: 11 },
  chatRowPinned: {
    backgroundColor: ui.background[0],
  },
  avatarWrap: { position: "relative" },
  officialAvatar: { width: 46, height: 46, borderRadius: RADIUS.bubble, backgroundColor: ui.accentWash,
    alignItems: "center", justifyContent: "center" },
  officialBadge: { fontSize: 10, color: ui.accentInk, backgroundColor: ui.accentWash,
    borderRadius: RADIUS.pill, paddingHorizontal: 6, paddingVertical: 2 },
  userBadge: { fontSize: 10, color: ui.muted, backgroundColor: ui.background[1],
    borderRadius: RADIUS.pill, paddingHorizontal: 6, paddingVertical: 2 },
  unreadDot: {
    position: "absolute",
    top: -1,
    right: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: ui.accent,
    borderWidth: 2,
    borderColor: ui.white,
  },
  unreadDotMuted: {
    backgroundColor: ui.muted,
  },
  chatMain: { flex: 1, gap: 4 },
  chatTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  pinIcon: {
    transform: [{ rotate: "35deg" }],
  },
  chatHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  chatTitle: { fontSize: 15.5, fontWeight: "700", color: ui.ink, flexShrink: 1 },
  chatTime: { fontSize: 12, color: ui.muted },
  chatFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  chatFooterRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  failedStatusIcon: {
    opacity: 0.78,
  },
  chatPreview: { fontSize: 13.5, color: ui.muted, flex: 1 },
  draftTag: { color: ui.accentInk, fontWeight: "600" },
  avatarBadge: { position: "absolute", top: -5, right: -7 },
  menuList: { gap: 8 },
  menuFootnote: { fontSize: 12, color: ui.muted, textAlign: "center", paddingTop: 2 },
  requestBannerWrap: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 4,
    paddingBottom: 8,
    gap: 6,
  },
  requestBannerBtn: {
    borderRadius: RADIUS.cardInner,
    overflow: "hidden",
  },
  requestBannerInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  requestBannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  requestBannerTitle: {
    fontSize: 13.5,
    fontWeight: "600",
    color: ui.ink,
  },
  requestExpandedList: {
    borderRadius: RADIUS.cardInner,
    overflow: "hidden",
  },
});
