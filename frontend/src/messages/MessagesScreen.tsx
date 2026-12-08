import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Keyboard, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, SupportMessage } from "../../../contracts/chat";
import type { ActorContext } from "../../../contracts/community";
import { safeClientMessage } from "../adapters/real-api";
import { officialConversationIndex } from "../feedback/support";
import type { ChatClient } from "../chat/client";
import type { ChatDraftStore } from "../chat/draftStore";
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
import { conversationSummary } from "./conversation-summary";
import type { useConversationInbox } from "./useConversationInbox";
import { GlassEmptyState } from "../components/GlassEmptyState";
import type { ClientApi, LifeEventInboxItem, OwnerCompanionSummary } from "../contracts";
import type { CommunityTarget } from "../state/navigation";
import { useAppIsActive } from "../state/useAppIsActive";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

export interface ChatLocalPreference {
  pinned?: boolean;
  muted?: boolean;
}

export type ChatPreferenceMap = Record<string, ChatLocalPreference>;

const EMPTY_CHAT_PREFERENCES: ChatPreferenceMap = {};
// Drain pending writes before reading preferences for the next screen instance.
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

type ConversationInbox = ReturnType<typeof useConversationInbox>;

export function MessagesHeaderActions({ onSearch, onStart, searching }: {
  onSearch: () => void;
  onStart?: () => void;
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
  api, viewer, chatClient, ownerId, draftStore, inbox, unread, companions, visible, onChat, onStartChat,
  onOpenCompanionProfile, onCreateGroup, onCommunityTarget, onLife, onRead, supportUnread = 0, onOpenSupport,
  headerMode, onCloseHeaderMode, onPreferences,
}: {
  api: ClientApi;
  viewer: ActorContext;
  chatClient?: ChatClient;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  inbox: ConversationInbox;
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
  headerMode?: "search" | "start";
  onCloseHeaderMode: () => void;
  onPreferences: (prefs: ChatPreferenceMap) => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [selectedSection, setSection] = useState<"chats" | "notices">("chats");
  const section = chatClient ? selectedSection : "notices";
  const [query, setQuery] = useState("");
  const active = useAppIsActive() && visible;
  const searching = headerMode === "search";
  useEffect(() => {
    if (!searching || !visible) setQuery("");
  }, [searching, visible]);

  return (
    <View style={styles.page}>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {([
          { key: "chats", label: "会话", count: unread.chats + supportUnread },
          { key: "notices", label: "通知", count: unread.community + unread.owner },
        ] as const).filter(item => item.key !== "chats" || chatClient).map(({ key, label, count }) => {
          const selected = section === key;
          return (
            <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected }}
              accessibilityLabel={unreadLabel(label, count)} onPress={() => setSection(key)} style={styles.tab}>
              <View style={styles.tabLabel}>
                <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{label}</Text>
                {count > 0 && <View style={styles.tabUnreadDot} />}
              </View>
              {selected && <View style={styles.underline} />}
            </Pressable>
          );
        })}
      </View>
      {searching && (
        <View style={styles.searchBar}>
          <NeumorphicWell borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
          <Ionicons name="search-outline" size={17} color={ui.secondaryIcon} />
          <TextInput autoFocus accessibilityLabel={section === "chats" ? "搜索会话" : "搜索通知"}
            placeholder={section === "chats" ? "搜索会话标题或成员" : "搜索通知"}
            placeholderTextColor={ui.placeholder} value={query} onChangeText={setQuery}
            returnKeyType="search" autoCapitalize="none" autoCorrect={false} style={styles.searchInput} />
          {!!query && <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" onPress={() => setQuery("")} hitSlop={8}>
            <Ionicons name="close-circle" size={17} color={ui.secondaryIcon} />
          </Pressable>}
        </View>
      )}
      <View style={styles.listViewport}>
        {chatClient && (
          <View style={[styles.listViewport, section !== "chats" && styles.hiddenPane]}>
            <ConversationList client={chatClient} ownerId={ownerId} draftStore={draftStore}
              active={active && section === "chats"} onChat={onChat} onOpenSupport={onOpenSupport}
              supportUnread={supportUnread} onOpenCompanionProfile={onOpenCompanionProfile}
              inbox={inbox} searchQuery={query} onPreferences={onPreferences} onRead={onRead} />
          </View>
        )}
        <View style={[styles.listViewport, section !== "notices" && styles.hiddenPane]}>
          <UnifiedNotices api={api} viewer={viewer} active={active && section === "notices"} query={query}
            companions={companions} onCommunity={onCommunityTarget} onLife={onLife} onRead={onRead} />
        </View>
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

function ConversationList({ client, ownerId, draftStore, active, onChat, onOpenCompanionProfile, onOpenSupport, supportUnread,
  inbox, searchQuery, onPreferences, onRead }: {
  client: ChatClient;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  active: boolean;
  onChat: (chat: Chat) => void;
  onOpenCompanionProfile?: (companionId: string, chatId?: string) => void;
  onOpenSupport?: () => void;
  supportUnread: number;
  inbox: ConversationInbox;
  searchQuery: string;
  onPreferences: (prefs: ChatPreferenceMap) => void;
  onRead: () => void;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const styles = useThemedStyles(createStyles);
  const { items, error, refreshing, refresh, forget } = inbox;
  const [supportLatest, setSupportLatest] = useState<SupportMessage>();
  const support = onOpenSupport ? client.support : undefined;
  const [prefs, setPrefs] = useState<ChatPreferenceMap>(EMPTY_CHAT_PREFERENCES);
  const [menuChat, setMenuChat] = useState<Chat | null>(null);
  const [deleteChat, setDeleteChat] = useState<Chat | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletionPending = useRef(false);
  const [toast, setToast] = useState("");
  const swipeRow = useRef<OpenSwipeRow | undefined>(undefined);
  const [, bumpDraftRevision] = useState(0);
  const prefsRef = useRef<ChatPreferenceMap | undefined>(undefined);
  const [prefsReady, setPrefsReady] = useState(false);
  const [prefsReadFailed, setPrefsReadFailed] = useState(false);
  const [prefsSaveFailed, setPrefsSaveFailed] = useState(false);
  const [prefsRetry, setPrefsRetry] = useState(0);
  const prefsKey = ownerId ? chatPrefsStorageKey(ownerId) : undefined;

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
  useEffect(() => { closeSwipe(); }, [closeSwipe, searchQuery]);
  useEffect(() => { onPreferences(prefs); }, [onPreferences, prefs]);

  async function confirmDelete() {
    if (!deleteChat || deletionPending.current) return;
    const id = deleteChat.id;
    deletionPending.current = true;
    setDeleting(true);
    try {
      await client.deleteChat(id);
      forget(id);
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
    if (!active || !support) return;
    let current = true;
    void support().then(page => { if (current) setSupportLatest(page.items[0]); })
      .catch(() => { /* The official row still opens the conversation for retry. */ });
    return () => { current = false; };
  }, [active, support, supportUnread, refreshing]);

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

  return (
    <View style={styles.listViewport}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => closeSwipe()}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={ui.accent}
          onRefresh={() => { closeSwipe(); void refresh(true); }} />}
      >
        {error && !items && <GlassEmptyState icon="cloud-offline-outline" title={error} actionLabel="重试"
          onAction={() => void refresh(true)} compact />}
        {prefsSaveFailed && <View>
          <Text accessibilityRole="alert" style={styles.errorText}>会话偏好暂未保存。</Text>
          <Button label="重试保存" onPress={() => { if (prefsRef.current) saveChatPrefs(prefsRef.current); }} />
        </View>}
        {!items && !error && <DewdropLoader size="sm" label="正在读取会话" />}

        {rows.length > 0 && (
          <View>
            {rows.map((chat) => {
              if (!chat) return (
                <PressableScale
                  key="official-support"
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel={unreadLabel("打开官方对话", supportUnread)}
                  onPress={() => { closeSwipe(); onOpenSupport?.(); }}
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
              const fallbackPreview = conversationSummary(last);
              const timeStr = formatShortTime(last?.sentAt ?? chat.activeAt);
              const pref = prefs[chat.id];
              const isPinned = pref?.pinned === true;
              const isMuted = pref?.muted === true;
              const hasUnread = Boolean(chat.unreadCount && chat.unreadCount > 0);
              const member = chat.direct ? chat.members[0] : undefined;
              const openChat = () => { closeSwipe(); onChat(chat); };
              const openMenu = () => { closeSwipe(); Keyboard.dismiss(); setMenuChat(chat); };
              const openProfile = member && onOpenCompanionProfile
                ? () => { closeSwipe(); onOpenCompanionProfile(member.companionId, chat.id); }
                : undefined;
              return (
                <ConversationSwipeRow
                  key={chat.id}
                  isPinned={isPinned}
                  isMuted={isMuted}
                  glassTint={glassTint}
                  onTogglePin={() => updateChatPref(chat.id, { pinned: !isPinned })}
                  onToggleMute={() => updateChatPref(chat.id, { muted: !isMuted })}
                  id={chat.id}
                  ownSwipe={ownSwipe}
                  releaseSwipe={releaseSwipe}
                  closeOther={closeSwipe}
                  onDelete={() => { Keyboard.dismiss(); setDeleteChat(chat); }}
                >
                  <PressableScale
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
                      <StableAvatar entityId={member?.companionId ?? chat.id} name={title} role="companion" uri={member?.avatar} size={46} />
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
          <GlassEmptyState icon="search-outline" title="未找到匹配的会话。" compact />
        )}

        {items?.length === 0 && rows.length === 0 && trimmedQuery === "" && (
          <GlassEmptyState
            icon="chatbubbles-outline"
            title="还没有会话"
            compact
          />
        )}

        <Pressable accessible={false} style={styles.listSpacer} onPress={() => closeSwipe()} />
      </ScrollView>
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
            <Text style={styles.menuFootnote}>设置仅保存在当前设备。免打扰会收起新消息横幅并淡化未读提示。</Text>
          </View>
        )}
      </BottomSheet>

      <GlassConfirmSheet visible={deleteChat !== null} busy={deleting} danger title="删除会话"
        message="删除后无法恢复这段聊天记录。" confirmLabel="删除"
        onClose={() => setDeleteChat(null)} onConfirm={() => void confirmDelete()} />
      <TopGlassToast message={toast || undefined} onHide={() => setToast("")} />
    </View>
  );
}

const SWIPE_WIDTH = 174;
const BACK_EDGE_WIDTH = 24;

function ConversationSwipeRow({ id, children, isPinned, isMuted, glassTint, onTogglePin, onToggleMute, onDelete,
  ownSwipe, releaseSwipe, closeOther }: {
  id: string;
  children: ReactNode;
  isPinned: boolean;
  isMuted: boolean;
  glassTint: "light" | "dark";
  onTogglePin: () => void;
  onToggleMute: () => void;
  onDelete: () => void;
  ownSwipe: (row: OpenSwipeRow) => void;
  releaseSwipe: (id: string) => void;
  closeOther: (id: string) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const styles = useThemedStyles(createStyles);
  const translateX = useRef(new Animated.Value(0)).current;
  const settledOpen = useRef(false);
  const drag = useRef<{ start: number; crossed: boolean } | null>(null);
  const [exposed, setExposed] = useState(false);

  const snap = useCallback((open: boolean) => {
    drag.current = null;
    settledOpen.current = open;
    setExposed(open);
    if (!open) releaseSwipe(id);
    const toValue = open ? -SWIPE_WIDTH : 0;
    if (reducedMotion) translateX.setValue(toValue);
    else Animated.spring(translateX, {
      toValue, speed: 25, bounciness: 0, useNativeDriver: Platform.OS !== "web", isInteraction: false,
    }).start();
  }, [id, reducedMotion, releaseSwipe, translateX]);

  useEffect(() => () => { releaseSwipe(id); translateX.stopAnimation(); }, [id, releaseSwipe, translateX]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, moveX }) =>
      Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.6
      && (dx < 0 || (settledOpen.current && moveX - dx > BACK_EDGE_WIDTH)),
    onPanResponderGrant: () => {
      const gesture = { start: settledOpen.current ? -SWIPE_WIDTH : 0, crossed: false };
      drag.current = gesture;
      ownSwipe({ id, close: () => snap(false) });
      translateX.stopAnimation(value => {
        if (drag.current === gesture) gesture.start = value;
      });
    },
    onPanResponderMove: (_, { dx }) => {
      const gesture = drag.current;
      if (!gesture) return;
      const value = Math.max(-SWIPE_WIDTH, Math.min(0, gesture.start + dx));
      translateX.setValue(value);
      if (value <= -SWIPE_WIDTH / 2 && !gesture.crossed) {
        gesture.crossed = true;
        if (!settledOpen.current) hapticImpactLight();
      }
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      const gesture = drag.current;
      if (gesture) snap(vx < -0.45 || (vx <= 0.45 && gesture.start + dx < -SWIPE_WIDTH / 2));
    },
    onPanResponderTerminate: () => { if (drag.current) snap(false); },
  }), [id, ownSwipe, snap, translateX]);

  const actionsOpacity = translateX.interpolate({ inputRange: [-SWIPE_WIDTH, -16, 0], outputRange: [1, 0.35, 0], extrapolate: "clamp" });
  const actionsOffset = useMemo(() => Animated.add(translateX, SWIPE_WIDTH), [translateX]);
  const actions = [
    { label: isPinned ? "取消置顶" : "置顶", icon: isPinned ? "pin" : "pin-outline", onPress: onTogglePin },
    { label: isMuted ? "取消免打扰" : "免打扰", icon: isMuted ? "notifications-outline" : "notifications-off-outline", onPress: onToggleMute },
    { label: "删除", icon: "trash-outline", onPress: onDelete, danger: true },
  ] as const;
  return (
    <View style={styles.swipeContainer} onTouchStart={() => closeOther(id)}>
      <Animated.View pointerEvents={exposed ? "auto" : "none"} accessibilityElementsHidden={!exposed}
        importantForAccessibility={exposed ? "auto" : "no-hide-descendants"}
        style={[styles.swipeActions, { opacity: actionsOpacity, transform: [{ translateX: actionsOffset }] }]}>
        {actions.map(action => (
          <PressableScale key={action.icon} haptic="selection" accessibilityRole="button" accessibilityLabel={action.label}
            onPress={() => { snap(false); action.onPress(); }} style={styles.swipeOrbWrap} contentStyle={styles.swipeOrbInner}>
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name={action.icon} size={16} color={"danger" in action ? ui.danger : ui.accentInk} />
            <Text style={[styles.swipeLabel, "danger" in action && styles.danger]} numberOfLines={1}>{action.label}</Text>
          </PressableScale>
        ))}
      </Animated.View>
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
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: 11,
    gap: 12,
  },
  chatRowPinned: {
    backgroundColor: ui.background[0],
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
  errorText: { fontSize: 13, color: ui.danger, textAlign: "center" },
});
