import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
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
import { communityNoticeLabel, communityNoticeTarget, readLoadedNotices } from "./notice-read";

type Notice = {
  id: string;
  name: string;
  description: string;
  avatarId: string;
  avatar?: string | null;
  role: "companion" | "owner";
  createdAt: string;
  readAt?: string | null;
  open: () => void;
  acknowledge: () => Promise<void>;
};

type Page = { items: Notice[]; next?: PageLoader };
type PageLoader = () => Promise<Page>;

export function UnifiedNotices({ api, viewer, active, query, companions, onCommunity, onLife, onRead }: {
  api: ClientApi;
  viewer: ActorContext;
  active: boolean;
  query: string;
  companions: OwnerCompanionSummary[];
  onCommunity: (target: CommunityTarget) => void;
  onLife: (item: LifeEventInboxItem) => void;
  onRead: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<Notice[]>();
  const [nextPages, setNextPages] = useState<PageLoader[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState(false);
  const [toast, setToast] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  const marking = useRef(new Set<string>());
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
        items: page.items.map(note => ({
          id: `community:${note.id}`, name: note.actor.displayName, description: communityNoticeLabel(note),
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
        items: page.items.map(item => {
          const companion = callbacks.current.companions.find(row => row.companionId === item.companionId);
          const name = companion?.displayName || "小家";
          return {
            id: `life:${item.id}`, name, description: item.title,
            avatarId: item.companionId, avatar: companion?.avatar, role: "companion",
            createdAt: item.createdAt, readAt: item.readAt,
            open: () => callbacks.current.onLife(item),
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

  const load = useCallback(async (loaders: PageLoader[], replace = false, manual = false) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    if (manual) setRefreshing(true);
    const results = await Promise.allSettled(loaders.map(read => read()));
    pending.current = false;
    if (!mounted.current) return;
    const failed = results.some(result => result.status === "rejected");
    const successful = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    if (successful.length > 0 || !failed) {
      // Keep the other source's rows if one service fails during a refresh.
      setItems(previous => merge(replace && !failed ? [] : previous ?? [], successful.flatMap(page => page.items)));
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
  useEffect(() => {
    if (active) void load(firstPages(), true);
  }, [active, firstPages, load]);

  const applyRead = (item: Notice) => {
    confirmedReads.current.add(item.id);
    setItems(previous => previous?.map(row => row.id === item.id ? item : row));
  };

  function open(item: Notice) {
    if (!item.readAt && !marking.current.has(item.id) && !confirmedReads.current.has(item.id)) {
      marking.current.add(item.id);
      void item.acknowledge().then(() => {
        if (mounted.current) {
          applyRead({ ...item, readAt: new Date().toISOString() });
          callbacks.current.onRead();
        }
      }).catch(() => {
        if (mounted.current) setToast("暂时无法标为已读，请重试。");
      }).finally(() => marking.current.delete(item.id));
    }
    item.open();
  }

  async function markAllRead() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    let unread = items ?? [];
    let loaders = nextPages;
    let failed = false;
    try {
      while (loaders.length && mounted.current) {
        const results = await Promise.allSettled(loaders.map(read => read()));
        const successful = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
        unread = merge(unread, successful.flatMap(page => page.items));
        loaders = successful.flatMap(page => page.next ? [page.next] : []);
        if (results.some(result => result.status === "rejected")) {
          failed = true;
          break;
        }
      }
      if (!mounted.current) return;
      setItems(unread);
      if (!failed) setNextPages([]);
      const result = await readLoadedNotices(
        unread.filter(item => !marking.current.has(item.id) && !confirmedReads.current.has(item.id)),
        async item => { await item.acknowledge(); return { ...item, readAt: new Date().toISOString() }; },
        () => mounted.current,
        applyRead,
      );
      if (mounted.current && result.succeeded > 0) callbacks.current.onRead();
      if (mounted.current && (failed || result.failed > 0)) setToast("部分通知暂时无法标为已读，请重试。");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const search = query.trim().toLowerCase();
  const shown = items?.filter(item => `${item.name} ${item.description}`.toLowerCase().includes(search));
  return (
    <View style={styles.viewport}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={ui.accent} onRefresh={() => void load(firstPages(), true, true)} />}>
        {items && (items.length > 0 || nextPages.length > 0) && (
          <View style={styles.toolbar}>
            <Pressable accessibilityRole="button" disabled={busy || (!items.some(item => !item.readAt) && nextPages.length === 0)}
              onPress={() => void markAllRead()} hitSlop={6}
              style={({ pressed }) => pressed && styles.pressed}>
              <Text style={[styles.action, busy && styles.secondary]}>全部已读</Text>
            </Pressable>
          </View>
        )}
        {!items && busy && <DewdropLoader size="sm" label="正在读取通知" />}
        {failure && <GlassEmptyState icon="cloud-offline-outline" title="部分通知暂时无法读取"
          actionLabel="重试" onAction={() => void load(firstPages(), true)} compact />}
        {!failure && shown?.length === 0 && <GlassEmptyState icon={search ? "search-outline" : "notifications-outline"}
          title={search ? "未找到匹配的通知" : "暂时没有通知"} compact />}
        {shown?.map(item => (
          <Pressable key={item.id} accessibilityRole="button" disabled={busy} onPress={() => open(item)}
            accessibilityLabel={`${item.name}，${item.description}${item.readAt ? "" : "，未读"}`}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
            <StableAvatar entityId={item.avatarId} name={item.name} role={item.role} uri={item.avatar} size={42} />
            <View style={styles.copy}>
              <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
              <Text numberOfLines={2} style={styles.secondary}>{item.description}</Text>
            </View>
            {!item.readAt && <View style={styles.dot} />}
          </Pressable>
        ))}
        {nextPages.length > 0 && !failure && (
          busy ? <DewdropLoader size="sm" /> : <Pressable accessibilityRole="button" style={styles.more} onPress={() => void load(nextPages)}>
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
  name: { color: ui.ink, fontSize: 15, fontWeight: "700" },
  secondary: { color: ui.muted, fontSize: 13 },
  dot: { width: 7, height: 7, borderRadius: RADIUS.pill, backgroundColor: ui.danger },
  more: { padding: 16, alignItems: "center" },
});
