import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Keyboard, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, SupportMessage } from "../../../contracts/chat";
import type { ActorContext, CommunityNotification } from "../../../contracts/community";
import { safeClientMessage } from "../adapters/real-api";
import { communityNoticeLabel, communityNoticeTarget, readLoadedNotices } from "./notice-read";
import { formatChatAction } from "../chat/actions";
import { officialConversationIndex } from "../feedback/support";
import type { ChatClient } from "../chat/client";
import type { ChatDraftStore } from "../chat/draftStore";
import { ActorLine, CommunityButton as Button, useCommunityStyles } from "../community/components";
import { communityRequestKey, type CommunityClient } from "../community/client";
import { PixelAvatar } from "../components/PixelAvatar";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { PressableScale } from "../components/PressableScale";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { BottomSheet } from "../components/BottomSheet";
import type { ClientApi, LifeEventInboxCollection, LifeEventInboxItem, OwnerCompanionSummary } from "../contracts";
import type { CommunityTarget } from "../state/navigation";
import { useAppIsActive } from "../state/useAppIsActive";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import type { UiPalette } from "../theme/skinTokens";

export interface ChatLocalPreference {
  pinned?: boolean;
  muted?: boolean;
}

export type ChatPreferenceMap = Record<string, ChatLocalPreference>;

const EMPTY_CHAT_PREFERENCES: ChatPreferenceMap = {};
const PICKER_MAX_SCREEN_FRACTION = 0.55;
// The list unmounts when switching to notifications. Drain its writes before the next read.
let chatPreferenceWrites = Promise.resolve();

export function chatPrefsStorageKey(ownerId: string): string {
  return `companion:chat-prefs:v1:${ownerId}`;
}

export function parseChatPreferences(raw: string | null): ChatPreferenceMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const record = (
      "items" in parsed && parsed.items && typeof parsed.items === "object" && !Array.isArray(parsed.items)
        ? parsed.items
        : parsed
    ) as Record<string, unknown>;
    const next: ChatPreferenceMap = {};
    for (const [chatId, value] of Object.entries(record)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const entry = value as Record<string, unknown>;
      const pinned = entry.pinned === true;
      const muted = entry.muted === true;
      if (pinned || muted) {
        next[chatId] = { pinned, muted };
      }
    }
    return next;
  } catch {
    return {};
  }
}

export function serializeChatPreferences(prefs: ChatPreferenceMap): string {
  const cleaned: ChatPreferenceMap = {};
  for (const [chatId, pref] of Object.entries(prefs)) {
    if (pref.pinned || pref.muted) {
      cleaned[chatId] = { pinned: Boolean(pref.pinned), muted: Boolean(pref.muted) };
    }
  }
  return JSON.stringify({ schemaVersion: 1, items: cleaned });
}

export function filterAndSortChats(
  chats: readonly Chat[],
  query: string,
  prefs: ChatPreferenceMap,
): Chat[] {
  const normalized = query.trim().toLowerCase();
  const filtered = normalized === ""
    ? [...chats]
    : chats.filter(chat => {
        const title = (chat.title ?? "").toLowerCase();
        if (title.includes(normalized)) return true;
        return chat.members.some(member => member.displayName.toLowerCase().includes(normalized));
      });
  return filtered.sort((a, b) => {
    const aPinned = prefs[a.id]?.pinned === true ? 1 : 0;
    const bPinned = prefs[b.id]?.pinned === true ? 1 : 0;
    return bPinned - aPinned;
  });
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear()
    && date.getMonth() === yesterday.getMonth()
    && date.getDate() === yesterday.getDate()
  ) {
    return "昨天";
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function unreadLabel(label: string, count: number) {
  return count > 0 ? `${label}，${count} 条未读` : label;
}

export function MessagesScreen({ api, viewer, chatClient, ownerId, draftStore, unread, companions, visible, onChat, onStartChat, onOpenCompanionProfile, onCreateGroup, onCommunityTarget, onLife, onRead, communityUnread, ownerInboxUnread, supportUnread = 0, onOpenSupport }: {
  api: ClientApi;
  viewer: ActorContext;
  chatClient?: ChatClient;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  unread: { chats: number; community: number; owner: number };
  companions: OwnerCompanionSummary[];
  visible: boolean;
  onChat: (chat: Chat) => void;
  onStartChat: (companion: OwnerCompanionSummary) => void;
  onOpenCompanionProfile?: (companionId: string, chatId?: string) => void;
  onCommunityTarget: (target: CommunityTarget) => void;
  onLife: (item: LifeEventInboxItem) => void;
  onRead: () => void;
  onCreateGroup?: () => void;
  supportUnread?: number;
  onOpenSupport?: () => void;
  communityUnread?: number;
  ownerInboxUnread?: number;
}) {
  const styles = useThemedStyles(createStyles);
  const [section, setSection] = useState<"chats" | "notices">(chatClient ? "chats" : "notices");
  const [source, setSource] = useState<"community" | "owner">("community");
  const appActive = useAppIsActive();
  const active = visible && appActive;
  const conversationUnread = unread.chats + supportUnread;
  const noticesUnread = unread.community + unread.owner;

  return (
    <View style={styles.page}>
      <View style={styles.topBar}>
        <Text accessibilityRole="header" style={styles.title}>消息</Text>
        {chatClient && (
          <LiquidSegmentedControl selected={section} onSelect={setSection} style={styles.segmentControl} tabStyle={styles.segmentBtn} gap={2} items={[
            { key: "chats", label: "会话", accessibilityLabel: unreadLabel("会话", conversationUnread),
              adornment: conversationUnread > 0 && <View pointerEvents="none" style={[styles.segmentUnreadDot, styles.primaryUnreadDot]} /> },
            { key: "notices", label: "通知", accessibilityLabel: unreadLabel("通知", noticesUnread),
              adornment: noticesUnread > 0 && <View pointerEvents="none" style={[styles.segmentUnreadDot, styles.primaryUnreadDot]} /> },
          ]} />
        )}
      </View>

      {section === "notices" && viewer.kind === "OWNER" && (
        <View style={styles.subTabs}>
          <View>
            <Button label="社区通知" accessibilityLabel={unreadLabel("社区通知", unread.community)}
              selected={source === "community"} onPress={() => setSource("community")} />
            {unread.community > 0 && <View pointerEvents="none" style={styles.segmentUnreadDot} />}
          </View>
          <View>
            <Button label="用户通知" accessibilityLabel={unreadLabel("用户通知", unread.owner)}
              selected={source === "owner"} onPress={() => setSource("owner")} />
            {unread.owner > 0 && <View pointerEvents="none" style={styles.segmentUnreadDot} />}
          </View>
        </View>
      )}

      {chatClient && (
        <View style={[styles.listViewport, section !== "chats" && styles.hiddenPane]}>
          <ConversationList
            client={chatClient}
            ownerId={ownerId}
            draftStore={draftStore}
            companions={companions}
            active={active && section === "chats"}
            onChat={onChat}
            onOpenSupport={onOpenSupport}
            supportUnread={supportUnread}
            onStartChat={onStartChat}
            onOpenCompanionProfile={onOpenCompanionProfile}
            onCreateGroup={onCreateGroup}
          />
          <ProgressiveBlurEdge edge="top" height={18} style={styles.topBlurEdge} />
        </View>
      )}
      <View style={[styles.listViewport, !(section === "notices" && source === "community") && styles.hiddenPane]}>
        {api.community
          ? <CommunityNotices client={api.community} viewer={viewer} visible={active && section === "notices" && source === "community"} totalUnread={communityUnread} onOpen={onCommunityTarget} onRead={onRead} />
          : <Text style={styles.emptyText}>当前版本暂不支持社区通知。</Text>}
        <ProgressiveBlurEdge edge="top" height={18} style={styles.topBlurEdge} />
      </View>
      {viewer.kind === "OWNER" && (
        <View style={[styles.listViewport, !(section === "notices" && source === "owner") && styles.hiddenPane]}>
          <OwnerNotices api={api} visible={active && section === "notices" && source === "owner"} totalUnread={ownerInboxUnread} onOpen={onLife} onRead={onRead} companions={companions} />
          <ProgressiveBlurEdge edge="top" height={18} style={styles.topBlurEdge} />
        </View>
      )}
    </View>
  );
}

function ConversationList({ client, ownerId, draftStore, companions, active, onChat, onStartChat, onOpenCompanionProfile, onCreateGroup, onOpenSupport, supportUnread }: {
  client: ChatClient;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  companions: OwnerCompanionSummary[];
  active: boolean;
  onChat: (chat: Chat) => void;
  onStartChat: (companion: OwnerCompanionSummary) => void;
  onOpenCompanionProfile?: (companionId: string, chatId?: string) => void;
  onOpenSupport?: () => void;
  supportUnread: number;
  onCreateGroup?: () => void;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const searchScale = useRef(new Animated.Value(1)).current;
  const triggerSearchBounce = useCallback((to = 1.016) => {
    if (reducedMotion) return;
    searchScale.stopAnimation();
    Animated.sequence([
      Animated.spring(searchScale, { toValue: to, speed: 28, bounciness: 8, useNativeDriver: Platform.OS !== "web" }),
      Animated.spring(searchScale, { toValue: 1, speed: 24, bounciness: 6, useNativeDriver: Platform.OS !== "web" }),
    ]).start();
  }, [reducedMotion, searchScale]);
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<Chat[]>();
  const [supportLatest, setSupportLatest] = useState<SupportMessage>();
  const support = onOpenSupport ? client.support : undefined;
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [prefs, setPrefs] = useState<ChatPreferenceMap>(EMPTY_CHAT_PREFERENCES);
  const [menuChat, setMenuChat] = useState<Chat | null>(null);
  const [, bumpDraftRevision] = useState(0);
  const prefsRef = useRef<ChatPreferenceMap | undefined>(undefined);
  const [prefsReady, setPrefsReady] = useState(false);
  const [prefsReadFailed, setPrefsReadFailed] = useState(false);
  const [prefsSaveFailed, setPrefsSaveFailed] = useState(false);
  const [prefsRetry, setPrefsRetry] = useState(0);
  const prefsKey = ownerId ? chatPrefsStorageKey(ownerId) : undefined;
  const { height: windowHeight } = useWindowDimensions();

  useEffect(() => {
    prefsRef.current = undefined;
    setPrefs(EMPTY_CHAT_PREFERENCES);
    setPrefsReady(false);
    setPrefsReadFailed(false);
    setPrefsSaveFailed(false);
    if (!prefsKey) return;
    let current = true;
    void chatPreferenceWrites.then(() => AsyncStorage.getItem(prefsKey)).then(raw => {
      if (!current) return;
      const loaded = parseChatPreferences(raw);
      prefsRef.current = loaded;
      setPrefs(loaded);
      setPrefsReady(true);
    }).catch(() => { if (current) setPrefsReadFailed(true); });
    return () => { current = false; };
  }, [prefsKey, prefsRetry]);

  useEffect(() => {
    if (!active || !draftStore?.subscribe) return;
    return draftStore.subscribe(() => {
      bumpDraftRevision(value => value + 1);
    });
  }, [active, draftStore]);

  const saveChatPrefs = useCallback((next: ChatPreferenceMap) => {
    if (!prefsKey) return;
    setPrefsSaveFailed(false);
    const serialized = serializeChatPreferences(next);
    const isEmpty = Object.keys(next).length === 0;
    chatPreferenceWrites = chatPreferenceWrites
      .then(() => isEmpty ? AsyncStorage.removeItem(prefsKey) : AsyncStorage.setItem(prefsKey, serialized))
      .catch(() => { if (prefsRef.current === next) setPrefsSaveFailed(true); });
  }, [prefsKey]);

  const updateChatPref = useCallback((chatId: string, patch: Partial<ChatLocalPreference>) => {
    const current = prefsRef.current;
    if (!current) return;

    const prev = current[chatId];
    const pinned = patch.pinned ?? prev?.pinned ?? false;
    const muted = patch.muted ?? prev?.muted ?? false;
    const next: ChatPreferenceMap = { ...current };
    if (pinned || muted) next[chatId] = { pinned, muted };
    else delete next[chatId];
    prefsRef.current = next;
    setPrefs(next);
    saveChatPrefs(next);
  }, [saveChatPrefs]);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setLoading(true);
    setError("");
    void client.listChats().then(page => {
      if (current) setItems(page.items);
    }).catch(err => {
      if (current) setError(safeClientMessage(err).title);
    }).finally(() => {
      if (current) {
        setLoading(false);
        setRefreshing(false);
      }
    });
    return () => { current = false; };
  }, [client, active, reload]);

  useEffect(() => {
    if (!active || !support) return;
    let current = true;
    void support().then(page => { if (current) setSupportLatest(page.items[0]); })
      .catch(() => { /* The official row still opens the conversation for retry. */ });
    return () => { current = false; };
  }, [active, support, supportUnread, reload]);

  const visibleChats = useMemo(
    () => (items ? filterAndSortChats(items, searchQuery, prefs) : undefined),
    [items, searchQuery, prefs],
  );
  const trimmedQuery = searchQuery.trim();
  const officialVisible = onOpenSupport && (!trimmedQuery || "官方 人工客服 意见反馈".includes(trimmedQuery));
  const rows: (Chat | null)[] = [...(visibleChats ?? [])];
  if (officialVisible) {
    const officialIndex = officialConversationIndex(visibleChats ?? [], supportLatest, id => prefs[id]?.pinned === true);
    rows.splice(officialIndex, 0, null);
  }
  const menuTitle = menuChat
    ? menuChat.title ?? (menuChat.members.map(member => member.displayName).join("、") || "会话")
    : "";
  const menuPref = menuChat ? prefs[menuChat.id] : undefined;

  function refreshChats() {
    if (loading) return;
    setRefreshing(true);
    setReload(value => value + 1);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={ui.accent}
          onRefresh={refreshChats}
        />
      }
    >
      <View style={styles.searchRow}>
        <Animated.View style={[styles.searchBar, { transform: [{ scale: searchScale }] }]}>
          <NeumorphicWell borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
          <Ionicons name="search-outline" size={16} color={ui.secondaryIcon} />
          <TextInput
            accessibilityLabel="搜索会话"
            placeholder="搜索会话标题或成员"
            placeholderTextColor={ui.placeholder}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onFocus={() => triggerSearchBounce(1.018)}
            onBlur={() => triggerSearchBounce(0.992)}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.searchInput}
          />
          {searchQuery !== "" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              onPress={() => {
                setSearchQuery("");
                triggerSearchBounce(0.985);
              }}
              hitSlop={8}
            >
              <Ionicons name="close-circle" size={16} color={ui.secondaryIcon} />
            </Pressable>
          )}
        </Animated.View>
        {companions.length > 0 && (
          <PressableScale
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel="发起对话"
            onPress={() => { Keyboard.dismiss(); setPickerOpen(true); }}
            style={styles.composeBtnWrap}
            contentStyle={styles.composeBtnInner}
          >
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <Ionicons name="add" size={20} color={ui.ink} />
          </PressableScale>
        )}
      </View>
      {error !== "" && (
        <View>
          <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
          <Button label="重试加载会话" disabled={loading} onPress={refreshChats} />
        </View>
      )}
      {prefsSaveFailed && <View>
        <Text accessibilityRole="alert" style={styles.errorText}>会话偏好暂未保存。</Text>
        <Button label="重试保存" onPress={() => { if (prefsRef.current) saveChatPrefs(prefsRef.current); }} />
      </View>}
      {!items && !error && <ScreenSkeleton variant="list" label="正在读取会话" />}

      {rows.length > 0 && (
        <View style={styles.listStack}>
          {rows.map((chat) => {
            if (!chat) return (
              <PressableScale
                key="official-support"
                variant="card"
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={unreadLabel("打开官方对话", supportUnread)}
                onPress={onOpenSupport}
                style={styles.chatCard}
                contentStyle={styles.chatRow}
              >
                <View style={styles.avatarWrap}>
                  <View style={styles.officialAvatar}><Ionicons name="shield-checkmark" size={22} color={ui.accentInk} /></View>
                  {supportUnread > 0 && <View style={styles.unreadDot} />}
                </View>
                <View style={styles.chatMain}>
                  <View style={styles.chatHeaderRow}>
                    <View style={styles.chatTitleWrap}>
                      <Text style={styles.chatTitle}>官方</Text>
                      <Text style={styles.officialBadge}>平台官方</Text>
                    </View>
                    {supportLatest && <Text style={styles.chatTime}>{formatShortTime(supportLatest.createdAt)}</Text>}
                  </View>
                  <View style={styles.chatFooterRow}>
                    <Text style={styles.chatPreview} numberOfLines={1}>{supportLatest?.body ?? "人工客服、系统通知与公告"}</Text>
                    {supportUnread > 0 && <View style={styles.unreadPill}>
                      <Text style={styles.unreadCount}>{supportUnread > 99 ? "99+" : supportUnread}</Text>
                    </View>}
                  </View>
                </View>
              </PressableScale>
            );
            const title = chat.title ?? (chat.members.map(member => member.displayName).join("、") || "会话");
            const last = chat.lastMessage;
            const draft = draftStore?.readByChatId(ownerId, chat.id);
            const draftPreviewText = draft ? draft.text.replace(/\s+/g, " ").trim() : "";
            const hasDraft = Boolean(draft && (draftPreviewText !== "" || draft.mentions.length > 0));
            const fallbackPreview = last?.action
              ? formatChatAction(last.action, last.companionId)
              : last?.status === "SENT" && last.body
                ? last.body
                : "轻点开始聊聊";
            const timeStr = formatShortTime(last?.sentAt ?? chat.activeAt);
            const pref = prefs[chat.id];
            const isPinned = pref?.pinned === true;
            const isMuted = pref?.muted === true;
            const hasUnread = Boolean(chat.unreadCount && chat.unreadCount > 0);
            const member = chat.direct ? chat.members[0] : undefined;
            const openChat = () => onChat(chat);
            const openMenu = () => { Keyboard.dismiss(); setMenuChat(chat); };
            const openProfile = member && onOpenCompanionProfile
              ? () => onOpenCompanionProfile(member.companionId, chat.id)
              : undefined;
            return (
              <ConversationSwipeRow
                key={chat.id}
                isPinned={isPinned}
                isMuted={isMuted}
                glassTint={glassTint}
                onTogglePin={() => updateChatPref(chat.id, { pinned: !isPinned })}
                onToggleMute={() => updateChatPref(chat.id, { muted: !isMuted })}
                onMore={openMenu}
              >
              <PressableScale
                variant="card"
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={`打开 ${title} 的会话`}
                onPress={openChat}
                onLongPress={openMenu}
                delayLongPress={320}
                style={[styles.chatCard, isPinned && styles.chatRowPinned]}
                contentStyle={styles.chatRow}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={openProfile ? `查看 ${title} 的主页` : `打开 ${title} 的会话`}
                  onPress={openProfile ?? openChat}
                  onLongPress={openMenu}
                  delayLongPress={320}
                  style={styles.avatarWrap}
                  hitSlop={4}
                >
                  <PixelAvatar name={title} role="companion" uri={member?.avatar} size={46} />
                  {hasUnread && <View style={[styles.unreadDot, isMuted && styles.unreadDotMuted]} />}
                </Pressable>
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
                    {hasDraft ? (
                      <Text style={styles.chatPreview} numberOfLines={1}>
                        <Text style={styles.draftTag}>[草稿] </Text>
                        {draftPreviewText || "已提及成员"}
                      </Text>
                    ) : (
                      <Text style={styles.chatPreview} numberOfLines={1}>{fallbackPreview}</Text>
                    )}
                    <View style={styles.chatFooterRight}>
                      {isMuted && (
                        <Ionicons
                          name="notifications-off-outline"
                          size={14}
                          color={ui.muted}
                          accessibilityLabel="已免打扰"
                        />
                      )}
                      {hasUnread && (
                        <View style={[styles.unreadPill, isMuted && styles.unreadPillMuted]}>
                          <Text style={[styles.unreadCount, isMuted && styles.unreadCountMuted]}>
                            {(chat.unreadCount ?? 0) > 99 ? "99+" : chat.unreadCount}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              </PressableScale>
              </ConversationSwipeRow>
            );
          })}
        </View>
      )}

      {items && rows.length === 0 && trimmedQuery !== "" && (
        <Text style={styles.emptyText}>未找到匹配的会话。</Text>
      )}

      {items?.length === 0 && rows.length === 0 && trimmedQuery === "" && (
        <Text style={styles.emptyText}>
          {trimmedQuery !== ""
            ? "暂无可搜索的会话。"
            : companions.length > 0
              ? "还没有会话，点「发起对话」开始。"
              : "还没有会话，下滑可刷新。"}
        </Text>
      )}

      <BottomSheet
        visible={menuChat !== null}
        title={menuTitle}
        onClose={() => setMenuChat(null)}
      >
        {menuChat && !prefsReady && (
          prefsReadFailed
            ? <Button label="重新加载会话偏好" onPress={() => setPrefsRetry(value => value + 1)} />
            : <Text style={styles.menuFootnote}>{prefsKey ? "正在读取会话偏好…" : "当前账号无法保存会话偏好。"}</Text>
        )}
        {menuChat && prefsReady && (
          <View style={styles.menuList}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={menuPref?.pinned ? "取消置顶" : "置顶会话"}
              onPress={() => {
                updateChatPref(menuChat.id, { pinned: !menuPref?.pinned });
                setMenuChat(null);
              }}
              style={({ pressed }) => [styles.menuRow, pressed && styles.chatMainPressed]}
            >
              <Ionicons name="pin-outline" size={18} color={ui.accentInk} />
              <Text style={styles.menuLabel}>{menuPref?.pinned ? "取消置顶" : "置顶会话"}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={menuPref?.muted ? "取消免打扰" : "设为免打扰"}
              onPress={() => {
                updateChatPref(menuChat.id, { muted: !menuPref?.muted });
                setMenuChat(null);
              }}
              style={({ pressed }) => [styles.menuRow, pressed && styles.chatMainPressed]}
            >
              <Ionicons
                name={menuPref?.muted ? "notifications-outline" : "notifications-off-outline"}
                size={18}
                color={ui.accentInk}
              />
              <Text style={styles.menuLabel}>{menuPref?.muted ? "取消免打扰" : "设为免打扰"}</Text>
            </Pressable>
            <Text style={styles.menuFootnote}>设置仅保存在当前设备。免打扰会淡化会话未读提示。</Text>
          </View>
        )}
      </BottomSheet>

      <BottomSheet visible={pickerOpen} title="发起新对话" onClose={() => setPickerOpen(false)}>
        <ScrollView style={{ maxHeight: Math.round(windowHeight * PICKER_MAX_SCREEN_FRACTION) }}
          contentContainerStyle={styles.pickerList} keyboardShouldPersistTaps="handled">
          {onCreateGroup && companions.length >= 2 && (
            <PressableScale
              variant="card"
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel="新建群聊"
              onPress={() => { setPickerOpen(false); onCreateGroup(); }}
              style={styles.groupCreateCard}
              contentStyle={styles.pickerRow}
            >
              <View style={styles.groupCreateIcon}>
                <Ionicons name="people-outline" size={20} color={ui.accentInk} />
              </View>
              <View style={styles.pickerMain}>
                <Text style={styles.pickerName}>新建群聊</Text>
                <Text style={styles.pickerMeta}>选择多位家机一起聊天</Text>
              </View>
              <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
            </PressableScale>
          )}
          {companions.map(companion => {
            const openCompanionProfile = onOpenCompanionProfile
              ? () => {
                  setPickerOpen(false);
                  onOpenCompanionProfile(companion.companionId);
                }
              : undefined;
            const existingChat = items?.find(chat => chat.direct
              && chat.members.some(member => member.companionId === companion.companionId));
            const openConversation = () => {
              setPickerOpen(false);
              if (existingChat) onChat(existingChat);
              else onStartChat(companion);
            };
            return (
              <View key={companion.companionId} style={styles.pickerRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={openCompanionProfile ? `查看 ${companion.displayName} 的主页` : `与 ${companion.displayName} 开始对话`}
                  onPress={openCompanionProfile ?? openConversation}
                  hitSlop={4}
                >
                  <PixelAvatar name={companion.displayName} role="companion" uri={companion.avatar} size={40} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={existingChat ? `继续与 ${companion.displayName} 的对话` : `与 ${companion.displayName} 开始新对话`}
                  onPress={openConversation}
                  style={({ pressed }) => [styles.pickerMain, pressed && styles.chatMainPressed]}
                >
                  <Text style={styles.pickerName} numberOfLines={1}>{companion.displayName}</Text>
                  <Text style={styles.pickerMeta}>{existingChat ? "已有会话，继续聊" : "还没有会话，发第一条消息"}</Text>
                </Pressable>
                <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
              </View>
            );
          })}
        </ScrollView>
      </BottomSheet>
    </ScrollView>
  );
}

function ConversationSwipeRow({
  children,
  isPinned,
  isMuted,
  glassTint,
  onTogglePin,
  onToggleMute,
  onMore,
}: {
  children: ReactNode;
  isPinned: boolean;
  isMuted: boolean;
  glassTint: "light" | "dark";
  onTogglePin: () => void;
  onToggleMute: () => void;
  onMore: () => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const styles = useThemedStyles(createStyles);
  const translateX = useRef(new Animated.Value(0)).current;
  const openRef = useRef(false);
  const crossedRef = useRef(false);
  const native = Platform.OS !== "web";
  const ACTION_WIDTH = 136;

  const snap = useCallback((open: boolean) => {
    openRef.current = open;
    if (reducedMotion) {
      translateX.setValue(open ? -ACTION_WIDTH : 0);
      return;
    }
    Animated.spring(translateX, {
      toValue: open ? -ACTION_WIDTH : 0,
      speed: 22,
      bounciness: 6,
      useNativeDriver: native,
    }).start();
  }, [native, reducedMotion, translateX]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
        onPanResponderGrant: () => {
          crossedRef.current = false;
        },
        onPanResponderMove: (_e, g) => {
          const base = openRef.current ? -ACTION_WIDTH : 0;
          const next = Math.max(-ACTION_WIDTH - 14, Math.min(0, base + g.dx));
          translateX.setValue(next);
          if (next <= -ACTION_WIDTH * 0.55 && !crossedRef.current) {
            crossedRef.current = true;
            hapticImpactLight();
          }
        },
        onPanResponderRelease: (_e, g) => {
          const base = openRef.current ? -ACTION_WIDTH : 0;
          const projected = base + g.dx;
          snap(projected < -ACTION_WIDTH * 0.48 || g.vx < -0.35);
        },
        onPanResponderTerminate: () => snap(openRef.current),
      }),
    [snap, translateX],
  );

  const orbScale = translateX.interpolate({
    inputRange: [-ACTION_WIDTH, -32, 0],
    outputRange: [1, 0.72, 0.4],
    extrapolate: "clamp",
  });
  const orbOpacity = translateX.interpolate({
    inputRange: [-ACTION_WIDTH, -24, 0],
    outputRange: [1, 0.45, 0],
    extrapolate: "clamp",
  });

  return (
    <View style={styles.swipeContainer}>
      <Animated.View style={[styles.swipeActions, { opacity: orbOpacity, transform: [{ scale: orbScale }] }]}>
        <PressableScale
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={isPinned ? "取消置顶" : "置顶会话"}
          onPress={() => { snap(false); onTogglePin(); }}
          style={styles.swipeOrbWrap}
          contentStyle={styles.swipeOrbInner}
        >
          <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name={isPinned ? "pin" : "pin-outline"} size={17} color={ui.accentInk} />
        </PressableScale>
        <PressableScale
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={isMuted ? "取消免打扰" : "设为免打扰"}
          onPress={() => { snap(false); onToggleMute(); }}
          style={styles.swipeOrbWrap}
          contentStyle={styles.swipeOrbInner}
        >
          <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name={isMuted ? "notifications-outline" : "notifications-off-outline"} size={17} color={ui.accentInk} />
        </PressableScale>
        <PressableScale
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel="更多会话选项"
          onPress={() => { snap(false); onMore(); }}
          style={styles.swipeOrbWrap}
          contentStyle={styles.swipeOrbInner}
        >
          <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="ellipsis-horizontal" size={17} color={ui.ink} />
        </PressableScale>
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX }] }} {...panResponder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

function CommunityNotices({ client, viewer, visible, onOpen, onRead, totalUnread }: {
  client: CommunityClient; viewer: ActorContext; visible: boolean; totalUnread?: number; onOpen: (target: CommunityTarget) => void; onRead: () => void;
}) {
  const load = useCallback((cursor?: string) => client.notifications(viewer, cursor), [client, viewer.kind, viewer.id]);
  const acknowledge = async (note: CommunityNotification) => {
    await client.readNotification(viewer, note.id, communityRequestKey());
    return { ...note, readAt: new Date().toISOString() };
  };

  return <NoticeList load={load} totalUnread={totalUnread} acknowledge={acknowledge} onRead={onRead} visible={visible}
    onOpen={note => onOpen(communityNoticeTarget(note))}
    renderSummary={note => <ActorLine actor={note.actor} subtitle={communityNoticeLabel(note)} />}
  />;
}

function OwnerNotices({ api, visible, onOpen, onRead, companions, totalUnread }: {
  api: ClientApi; visible: boolean; totalUnread?: number; onOpen: (item: LifeEventInboxItem) => void;
  onRead: () => void; companions: OwnerCompanionSummary[];
}) {
  const s = useCommunityStyles();
  type Cursor = NonNullable<LifeEventInboxCollection["nextCursor"]>;
  const load = useCallback((cursor?: Cursor) => api.lifeEventInbox(cursor), [api]);
  return <NoticeList load={load} totalUnread={totalUnread}
    acknowledge={async (item: LifeEventInboxItem) => {
    return api.acknowledgeLifeEvent(item.id);
  }} onRead={onRead} visible={visible} onOpen={onOpen} renderSummary={item => {
    const isDraft = item.kind === "AGENT_DRAFT" || item.linkedObject?.type === "AGENT_DRAFT";
    const name = isDraft ? companions.find(c => c.companionId === item.companionId)?.displayName : undefined;
    return <Text style={s.author}>{name && !item.title.startsWith(name) ? `${name} · ${item.title}` : item.title}</Text>;
  }} />;
}

function NoticeList<T extends { id: string; readAt?: string | null }, Cursor>({ load, acknowledge, renderSummary, visible, onOpen, onRead, totalUnread }: {
  load: (cursor?: Cursor) => Promise<{ items: T[]; nextCursor: Cursor | null }>;
  acknowledge: (item: T) => Promise<T>;
  renderSummary: (item: T) => ReactNode;
  visible: boolean;
  totalUnread?: number;
  onOpen: (item: T) => void;
  onRead: () => void;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const searchScale = useRef(new Animated.Value(1)).current;
  const triggerSearchBounce = useCallback((to = 1.016) => {
    if (reducedMotion) return;
    searchScale.stopAnimation();
    Animated.sequence([
      Animated.spring(searchScale, { toValue: to, speed: 28, bounciness: 8, useNativeDriver: Platform.OS !== "web" }),
      Animated.spring(searchScale, { toValue: 1, speed: 24, bounciness: 6, useNativeDriver: Platform.OS !== "web" }),
    ]).start();
  }, [reducedMotion, searchScale]);
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<T[]>();
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [failedRead, setFailedRead] = useState<{ cursor?: Cursor }>();
  const mounted = useRef(false);
  const pending = useRef(false);
  const openAllowed = useRef(visible);
  openAllowed.current = visible;

  async function run(operation: () => Promise<void>, onFailure?: () => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setFailedRead(undefined);
    try {
      await operation();
    } catch (err) {
      if (mounted.current) {
        setError(safeClientMessage(err).title);
        onFailure?.();
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
        setRefreshing(false);
      }
    }
  }

  async function loadPage(next?: Cursor) {
    const page = await load(next);
    if (!mounted.current) return;
    setItems(current => {
      const merged = new Map((next === undefined ? [] : (current ?? [])).map(item => [item.id, item]));
      for (const item of page.items) merged.set(item.id, item);
      return [...merged.values()];
    });
    setCursor(page.nextCursor);
  }

  function read(next?: Cursor) {
    return run(() => loadPage(next), () => setFailedRead({ cursor: next }));
  }

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (visible) void read();
  }, [load, visible]);

  function refreshNotices() {
    return run(async () => {
      await loadPage();
      if (mounted.current) onRead();
    }, () => setFailedRead({}));
  }

  function updateItem(next: T) {
    setItems(current => current?.map(item => item.id === next.id ? next : item));
  }

  function act(item: T, open = false) {
    return run(async () => {
      if (open && openAllowed.current) onOpen(item);
      const next = item.readAt ? item : await acknowledge(item);
      if (!item.readAt) onRead();
      if (!mounted.current) return;
      updateItem(next);
    });
  }

  const unreadCount = items?.filter(item => !item.readAt).length ?? 0;
  const hasUnreadOlderPages = cursor !== null && totalUnread !== undefined && totalUnread > unreadCount;

  function markAllRead() {
    if (!items || pending.current || unreadCount === 0) return;
    return run(async () => {
      const { succeeded, failed } = await readLoadedNotices(items, acknowledge, () => mounted.current, updateItem);
      if (succeeded > 0) onRead();
      if (mounted.current && failed > 0) setError(`${failed} 条通知未能标为已读，请再次点击重试。`);
    });
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={ui.accent}
          onRefresh={() => {
            if (pending.current) return;
            setRefreshing(true);
            void refreshNotices();
          }}
        />
      }
    >
      {items && items.length > 0 && (
        <View style={styles.noticeToolbar}>
          <Text style={s.meta}>
            {unreadCount > 0 ? `已加载 ${unreadCount} 条未读` : "当前列表均已读"}
          </Text>
          <Button
            label="标记已加载通知为已读"
            disabled={busy || unreadCount === 0}
            onPress={() => void markAllRead()}
          />
        </View>
      )}
      {error !== "" && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
      {failedRead && <Button label="重试加载通知" disabled={busy} onPress={() => void read(failedRead.cursor)} />}
      {!items && !error && <ScreenSkeleton variant="list" label="正在读取通知" />}
      {items?.length === 0 && <Text style={styles.emptyText}>暂时没有通知，下滑可刷新。</Text>}
      {items?.map(item => (
        <View key={item.id} style={s.card}>
          {renderSummary(item)}
          <View style={s.row}>
            <Text style={s.meta}>{item.readAt ? "已读" : "未读"}</Text>
            <Button label="查看" disabled={busy} onPress={() => void act(item, true)} />
            {!item.readAt && <Button label="标为已读" disabled={busy} onPress={() => void act(item)} />}
          </View>
        </View>
      ))}
      {cursor !== null && <Button label="加载更多" disabled={busy} onPress={() => void read(cursor)} />}
      {hasUnreadOlderPages && <Text style={s.meta}>还有未加载的未读通知</Text>}
    </ScrollView>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  listViewport: { flex: 1, position: "relative" },
  hiddenPane: { display: "none" },
  topBlurEdge: { position: "absolute", top: 0, left: 0, right: 0 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 4,
    paddingBottom: 12,
  },
  title: { fontSize: 24, fontWeight: "800", color: ui.ink },
  segmentControl: { width: 136, flexShrink: 0 },
  segmentBtn: { minWidth: 64, paddingHorizontal: 12 },
  segmentUnreadDot: {
    position: "absolute", top: 2, right: 2, width: 8, height: 8,
    borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.white, backgroundColor: ui.danger,
  },
  primaryUnreadDot: { top: 7, right: 7 },
  subTabs: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: CHROME.screenInset,
    paddingBottom: 10,
  },
  noticeToolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  content: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 4,
    paddingBottom: CHROME.scrollBottomClearance + 16,
    gap: 12,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  searchBar: {
    flex: 1,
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
  listStack: {
    gap: 10,
  },
  swipeContainer: {
    position: "relative",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  swipeActions: {
    position: "absolute",
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "transparent",
  },
  swipeOrbWrap: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  swipeOrbInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  chatCard: {
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.white,
    overflow: "hidden",
  },
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  chatRowPinned: {
    backgroundColor: ui.background[0],
  },
  groupCreateCard: {
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.accentWash,
    overflow: "hidden",
  },
  groupCreateIcon: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.chip,
    backgroundColor: ui.white,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarWrap: { position: "relative" },
  officialAvatar: { width: 46, height: 46, borderRadius: RADIUS.bubble, backgroundColor: ui.accentWash,
    alignItems: "center", justifyContent: "center" },
  officialBadge: { fontSize: 10, color: ui.accentInk, backgroundColor: ui.accentWash,
    borderRadius: RADIUS.pill, paddingHorizontal: 6, paddingVertical: 2 },
  chatMainPressed: { opacity: 0.72 },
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
  chatPreview: { fontSize: 13.5, color: ui.muted, flex: 1 },
  draftTag: { color: ui.accentInk, fontWeight: "600" },
  unreadPill: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: ui.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadPillMuted: {
    backgroundColor: ui.accentWash,
  },
  unreadCount: { fontSize: 10.5, fontWeight: "700", color: ui.onAccent },
  unreadCountMuted: { color: ui.muted },
  menuList: { gap: 8 },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: ui.white,
    borderWidth: 1,
    borderColor: ui.line,
  },
  menuLabel: { fontSize: 15, fontWeight: "600", color: ui.ink },
  menuFootnote: { fontSize: 12, color: ui.muted, textAlign: "center", paddingTop: 2 },
  pickerList: { gap: 8 },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: ui.background[0],
  },
  pickerMain: { flex: 1, gap: 2 },
  pickerName: { fontSize: 15, fontWeight: "600", color: ui.ink },
  pickerMeta: { fontSize: 12, color: ui.muted },
  emptyText: { fontSize: 13.5, color: ui.muted, textAlign: "center", paddingVertical: 32 },
  errorText: { fontSize: 13, color: ui.danger, textAlign: "center" },
});
