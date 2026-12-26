import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext } from "../../../contracts/community";
import type { ClientApi, LifeEventInboxCollection, LifeEventInboxItem, OwnerCompanionSummary } from "../contracts";
import type { CommunityTarget } from "../state/navigation";
import { communityRequestKey } from "../community/client";
import { StableAvatar } from "../components/StableAvatar";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { TopGlassToast } from "../components/TopGlassToast";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";
import Ionicons from "@expo/vector-icons/Ionicons";
import { communityNoticePost, likedBy } from "./community-notice";
import { groupNotices, noticeSummary, relativeMessageTime } from "./message-refinements";
import { communityNoticeLabel, communityNoticeTarget, readAllNotices, type BeginNoticeRead, type NoticeReadSource } from "./notice-read";

type Notice = {
  id: string;
  name: string;
  description: string;
  summary?: string;
  reviewSender?: string;
  likedPost?: string;
  source: NoticeReadSource;
  avatarId: string;
  avatar?: string | null;
  role: "companion" | "owner";
  createdAt: string;
  readAt?: string | null;
  open: (grouped?: boolean) => void;
  acknowledge: () => Promise<void>;
};

type Page = { source: NoticeReadSource; items: Notice[]; next?: PageLoader };
type PageLoader = () => Promise<Page>;

/** A first page holds all there is up to its last row. What the list has between those and the page has not was taken away, with its post. */
const isGone = (item: Notice, { source, items, next }: Page) => item.source === source && !items.some(row => row.id === item.id)
  && (!next || Date.parse(item.createdAt) > Date.parse(items.at(-1)?.createdAt ?? ""));

export function UnifiedNotices({ api, viewer, active, visible = true, query, companions, onCommunity, onLife, onRead, onOptimisticRead }: {
  api: ClientApi;
  viewer: ActorContext;
  active: boolean;
  /** False while a page opened from here is in front: the list stays behind it, with its place kept. */
  visible?: boolean;
  query: string;
  companions: OwnerCompanionSummary[];
  onCommunity: (target: CommunityTarget) => void;
  onLife: (item: LifeEventInboxItem, grouped?: boolean) => void;
  onOptimisticRead: BeginNoticeRead;
  onRead: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<Notice[]>();
  const rows = useRef(items);
  rows.current = items;
  const [nextPages, setNextPages] = useState<PageLoader[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState(false);
  const [toast, setToast] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  const marking = useRef(new Set<string>());
  const [optimistic, setOptimistic] = useState<ReadonlySet<string>>(() => new Set());
  const confirmedReads = useRef(new Set<string>());
  const callbacks = useRef({ onCommunity, onLife, companions, onRead });
  callbacks.current = { onCommunity, onLife, companions, onRead };
  const { id, kind } = viewer;

  const merge = useCallback((previous: Notice[], added: Notice[]) => {
    const index = new Map(previous.map(item => [item.id, item]));
    for (const item of added) {
      index.set(item.id, confirmedReads.current.has(item.id) ? { ...item, readAt: item.readAt ?? item.createdAt } : item);
    }
    return Array.from(index.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, []);

  const firstPages = useCallback(() => {
    const community = api.community;
    const identity = { id, kind };
    async function loadCommunity(cursor?: string): Promise<Page> {
      const page = await community!.notifications(identity, cursor);
      return {
        source: "community",
        items: page.items.map(note => ({
          id: `community:${note.id}`, name: note.actor.displayName, source: "community",
          description: [communityNoticeLabel(note), communityNoticePost(note)].filter(Boolean).join(" · "), summary: noticeSummary(note),
          likedPost: note.kind === "LIKE" ? note.postId ?? undefined : undefined,
          avatarId: note.actor.id, avatar: note.actor.avatar, role: note.actor.kind === "AI" ? "companion" : "owner",
          createdAt: note.createdAt, readAt: note.readAt,
          open: () => callbacks.current.onCommunity(communityNoticeTarget(note)),
          acknowledge: async () => { await community!.readNotification(identity, note.id, communityRequestKey()); },
        })),
        next: page.nextCursor && page.nextCursor !== cursor ? () => loadCommunity(page.nextCursor!) : undefined,
      };
    }
    async function loadOwner(cursor?: NonNullable<LifeEventInboxCollection["nextCursor"]>): Promise<Page> {
      const page = await api.lifeEventInbox(cursor);
      return {
        source: "ownerInbox",
        items: page.items.map(item => {
          const companion = callbacks.current.companions.find(row => row.companionId === item.companionId);
          const name = companion?.displayName || "小家";
          return {
            id: `life:${item.id}`, name, description: noticeSummary({ summary: item.title }) ?? "小家通知", summary: noticeSummary(item), source: "ownerInbox",
            reviewSender: item.kind === "AGENT_DRAFT" || item.linkedObject?.type === "AGENT_DRAFT" ? item.companionId : undefined,
            avatarId: item.companionId, avatar: companion?.avatar, role: "companion",
            createdAt: item.createdAt, readAt: item.readAt,
            open: grouped => callbacks.current.onLife(item, grouped),
            acknowledge: async () => { await api.acknowledgeLifeEvent(item.id); },
          };
        }),
        next: page.nextCursor && (page.nextCursor.beforeId !== cursor?.beforeId || page.nextCursor.beforeCreatedAt !== cursor?.beforeCreatedAt)
          ? () => loadOwner(page.nextCursor!) : undefined,
      };
    }
    const loaders: PageLoader[] = [];
    if (community) loaders.push(() => loadCommunity());
    if (kind === "OWNER") loaders.push(() => loadOwner());
    return loaders;
  }, [api, id, kind]);

  /** "start": the first pages take the place of the list. "top": whatever is new goes above it. "more": older pages go below. */
  const load = useCallback(async (loaders: PageLoader[], how: "start" | "top" | "more", manual = false) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    if (manual) setRefreshing(true);
    const results = await Promise.allSettled(loaders.map(read => read()));
    pending.current = false;
    if (!mounted.current) return;
    const failed = results.some(result => result.status === "rejected");
    const successful = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    const known = new Set(rows.current?.map(item => item.id));
    // A full page of unknown rows may have others behind it that nobody read yet: then the list starts over.
    if (how === "top" && (failed || successful.every(page => !page.next || page.items.some(item => known.has(item.id))))) {
      setItems(previous => merge((previous ?? []).filter(item => !successful.some(page => isGone(item, page))), successful.flatMap(page => page.items)));
      setBusy(false);
      return;
    }
    if (successful.length > 0 || !failed) {
      // Keep the other source's rows if one service fails during a refresh.
      setItems(previous => merge(how !== "more" && !failed ? [] : previous ?? [], successful.flatMap(page => page.items)));
    }
    setNextPages(results.flatMap((result, index) => {
      if (result.status === "rejected") return [loaders[index]];
      return result.value.next ? [result.value.next] : [];
    }));
    setFailure(failed);
    setBusy(false);
    setRefreshing(false);
    if (manual) callbacks.current.onRead();
  }, [merge]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const away = useRef(true);
  useEffect(() => {
    if (!active) away.current = true;
    if (!active || !visible) return;
    void load(firstPages(), away.current || !rows.current ? "start" : "top");
    away.current = false;
  }, [active, visible, firstPages, load]);

  const applyRead = (item: Notice) => {
    confirmedReads.current.add(item.id);
    setItems(previous => previous?.map(row => row.id === item.id ? item : row));
  };

  function open(group: Notice[]) {
    for (const item of group) {
      if (item.readAt || marking.current.has(item.id) || confirmedReads.current.has(item.id)) continue;
      marking.current.add(item.id);
      const settle = onOptimisticRead(item.source);
      void item.acknowledge().then(() => {
        if (mounted.current) applyRead({ ...item, readAt: new Date().toISOString() });
        settle(true);
      }, () => settle(false)).finally(() => {
        marking.current.delete(item.id);
        if (mounted.current) setOptimistic(new Set(marking.current));
      });
    }
    setOptimistic(new Set(marking.current));
    group[0].open(group.length > 1);
  }

  async function markAllRead() {
    if (pending.current || !items) return;
    pending.current = true;
    setBusy(true);
    const { read, failed } = await readAllNotices(items, {
      community: api.community && (before => api.community!.readNotifications({ id, kind }, before)),
      ownerInbox: kind === "OWNER" ? before => api.readLifeEventInbox(before) : undefined,
    });
    pending.current = false;
    if (!mounted.current) return;
    setBusy(false);
    const isRead = (item: Notice) => !item.readAt && Date.parse(item.createdAt) <= Date.parse(read.get(item.source) ?? "");
    for (const item of items) if (isRead(item)) confirmedReads.current.add(item.id);
    setItems(previous => previous?.map(item => isRead(item) ? { ...item, readAt: item.createdAt } : item));
    if (read.size) callbacks.current.onRead();
    if (failed) setToast("部分通知暂时无法标为已读，请重试。");
  }

  const search = query.trim().toLowerCase();
  const shown = items && groupNotices(items).filter(group => group.some(item =>
    `${item.name} ${item.description} ${item.summary ?? ""}`.toLowerCase().includes(search)));
  return (
    <View style={styles.viewport}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={ui.accent} onRefresh={() => void load(firstPages(), "start", true)} />}>
        {items && (items.length > 0 || nextPages.length > 0) && (
          <View style={styles.toolbar}>
            <Pressable accessibilityRole="button" disabled={busy || (!items.some(item => !item.readAt && !optimistic.has(item.id)) && nextPages.length === 0)}
              onPress={() => void markAllRead()} hitSlop={6}
              style={({ pressed }) => pressed && styles.pressed}>
              <Text style={[styles.action, busy && styles.secondary]}>全部已读</Text>
            </Pressable>
          </View>
        )}
        {!items && busy && <DewdropLoader size="sm" label="正在读取通知" />}
        {failure && <GlassEmptyState icon="cloud-offline-outline" title="部分通知暂时无法读取"
          actionLabel="重试" onAction={() => void load(firstPages(), "start")} compact />}
        {!failure && shown?.length === 0 && <GlassEmptyState icon={search ? "search-outline" : "notifications-outline"}
          title={search ? "未找到匹配的通知" : "暂时没有通知"} compact />}
        {shown?.map(group => {
          const item = group[0];
          const grouped = group.length > 1;
          const unread = group.some(note => !note.readAt && !optimistic.has(note.id));
          const { name, description } = item.likedPost ? likedBy(group)
            : { name: item.name, description: grouped ? `有 ${group.length} 条动态等你审核` : item.description };
          const summary = !grouped && item.summary !== description ? item.summary : undefined;
          const time = relativeMessageTime(item.createdAt);
          return (
            <Pressable key={item.id} accessibilityRole="button" onPress={() => open(group)}
              accessibilityLabel={[name, description, summary, unread && "未读"].filter(Boolean).join("，")}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <StableAvatar entityId={item.avatarId} name={item.name} role={item.role} uri={item.avatar} size={42} />
              <View style={styles.copy}>
                <View style={styles.rowHeading}>
                  <Text numberOfLines={1} style={styles.name}>{name}</Text>
                  {!!time && <Text style={styles.time}>{time}</Text>}
                </View>
                <Text numberOfLines={1} style={styles.secondary}>{description}</Text>
                {summary && <Text numberOfLines={2} style={styles.secondary}>{summary}</Text>}
              </View>
              {unread && <View style={styles.dot} />}
              {grouped && item.reviewSender && <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />}
            </Pressable>
          );
        })}
        {nextPages.length > 0 && !failure && (
          busy ? <DewdropLoader size="sm" /> : <Pressable accessibilityRole="button" style={styles.more} onPress={() => void load(nextPages, "more")}>
            <Text style={styles.action}>加载更多</Text>
          </Pressable>
        )}
      </ScrollView>
      <TopGlassToast message={toast || undefined} onHide={() => setToast("")} />
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  viewport: { flex: 1 },
  content: { paddingTop: 4, paddingBottom: CHROME.scrollBottomClearance + 16 },
  toolbar: { minHeight: 38, alignItems: "flex-end", justifyContent: "center", paddingHorizontal: CHROME.screenInset },
  action: { color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: CHROME.screenInset, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line, minHeight: 60 },
  pressed: { opacity: 0.65 },
  copy: { flex: 1, gap: 3 },
  rowHeading: { flexDirection: "row", alignItems: "center", gap: 8 },
  time: { color: ui.muted, fontSize: 12 },
  name: { flex: 1, color: ui.ink, fontSize: 15, fontWeight: "700" },
  secondary: { color: ui.muted, fontSize: 13 },
  dot: { width: 7, height: 7, borderRadius: RADIUS.pill, backgroundColor: ui.danger },
  more: { padding: 16, alignItems: "center" },
});
