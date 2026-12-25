import { GlobalChatSearch } from "./GlobalChatSearch";
import type { HistorySelection } from "../chat/history-search";
import type { BeginNoticeRead } from "./notice-read";
import { useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat } from "../../../contracts/chat";
import type { ActorContext } from "../../../contracts/community";
import { useDmPages } from "./useDmPages";
import type { DmClient } from "../dms/client";
import type { ChatClient } from "../chat/client";
import type { PendingReadReceipt, ReadReceiptStore } from "../chat/readReceiptCompensation";
import type { ChatDraftStore } from "../chat/draftStore";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { StartChatSheet } from "./StartChatSheet";
import { UnifiedNotices } from "./UnifiedNotices";
import type { ChatPreferenceMap } from "./chat-preferences";
import type { ClientApi, LifeEventInboxItem, OwnerCompanionSummary } from "../contracts";
import type { CommunityTarget } from "../state/navigation";
import { useAppIsActive } from "../state/useAppIsActive";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { type ConversationInbox, ConversationList } from "./ConversationList";
import { createStyles } from "./styles";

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
