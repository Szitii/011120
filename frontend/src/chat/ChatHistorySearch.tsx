import { opticalIcon } from "../components/optical-icon";
import { mergeChatMessages } from "./chat-recall";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { Chat, ChatMessage } from "../../../contracts/chat";
import { safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";
import type { ChatClient } from "./client";
import { highlightHistory, historyKeyword, historyMatches, historySummary, type HistoryFilter, type HistorySelection } from "./history-search";
import { chatDay, chatTimeDivider } from "./message-time";

const SEARCH_DELAY_MS = 180;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const ALL: HistoryFilter = { type: "all" };
const FILTERS = [
  { key: "date", label: "按日期", icon: "calendar-outline" },
  { key: "media", label: "图片与视频", icon: "images-outline" },
  { key: "forwarded", label: "转发的动态", icon: "paper-plane-outline" },
] as const;

export function ChatHistorySearch({ client, chatId, ownerId, ownerName, ownerAvatar, onBack, onSelect }: {
  client: ChatClient;
  chatId: string;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string | null;
  onBack: () => void;
  onSelect: (selection: HistorySelection) => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [input, setInput] = useState("");
  const [filter, setFilter] = useState<HistoryFilter>(ALL);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [items, setItems] = useState<ChatMessage[]>([]);
  const [chat, setChat] = useState<Chat>();
  const [loading, setLoading] = useState(false);
  /** The day the search has got back to. */
  const [reached, setReached] = useState("");
  const [more, setMore] = useState(true);
  const [error, setError] = useState("");
  const history = useRef<ChatMessage[]>([]);
  const seenCursors = useRef(new Set<string>());
  const cursor = useRef<string | null | undefined>(undefined);
  const version = useRef(0);
  const pending = useRef(false);
  const active = useRef(false);
  const keyword = historyKeyword(input);
  const searching = !!keyword || filter.type !== "all";
  const matches = useMemo(() => searching ? items.filter(item =>
    !client.isMessageRecalled?.(item.id) && historyMatches(item, keyword, filter)) : [],
  [client, filter, items, keyword, searching]);
  const oldest = items.at(-1);
  const crossedDay = filter.type === "date" && oldest !== undefined && Date.parse(oldest.sentAt) < filter.start;
  const canContinue = more && !crossedDay;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; version.current++; pending.current = false; };
  }, []);

  const stop = useCallback(() => {
    if (!pending.current) return;
    version.current++;
    pending.current = false;
    setLoading(false);
    setItems(history.current);
  }, []);

  // Back through the history until something is found, the day is passed or the first message is reached.
  const scan = useCallback(async (term: string, scope: HistoryFilter) => {
    if (pending.current || cursor.current === null || !active.current) return;
    pending.current = true;
    const request = ++version.current;
    setLoading(true);
    setError("");
    try {
      while (true) {
        const token = cursor.current;
        const page = await client.getChat(chatId, token ?? undefined);
        if (request !== version.current) return;
        if (token) seenCursors.current.add(token);
        cursor.current = page.nextCursor && !seenCursors.current.has(page.nextCursor) ? page.nextCursor : null;
        setMore(cursor.current !== null);
        setChat(current => current ?? page.chat);
        const known = new Set(history.current.map(item => item.id));
        history.current = mergeChatMessages(history.current, page.items, client.isMessageRecalled, client.isShareUnavailable);
        const last = page.items.at(-1);
        if (last) setReached(chatDay(new Date(last.sentAt)));
        if (cursor.current === null || page.items.some(item => !known.has(item.id) && historyMatches(item, term, scope))
          || (scope.type === "date" && page.items.some(item => Date.parse(item.sentAt) < scope.start))) break;
      }
    } catch (failure) {
      if (request === version.current) setError(safeClientMessage(failure).title);
    } finally {
      if (request === version.current) {
        pending.current = false;
        setLoading(false);
        // Drawn once, not for every page: a long history has hundreds.
        setItems(history.current);
      }
    }
  }, [chatId, client]);

  useEffect(() => {
    // What was being looked for is not looked for any more.
    stop();
    if (!searching) return;
    const timer = setTimeout(() => {
      const local = history.current;
      if (!local.some(item => historyMatches(item, keyword, filter))
        && !(filter.type === "date" && local.some(item => Date.parse(item.sentAt) < filter.start))) void scan(keyword, filter);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [filter, keyword, scan, searching, stop]);

  function chooseFilter(key: typeof FILTERS[number]["key"]) {
    Keyboard.dismiss();
    setError("");
    if (key === "date") {
      setFilter(ALL);
      setCalendarOpen(value => !value);
    } else {
      setCalendarOpen(false);
      setFilter(filter.type === key ? ALL : { type: key });
    }
  }

  function chooseDay(day: number) {
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    setFilter({ type: "date", start: +new Date(year, monthIndex, day), end: +new Date(year, monthIndex, day + 1) });
    setCalendarOpen(false);
  }

  function showCalendar() {
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const today = new Date();
    const currentMonth = year === today.getFullYear() && monthIndex === today.getMonth();
    return <View style={styles.calendarPanel}>
      <View style={styles.monthBar}>
        <CommunityButton label="‹" accessibilityLabel="上个月" onPress={() => setMonth(new Date(year, monthIndex - 1, 1))} />
        <Text style={styles.title}>{year} 年 {monthIndex + 1} 月</Text>
        <CommunityButton label="›" accessibilityLabel="下个月" disabled={currentMonth} onPress={() => setMonth(new Date(year, monthIndex + 1, 1))} />
      </View>
      <View style={styles.calendar}>
        {WEEKDAYS.map(day => <Text key={day} style={[styles.day, styles.weekday]}>{day}</Text>)}
        {Array.from({ length: month.getDay() }, (_, index) => <View key={`blank-${index}`} style={styles.day} />)}
        {Array.from({ length: new Date(year, monthIndex + 1, 0).getDate() }, (_, index) => {
          const day = index + 1;
          const disabled = currentMonth && day > today.getDate();
          return <Pressable key={day} style={styles.day} disabled={disabled} accessibilityRole="button"
            accessibilityLabel={`${year}年${monthIndex + 1}月${day}日`} onPress={() => chooseDay(day)}>
            <Text style={[styles.title, disabled && styles.disabledDay]}>{day}</Text>
          </Pressable>;
        })}
      </View>
    </View>;
  }

  function renderResult({ item }: { item: ChatMessage }) {
    const own = item.companionId === null;
    const member = chat?.members.find(candidate => candidate.companionId === item.companionId);
    const name = own ? ownerName : member?.displayName ?? "家机";
    const summary = historySummary(item);
    const parts = highlightHistory(summary, keyword);
    const head = parts[0];
    if (parts.length > 1 && !head.matched && Array.from(head.text).length > 28) {
      head.text = `…${Array.from(head.text).slice(-28).join("")}`;
    }
    return <Pressable accessibilityRole="button" style={({ pressed }) => [styles.result, pressed && styles.pressed]}
      onPress={() => {
        Keyboard.dismiss();
        onSelect({ id: item.id, items: history.current, nextCursor: cursor.current ?? null });
      }}>
      <StableAvatar entityId={own ? ownerId : item.companionId ?? name} name={name} role={own ? "owner" : "companion"}
        uri={own ? ownerAvatar : member?.avatar} size={38} />
      <View style={styles.resultBody}>
        <View style={styles.resultTitle}>
          <Text numberOfLines={1} style={[styles.title, styles.name]}>{name}</Text>
          <Text numberOfLines={1} style={styles.meta}>{chatTimeDivider(item.sentAt)}</Text>
        </View>
        <Text numberOfLines={2} style={styles.summary}>{parts.map((part, index) =>
          <Text key={index} style={part.matched ? styles.highlight : undefined}>{part.text}</Text>)}</Text>
      </View>
    </Pressable>;
  }

  return <View style={styles.root}>
    <View style={styles.header}>
      <PressableScale accessibilityRole="button" accessibilityLabel="返回聊天设置" haptic="selection"
        onPress={() => { Keyboard.dismiss(); onBack(); }} style={styles.back} contentStyle={styles.backInner}>
        <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons name="chevron-back" size={20} color={ui.ink} />
      </PressableScale>
      <View style={styles.searchCapsule}>
        <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons name="search-outline" size={17} color={ui.muted} />
        <TextInput autoFocus autoCapitalize="none" autoCorrect={false} returnKeyType="search" maxLength={200}
          accessibilityLabel="搜索聊天记录" placeholder="搜索聊天记录" placeholderTextColor={ui.placeholder}
          value={input} onChangeText={value => { setInput(value); setError(""); }} style={styles.input}
          onSubmitEditing={() => { if (searching && !matches.length && canContinue) void scan(keyword, filter); }} />
        {!!input && <Pressable accessibilityRole="button" accessibilityLabel="清除搜索词" hitSlop={8} style={styles.clear}
          onPress={() => { setInput(""); setError(""); }}>
          <Ionicons name="close" size={14} color={ui.muted} />
        </Pressable>}
      </View>
    </View>
    <FlatList
      data={matches}
      keyExtractor={item => item.id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      renderItem={renderResult}
      contentContainerStyle={styles.content}
      ListHeaderComponent={!keyword || filter.type !== "all" || calendarOpen ? <View style={styles.filters}>
        {!keyword || calendarOpen ? <View style={styles.chips}>
          {FILTERS.map(({ key, label, icon }) => {
            const selected = filter.type === key || (key === "date" && calendarOpen);
            return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => chooseFilter(key)}
              style={[styles.chip, selected && styles.chipSelected]}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name={icon} size={15} style={icon === "paper-plane-outline" ? opticalIcon(icon, 15) : undefined} color={ui.secondaryIcon} />
              <Text style={styles.chipLabel}>{label}</Text>
            </Pressable>;
          })}
        </View> : null}
        {calendarOpen && showCalendar()}
        {filter.type === "date" && <CommunityButton label={`${new Date(filter.start).toLocaleDateString("zh-CN")} · 清除筛选`}
          selected onPress={() => setFilter(ALL)} />}
        {keyword && filter.type !== "all" && filter.type !== "date" && <CommunityButton
          label={`${FILTERS.find(item => item.key === filter.type)?.label} · 清除筛选`} selected onPress={() => setFilter(ALL)} />}
      </View> : undefined}
      ListEmptyComponent={searching && !loading && !error && !canContinue
        ? <GlassEmptyState icon="search-outline" title="未找到匹配的聊天记录" compact /> : undefined}
      ListFooterComponent={searching ? <View style={styles.footer}>
        {loading ? <>
          <DewdropLoader size="sm" label={reached ? `正在找…已翻到${reached}` : "正在查找聊天记录"} />
          <CommunityButton label="停止" onPress={stop} />
        </> : error ? <GlassEmptyState icon="cloud-offline-outline" title={error} actionLabel="重试"
              onAction={() => void scan(keyword, filter)} compact />
            : canContinue ? <>
              {!!reached && <Text style={styles.meta}>已翻到{reached}</Text>}
              <CommunityButton label="继续查找更早记录" onPress={() => void scan(keyword, filter)} />
            </> : null}
      </View> : undefined}
    />
  </View>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: CHROME.screenInset, paddingVertical: 8 },
  back: { width: 42, height: 42, borderRadius: RADIUS.pill },
  backInner: { flex: 1, justifyContent: "center", alignItems: "center" },
  searchCapsule: { flex: 1, minWidth: 0, minHeight: 42, flexDirection: "row", alignItems: "center", gap: 7,
    paddingHorizontal: 12, borderRadius: RADIUS.pill },
  input: { position: "relative", flex: 1, minWidth: 0, minHeight: 42, fontSize: 15, color: ui.ink },
  clear: { width: 22, height: 22, borderRadius: RADIUS.pill, backgroundColor: ui.accentWash, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: CHROME.screenInset, paddingBottom: 20 },
  filters: { paddingVertical: 10, gap: 10, alignItems: "flex-start" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, borderRadius: RADIUS.pill },
  chipSelected: { backgroundColor: ui.accentWash },
  chipLabel: { fontSize: 13, color: ui.ink },
  calendarPanel: { width: "100%", gap: 8, padding: 10, backgroundColor: ui.background[0], borderRadius: RADIUS.cardInner },
  monthBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  calendar: { flexDirection: "row", flexWrap: "wrap" },
  day: { width: "14.285%", minHeight: 36, alignItems: "center", justifyContent: "center" },
  weekday: { color: ui.muted, textAlign: "center", textAlignVertical: "center", paddingTop: 8 },
  disabledDay: { opacity: 0.4 },
  result: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 58, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  resultBody: { flex: 1, minWidth: 0, gap: 4 },
  resultTitle: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { color: ui.ink, fontSize: 14, fontWeight: "600" },
  name: { flex: 1 },
  meta: { color: ui.muted, fontSize: 11 },
  summary: { color: ui.ink, fontSize: 13.5, lineHeight: 19 },
  highlight: { color: ui.topicInk, backgroundColor: ui.topicWash, fontWeight: "700" },
  pressed: { opacity: 0.68 },
  footer: { alignItems: "center", gap: 8, paddingVertical: 12 },
});
