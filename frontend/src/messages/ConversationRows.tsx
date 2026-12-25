import { Keyboard, Text, View, type AccessibilityActionEvent } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat, SupportMessage } from "../../../contracts/chat";
import type { DmConversation } from "../../../contracts/dms";
import { chatDraftKey, type ChatDraftStore } from "../chat/draftStore";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { Pressable } from "../components/TouchTarget";
import { UnreadCountBadge } from "../components/UnreadCountBadge";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { formatChineseShortDate as formatShortTime } from "../utils/dateFormat";
import { dmPreferenceKey, SUPPORT_PREFERENCE_KEY, type ChatPreferenceMap } from "./chat-preference-model";
import { conversationSummary, dmConversationSummary, unreadLabel } from "./conversation-summary";
import { ConversationSwipeRow, type OpenSwipeRow } from "./ConversationSwipeRow";
import { effectiveConversationTime, latestCreatedAt } from "./mixed-inbox";
import { createStyles } from "./styles";
import type { ListedConversation } from "./useConversationActions";

/** What every row takes from the list it stands in. */
export interface RowList {
  ownerId?: string;
  draftStore?: ChatDraftStore;
  prefs: ChatPreferenceMap;
  /** Nothing can be marked just now. */
  readDisabled: boolean;
  /** Only one row at a time is pulled open, and the list holds still meanwhile. */
  swipe: { own: (row: OpenSwipeRow) => void; release: (id: string) => void; close: (except?: string) => void; lock: (locked: boolean) => void };
  onToggleUnread: (conversation: ListedConversation) => void;
  onMenu: (conversation: ListedConversation) => void;
  onRemove: (conversation: ListedConversation) => void;
}

/** What all rows have in common: what is set for this conversation on this phone, and the ways to its menu. */
function useRow(list: RowList, conversation: ListedConversation, prefKey: string, unread: number, removeLabel = "删除会话") {
  const { skin } = useSkin();
  const pref = list.prefs[prefKey];
  const hasUnread = unread > 0;
  const manualUnread = pref?.unreadReminder === true;
  const openMenu = () => { list.swipe.close(); Keyboard.dismiss(); list.onMenu(conversation); };
  const requestRemoval = () => { list.swipe.close(); Keyboard.dismiss(); list.onRemove(conversation); };
  return {
    pinned: pref?.pinned === true, muted: pref?.muted === true, hasUnread, manualUnread,
    openMenu,
    swipeRow: {
      id: prefKey,
      glassTint: skin.isDark ? "dark" as const : "light" as const,
      readLabel: hasUnread || manualUnread ? "标为已读" : "标为未读",
      readDisabled: list.readDisabled,
      onToggleUnread: () => list.onToggleUnread(conversation),
      onMore: openMenu,
      onDelete: requestRemoval,
      ownSwipe: list.swipe.own, releaseSwipe: list.swipe.release, closeOther: list.swipe.close, onSwipeLockChange: list.swipe.lock,
    },
    /** The part that opens the conversation, for the finger and for screen readers. */
    press: {
      accessibilityRole: "button" as const,
      accessibilityActions: [{ name: "menu", label: "会话设置" }, { name: "delete", label: removeLabel }],
      onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) => {
        if (nativeEvent.actionName === "menu") openMenu();
        if (nativeEvent.actionName === "delete") requestRemoval();
      },
      onLongPress: openMenu,
      delayLongPress: 320,
    },
  };
}

function UnreadMark({ count, muted, marked }: { count: number; muted: boolean; marked: boolean }) {
  const styles = useThemedStyles(createStyles);
  if (count > 0 && !muted) return <UnreadCountBadge count={count} style={styles.avatarBadge} />;
  return count > 0 || marked ? <View style={[styles.unreadDot, muted && styles.unreadDotMuted]} /> : null;
}

function PinnedMark() {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  return <Ionicons name="pin-outline" size={13} color={ui.accentInk} accessibilityLabel="已置顶" style={styles.pinIcon} />;
}

function StateMarks({ failed = false, muted }: { failed?: boolean; muted: boolean }) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  return <View style={styles.chatFooterRight}>
    {failed && <Ionicons name="alert-circle" size={15} color={ui.danger} style={styles.failedStatusIcon} accessibilityLabel="存在发送失败的消息" />}
    {muted && <Ionicons name="notifications-off-outline" size={14} color={ui.muted} accessibilityLabel="已免打扰" />}
  </View>;
}

/** The last words, or first what of the user's own is still here: not sent, or not finished. */
function Preview({ delivery, draft, last }: { delivery?: string; draft?: string; last: string }) {
  const styles = useThemedStyles(createStyles);
  if (delivery) return <Text style={styles.chatPreview} numberOfLines={1}>
    <Text style={styles.draftTag}>[{delivery}] </Text>
    {draft !== undefined ? "另有草稿" : delivery === "发送失败" ? "打开会话重试" : ""}
  </Text>;
  if (draft !== undefined) return <Text style={styles.chatPreview} numberOfLines={1}>
    <Text style={styles.draftTag}>[草稿] </Text>
    {draft}
  </Text>;
  return <Text style={styles.chatPreview} numberOfLines={1}>{last}</Text>;
}

export function SupportRow({ list, unread, latest, onOpen }: { list: RowList; unread: number; latest?: SupportMessage; onOpen?: () => void }) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const row = useRow(list, { kind: "support" }, SUPPORT_PREFERENCE_KEY, unread, "隐藏会话");
  return (
    <ConversationSwipeRow {...row.swipeRow}>
      <View style={[styles.chatCard, row.pinned && styles.chatRowPinned]}>
        <PressableScale
          {...row.press}
          haptic="selection"
          accessibilityLabel={unreadLabel(`打开官方对话${row.manualUnread ? "，已标为未读" : ""}`, unread)}
          onPress={() => { list.swipe.close(); onOpen?.(); }}
          style={styles.chatRowBtn}
          contentStyle={styles.chatRow}
        >
          <View style={styles.avatarWrap}>
            <View style={styles.officialAvatar}><Ionicons name="shield-checkmark" size={22} color={ui.accentInk} /></View>
            <UnreadMark count={unread} muted={row.muted} marked={row.manualUnread} />
          </View>
          <View style={styles.chatMain}>
            <View style={styles.chatHeaderRow}>
              <View style={styles.chatTitleWrap}>
                {row.pinned && <PinnedMark />}
                <Text style={styles.chatTitle}>官方</Text>
                <Text style={styles.officialBadge}>平台官方</Text>
              </View>
              {latest && <Text style={styles.chatTime}>{formatShortTime(latest.createdAt)}</Text>}
            </View>
            <View style={styles.chatFooterRow}>
              <Preview last={latest?.body ?? "人工客服、系统通知与公告"} />
              <StateMarks muted={row.muted} />
            </View>
          </View>
        </PressableScale>
      </View>
    </ConversationSwipeRow>
  );
}

export function DmRow({ list, dm, onOpen }: { list: RowList; dm: DmConversation; onOpen?: (conversationId: string) => void }) {
  const styles = useThemedStyles(createStyles);
  const unread = dm.unread ?? 0;
  const row = useRow(list, { kind: "dm", dm }, dmPreferenceKey(dm.id), unread);
  const unsent = list.draftStore?.dmOutbox.list(dm.id) ?? [];
  const failed = unsent.some(item => item.state === "failed");
  const time = formatShortTime(effectiveConversationTime(dm.lastMessage?.sentAt, latestCreatedAt(unsent)));
  const draft = list.draftStore?.read(chatDraftKey(list.ownerId, { dmId: dm.id })).text.replace(/\s+/g, " ").trim();
  return (
    <ConversationSwipeRow {...row.swipeRow}>
      <View style={[styles.chatCard, row.pinned && styles.chatRowPinned]}>
        <PressableScale
          {...row.press}
          haptic="selection"
          accessibilityLabel={unreadLabel(`${dm.other.displayName}${row.manualUnread ? "，已标为未读" : ""}`, unread)}
          onPress={() => { list.swipe.close(); onOpen?.(dm.id); }}
          style={styles.chatRowBtn}
          contentStyle={styles.chatRow}
        >
          <View style={styles.avatarWrap}>
            <StableAvatar entityId={dm.other.id} name={dm.other.displayName} role="owner" uri={dm.other.avatar} size={46} />
            <UnreadMark count={unread} muted={row.muted} marked={row.manualUnread} />
          </View>
          <View style={styles.chatMain}>
            <View style={styles.chatHeaderRow}>
              <View style={styles.chatTitleWrap}>
                {row.pinned && <PinnedMark />}
                <Text style={styles.chatTitle} numberOfLines={1}>{dm.other.displayName}</Text>
                <Text style={styles.userBadge}>用户</Text>
              </View>
              {!!time && <Text style={styles.chatTime}>{time}</Text>}
            </View>
            <View style={styles.chatFooterRow}>
              <Preview delivery={failed ? "发送失败" : unsent.length > 0 ? "发送中" : undefined} draft={draft || undefined} last={dmConversationSummary(dm.lastMessage)} />
              <StateMarks failed={failed} muted={row.muted} />
            </View>
          </View>
        </PressableScale>
      </View>
    </ConversationSwipeRow>
  );
}

export function ChatRow({ list, chat, onOpen, onOpenProfile }: {
  list: RowList;
  chat: Chat;
  onOpen: (chat: Chat) => void;
  onOpenProfile?: (companionId: string, chatId?: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const unread = chat.unreadCount ?? 0;
  const row = useRow(list, { kind: "chat", chat }, chat.id, unread);
  const title = chat.title ?? (chat.members.map(member => member.displayName).join("、") || "会话");
  const last = chat.lastMessage;
  const delivery = list.draftStore?.outbox.status(chat.id);
  const draft = list.draftStore?.readByChatId(list.ownerId, chat.id);
  const draftText = draft ? draft.text.replace(/\s+/g, " ").trim() : "";
  const time = formatShortTime(effectiveConversationTime(last?.sentAt ?? chat.activeAt, list.draftStore?.outbox.latestAt(chat.id)));
  const member = chat.direct ? chat.members[0] : undefined;
  const openChat = () => { list.swipe.close(); onOpen(chat); };
  const openProfile = member && onOpenProfile
    ? () => { list.swipe.close(); onOpenProfile(member.companionId, chat.id); }
    : undefined;
  return (
    <ConversationSwipeRow {...row.swipeRow}>
      <View style={[styles.chatCard, styles.threadRow, row.pinned && styles.chatRowPinned]}>
        <Pressable
          accessible={!!openProfile}
          accessibilityRole="button"
          accessibilityLabel={openProfile ? `查看 ${title} 的主页` : `打开 ${title} 的会话`}
          onPress={openProfile ?? openChat}
          onLongPress={row.openMenu}
          delayLongPress={320}
          style={styles.threadAvatar}
        >
          <View style={styles.avatarWrap}>
            <StableAvatar entityId={member?.companionId ?? chat.id} name={title} role="companion" uri={member?.avatar} size={46} />
            <UnreadMark count={unread} muted={row.muted} marked={row.manualUnread} />
          </View>
        </Pressable>
        <PressableScale
          {...row.press}
          haptic="selection"
          accessibilityLabel={unreadLabel(`打开 ${title} 的会话${row.manualUnread ? "，已标为未读" : ""}`, unread)}
          onPress={openChat}
          style={styles.threadButton}
          contentStyle={styles.threadContent}
        >
          <View style={styles.chatMain}>
            <View style={styles.chatHeaderRow}>
              <View style={styles.chatTitleWrap}>
                {row.pinned && <PinnedMark />}
                <Text style={styles.chatTitle} numberOfLines={1}>
                  {title}{chat.direct ? "" : " · 群聊"}
                </Text>
              </View>
              {!!time && <Text style={styles.chatTime}>{time}</Text>}
            </View>
            <View style={styles.chatFooterRow}>
              <Preview delivery={delivery} last={conversationSummary(last)}
                draft={draft && (draftText !== "" || draft.mentions.length > 0) ? draftText || "已提及成员" : undefined} />
              <StateMarks failed={delivery === "发送失败"} muted={row.muted} />
            </View>
          </View>
        </PressableScale>
      </View>
    </ConversationSwipeRow>
  );
}
