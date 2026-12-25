import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, RefreshControl, View } from "react-native";
import type { Chat, SupportMessage } from "../../../contracts/chat";
import type { ChatClient } from "../chat/client";
import type { ChatDraftStore } from "../chat/draftStore";
import { applyPendingReadToDms, type PendingReadReceipt, type ReadReceiptStore } from "../chat/readReceiptCompensation";
import { deleteChatMessage } from "../chat/settings-notes";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { CommunityButton as Button } from "../components/kit";
import { TopGlassToast } from "../components/TopGlassToast";
import { Pressable } from "../components/TouchTarget";
import type { DmClient } from "../dms/client";
import { officialConversationIndex } from "../feedback/support";
import { useConnectionIssue } from "../state/useConnectionIssue";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { useChatPreferences, type ChatPreferenceMap } from "./chat-preferences";
import { ConversationMenus } from "./ConversationMenus";
import { ChatRow, DmRow, SupportRow, type RowList } from "./ConversationRows";
import type { OpenSwipeRow } from "./ConversationSwipeRow";
import { MessageRequests } from "./MessageRequests";
import { latestCreatedAt, mergeMixedInboxRows, splitPendingDmRequests, type MixedMessageRow } from "./mixed-inbox";
import { createStyles } from "./styles";
import { useConversationActions, type ListedConversation } from "./useConversationActions";
import type { useConversationInbox } from "./useConversationInbox";
import { useDmPages } from "./useDmPages";

function sortPinnedChats(chats: readonly Chat[], prefs: ChatPreferenceMap): Chat[] {
  return [...chats].sort((a, b) => Number(prefs[b.id]?.pinned === true) - Number(prefs[a.id]?.pinned === true));
}

export type ConversationInbox = ReturnType<typeof useConversationInbox>;

export function ConversationList({ client, inboxPage, dmClient, dmsEnabled, ownerId, draftStore, readReceipts, pendingDmReads, active, onChat, onDmThread, onOpenCompanionProfile, onBringCompanion, onOpenSupport, supportUnread,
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
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const { items, error, refreshing, refresh } = inbox;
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
  const [supportLatest, setSupportLatest] = useState<SupportMessage>();
  const support = onOpenSupport ? client.support : undefined;
  const preferences = useChatPreferences(ownerId);
  const { prefs, ready: prefsReady, busy: prefsBusy } = preferences;
  const actions = useConversationActions({
    client, dmClient, ownerId, draftStore, readReceipts, preferences, inbox, inboxPage, supportUnread, supportLatest, onRead });
  const { marking, toggleUnread, removing, setRemoving } = actions;
  const [menu, setMenu] = useState<ListedConversation>();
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

  useEffect(() => {
    if (!active || !draftStore?.subscribe) return;
    const refresh = () => bumpDraftRevision(value => value + 1);
    const drafts = draftStore.subscribe(refresh);
    const queue = draftStore.outbox.subscribe(refresh);
    const dmQueue = draftStore.dmOutbox.subscribe(refresh);
    refresh();
    return () => { drafts(); queue(); dmQueue(); };
  }, [active, draftStore]);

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
        ? (kind, id) => kind === "chat" ? draftStore.outbox.latestAt(id) : latestCreatedAt(draftStore.dmOutbox.list(id))
        : undefined,
      { latestAt: supportLatest?.createdAt, unread: supportUnread },
    ),
    [visibleChats, dmsEnabled, dmInbox, prefs, supportIndex, supportLatest?.createdAt, supportUnread, draftStore, draftRevision],
  );

  const list: RowList = {
    ownerId, draftStore, prefs, readDisabled: !prefsReady || prefsBusy || !!marking,
    swipe: { own: ownSwipe, release: releaseSwipe, close: closeSwipe, lock: setSwipeLock },
    onToggleUnread: conversation => void toggleUnread(conversation), onMenu: setMenu, onRemove: setRemoving,
  };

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
        <MessageRequests requests={dmRequests} page={requestsPage} onOpen={onDmThread} />
        {!initializing && (error || inboxPage.failed || requestsPage.failed) && !items?.length && !dmInbox.length && !dmRequests.length &&
          <GlassEmptyState icon="cloud-offline-outline" title={connectionIssue ? "本机暂无会话记录" : "暂时无法更新会话"} actionLabel="重试"
            onAction={() => { void refresh(true); void inboxPage.refresh(); void requestsPage.refresh(); }} compact />}
        {initializing && !items?.length && !dmInbox.length && !dmRequests.length && <DewdropLoader size="sm" label="正在读取会话" />}

        </>}
        renderItem={({ item: row }) => row.kind === "support"
          ? <SupportRow key="official-support" list={list} unread={supportUnread} latest={supportLatest} onOpen={onOpenSupport} />
          : row.kind === "dm" ? <DmRow key={"dm:" + row.dm.id} list={list} dm={row.dm} onOpen={onDmThread} />
            : <ChatRow key={row.chat.id} list={list} chat={row.chat} onOpen={onChat} onOpenProfile={onOpenCompanionProfile} />}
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
      <ConversationMenus menu={menu} onClose={() => setMenu(undefined)} chats={items} dms={dmInbox} supportUnread={supportUnread}
        ownerId={ownerId} preferences={preferences} actions={actions} />

      <GlassConfirmSheet
        visible={removing !== undefined}
        busy={actions.deleting}
        danger
        title={removing?.kind === "support" ? "隐藏官方对话" : "删除会话"}
        message={removing?.kind === "dm"
          ? `将从本机消息列表移除这段私信；对方发来新消息后会重新显示。${draftStore?.dmOutbox.list(removing.dm.id).length ? "没发出去的消息会一起删掉。" : ""}`
          : removing?.kind === "support"
            ? "将暂时从本机消息列表隐藏官方对话；收到新通知或从设置打开后会重新显示。"
            : deleteChatMessage(removing?.chat.direct === true)}
        confirmLabel={removing?.kind === "support" ? "隐藏" : "删除"}
        onClose={() => setRemoving(undefined)}
        onConfirm={() => void actions.remove()}
      />
      <TopGlassToast message={actions.toast || undefined} onHide={actions.clearToast} />
    </View>
  );
}
