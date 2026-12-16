import { useDeferredValue, useMemo, type ComponentProps } from "react";
import { FlatList, StyleSheet, Text } from "react-native";
import { searchDmInbox } from "./mixed-inbox";
import type { DmConversation } from "../../../contracts/dms";
import { CommunityButton } from "../community/components";
import { Pressable } from "../components/TouchTarget";
import type { Chat, ChatMessage } from "../../../contracts/chat";
import type { ChatClient } from "../chat/client";
import { highlightHistory, type HistorySelection } from "../chat/history-search";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { DewdropLoader } from "../components/DewdropLoader";
import { CHROME } from "../theme/layoutTokens";
import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { searchConversations, searchSnippet } from "./global-search";
import { relativeMessageTime } from "./message-refinements";

const NO_HISTORY: ReadonlyMap<string, readonly ChatMessage[]> = new Map();
type Row =
  | { key: string; heading: string }
  | { key: string; official: true }
  | { key: string; dm: DmConversation }
  | { key: string; chat: Chat; title: string; summary?: string; selection?: HistorySelection; time?: string };

export function GlobalChatSearch({ chats, dms, onDmThread, moreDms, loadingDms, dmFailure, retryDms, error, onRefresh, client, query, onChat, onOpenSupport }: {
  chats?: readonly Chat[];
  dms: readonly DmConversation[];
  onDmThread?: (id: string) => void;
  moreDms?: () => void;
  loadingDms?: boolean;
  dmFailure?: boolean;
  retryDms: () => void;
  error?: string;
  onRefresh: () => void;
  client: ChatClient;
  query: string;
  onChat: (chat: Chat, selection?: HistorySelection) => void;
  onOpenSupport?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const deferredQuery = useDeferredValue(query);
  const { rows, keyword } = useMemo(() => {
    const results = searchConversations(chats ?? [], client.localHistory?.() ?? NO_HISTORY, deferredQuery, client.isMessageRecalled, client.isShareUnavailable);
    const rows: Row[] = [];
    const showSupport = Boolean(onOpenSupport && results.keyword && "官方 人工客服 意见反馈".includes(results.keyword));
    if (results.conversations.length || showSupport) {
      rows.push({ key: "contacts", heading: "联系人/会话" });
      if (showSupport) rows.push({ key: "official", official: true });
      for (const { chat, title, matchedMember } of results.conversations) {
        rows.push({ key: `chat:${chat.id}`, chat, title, summary: matchedMember });
      }
    }
    const people = onDmThread ? searchDmInbox(dms, deferredQuery) : [];
    if (people.length) {
      rows.push({ key: "dms", heading: "私信 · 联系人和最近一条消息" });
      for (const dm of people) rows.push({ key: "dm:" + dm.id, dm });
    }
    if (results.records.length) {
      rows.push({ key: "history", heading: "本次使用中已加载的聊天记录" });
      for (const { chat, message, summary } of results.records) {
        rows.push({
          key: `message:${chat.id}:${message.id}`, chat,
          title: chat.title || chat.members.map(member => member.displayName).join("、") || "会话",
          summary, time: relativeMessageTime(message.sentAt),
          selection: { id: message.id, target: message, items: [], nextCursor: null },
        });
      }
    }
    return { rows, keyword: results.keyword };
  }, [chats, client, onOpenSupport, deferredQuery, dms, onDmThread]);

  function highlighted(parts: ReturnType<typeof highlightHistory>, style: ComponentProps<typeof Text>["style"]) {
    return <Text numberOfLines={1} style={style}>{parts.map((part, index) => (
      <Text key={index} style={part.matched ? styles.match : undefined}>{part.text}</Text>
    ))}</Text>;
  }

  if (!chats && rows.length === 0 && error) {
    return <GlassEmptyState icon="cloud-offline-outline" title={error} actionLabel="重试" onAction={onRefresh} compact />;
  }
  if ((!chats || loadingDms) && rows.length === 0) return <DewdropLoader size="sm" accessibilityLabel="正在读取会话" />;
  return <FlatList data={rows} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
    ListFooterComponent={dmFailure ? <CommunityButton label="私信未更新，重试" onPress={retryDms} />
      : moreDms ? <CommunityButton label="继续查找更早的私信会话" disabled={loadingDms} onPress={moreDms} /> : undefined}
    ListEmptyComponent={dmFailure ? undefined : <GlassEmptyState icon="search-outline" title="会话和已加载的记录中没有匹配结果" subtitle="私信仅搜索已加载的联系人和最近一条消息。更早的家机消息可在聊天设置中查找。" compact />}
    renderItem={({ item }) => "heading" in item ? (
      <Text accessibilityRole="header" style={styles.heading}>{item.heading}</Text>
    ) : "dm" in item ? (
      <Pressable accessibilityRole="button" style={styles.row} onPress={() => onDmThread?.(item.dm.id)}>
        {highlighted(highlightHistory(item.dm.other.displayName, keyword), styles.title)}
        {!!item.dm.lastMessage?.body && highlighted(searchSnippet(item.dm.lastMessage.body, keyword), styles.secondary)}
      </Pressable>
    ) : "official" in item ? (
      <Pressable accessibilityRole="button" style={styles.row} onPress={onOpenSupport}>
        {highlighted(highlightHistory("官方人工客服", keyword), styles.title)}
        {highlighted(highlightHistory("意见反馈", keyword), styles.secondary)}
      </Pressable>
    ) : (
      <Pressable accessibilityRole="button" style={styles.row} onPress={() => onChat(item.chat, item.selection)}>
        {highlighted(highlightHistory(item.title, keyword), styles.title)}
        {!!item.summary && highlighted(searchSnippet(item.summary, keyword), styles.secondary)}
        {!!item.time && <Text style={styles.secondary}>{item.time}</Text>}
      </Pressable>
    )} />;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  content: { paddingTop: 8, paddingBottom: CHROME.scrollBottomClearance },
  heading: { color: ui.muted, fontSize: 12, fontWeight: "600", paddingHorizontal: CHROME.screenInset, paddingTop: 12 },
  row: { paddingHorizontal: CHROME.screenInset, paddingVertical: 12, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  title: { fontSize: 15, fontWeight: "600", color: ui.ink },
  secondary: { color: ui.muted, fontSize: 12 },
  match: { color: ui.accentInk, backgroundColor: ui.topicWash, fontWeight: "700" },
});
