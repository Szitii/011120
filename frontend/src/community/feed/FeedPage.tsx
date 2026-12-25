import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { CommunityPost } from "../../../../contracts/community.ts";
import { DewdropLoader } from "../../components/DewdropLoader";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { CommunityButton as Button, useCommunityStyles } from "../../components/kit.tsx";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import { PressableScale } from "../../components/PressableScale";
import { TopGlassToast } from "../../components/TopGlassToast";
import { useConnectionIssue } from "../../state/useConnectionIssue";
import { ScreenSkeleton } from "../../theme/ScreenSkeleton";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../../theme/layoutTokens";
import { useReducedMotion } from "../../theme/motionTokens";
import { buildCommunityCells, compactModes, FEED_STICKY_INDICES, INITIAL_FEED_CELLS, type CommunityCell } from "../feed-layout";
import type { FeedScrollTab } from "../feed-scroll.ts";
import { PageFrame } from "../PageFrame";
import { createLocalStyles } from "../screen-styles";
import { useCommunityPage, type CommunityScreenProps } from "../useCommunityPage";
import { useKeptScroll } from "../useKeptScroll";
import { usePostActions } from "../usePostActions";
import { FeedTabs } from "./FeedTabs";
import { useFeedBuckets } from "./useFeedBuckets";

const EMPTY_POSTS: CommunityPost[] = [];

/** The community tab: 推荐 and 关注, each with its own rows and its own place. */
export function FeedPage(props: CommunityScreenProps) {
  const page = useCommunityPage(props);
  const {
    store, visible, own, ownUnavailable, active, error, setError, notice, setNotice,
    initialScrollY = 0, feedBottomClearance, renderFeedHeader, onOpenCreationPlaza, onBringCompanion, onScroll,
  } = page;
  const localStyles = useThemedStyles(createLocalStyles);
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const connectionIssue = useConnectionIssue();
  const lists = { RECOMMENDED: useRef<FlatList<CommunityCell>>(null), FOLLOWING: useRef<FlatList<CommunityCell>>(null) };
  const [refreshing, setRefreshing] = useState(false);
  const lastSave = useRef(0);
  const [modesPinned, setModesPinned] = useState(() => compactModes(initialScrollY, false));
  const modesPinnedRef = useRef(modesPinned);
  const { mode, setMode, load, buckets, offered, bucket: latest, keepOffset, clearError } = useFeedBuckets(page);
  const wasHidden = useKeptScroll(visible, () => {
    lists[mode].current?.scrollToOffset({ offset: latest(mode).scrollOffset, animated: false });
  }, mode);
  const posts = buckets[mode].data?.items ?? EMPTY_POSTS;
  const cells = {
    RECOMMENDED: useMemo(() => buildCommunityCells(buckets.RECOMMENDED.data?.items ?? EMPTY_POSTS, true), [buckets.RECOMMENDED.data?.items]),
    FOLLOWING: useMemo(() => buildCommunityCells(buckets.FOLLOWING.data?.items ?? EMPTY_POSTS, true), [buckets.FOLLOWING.data?.items]),
  };
  const { renderPost, shareSheet } = usePostActions(page, { posts, loading: false, inFeed: true });

  function updateModesPinned(offset: number) {
    const pinned = compactModes(offset, modesPinnedRef.current);
    if (pinned === modesPinnedRef.current) return;
    modesPinnedRef.current = pinned;
    setModesPinned(pinned);
  }

  async function refresh() {
    if (latest(mode).loading || refreshing) return;
    setRefreshing(true);
    try {
      await load(mode);
    } finally {
      if (active.current) setRefreshing(false);
    }
  }

  function feedToTop() {
    keepOffset(mode, 0);
    updateModesPinned(0);
    onScroll(0);
    lists[mode].current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
  }

  function openTab(tab: FeedScrollTab) {
    const offset = latest(tab).scrollOffset;
    updateModesPinned(offset);
    onScroll(offset);
    setMode(tab);
    requestAnimationFrame(() => {
      if (offset > 0) lists[tab].current?.scrollToOffset({ offset, animated: false });
    });
  }

  const cannotPublish = own && !own.canPublish;

  function renderStatus(tab: FeedScrollTab) {
    const bucket = buckets[tab];
    const empty = !bucket.loading && bucket.data?.items.length === 0;
    const tabError = bucket.error || error;
    const blocked = tabError !== "" && !bucket.data?.items.length;
    const turning = refreshing && mode === tab;
    if (!turning && !empty && !blocked && !cannotPublish && !(bucket.loading && !bucket.data) && !(ownUnavailable && !connectionIssue)) return null;
    return (
      <View style={localStyles.feedStatus}>
        {turning && (
          <View style={localStyles.refreshBanner}>
            <DewdropLoader size="sm" accessibilityLabel="正在刷新" />
          </View>
        )}
        {blocked && (
          bucket.error ? (
            <GlassEmptyState
              icon="cloud-offline-outline"
              title={bucket.error}
              actionLabel="重试加载社区"
              retrying={bucket.loading}
              onAction={() => void load(tab, bucket.data ? bucket.failedCursor : undefined)}
              compact
            />
          ) : (
            <Text accessibilityRole="alert" style={s.error}>{tabError}</Text>
          )
        )}
        {ownUnavailable && !connectionIssue && !blocked && (
          <View>
            <Text accessibilityRole="alert" style={s.error}>当前身份资料暂时无法加载，部分操作不可用。</Text>
            {!bucket.error && <Button label="重试读取社区资料" disabled={bucket.loading} onPress={() => void refresh()} />}
          </View>
        )}
        {cannotPublish && (
          <View style={localStyles.noticePill}>
            <Text style={s.meta}>当前家机没有发帖权限。请切回用户身份，在家机主页的「社区公开设置」检查可见范围。</Text>
          </View>
        )}
        {bucket.loading && !bucket.data && <ScreenSkeleton variant="feed" label="正在加载社区动态" />}
        {empty && !blocked && (
          <GlassEmptyState
            icon="chatbubbles-outline"
            title={tab === "FOLLOWING" ? "关注的人和家机会出现在这里。" : "还没有动态。"}
            compact
          />
        )}
        {empty && !blocked && !ownUnavailable && (
          tab === "FOLLOWING" ? <Button label="看看推荐" onPress={() => openTab("RECOMMENDED")} /> : <>
            {onBringCompanion && <Button label="带 TA 过来" primary onPress={onBringCompanion} />}
            {onOpenCreationPlaza && <Button label="逛逛创作广场" onPress={onOpenCreationPlaza} />}
          </>
        )}
      </View>
    );
  }

  function renderList(tab: FeedScrollTab) {
    const bucket = buckets[tab];
    const nextCursor = bucket.data?.nextCursor ?? null;
    const inFront = mode === tab;
    const savePlace = () => { if (inFront) onScroll(latest(tab).scrollOffset); };
    return (
      <FlatList
        key={`feed-${tab}`}
        ref={lists[tab]}
        style={{ flex: 1, display: inFront ? "flex" : "none" }}
        data={cells[tab]}
        keyExtractor={item => item.kind === "post" ? store.getStablePostRenderKey(item.post.id) : item.key}
        removeClippedSubviews={false}
        stickyHeaderIndices={FEED_STICKY_INDICES}
        contentInsetAdjustmentBehavior={feedBottomClearance !== undefined ? "never" : undefined}
        automaticallyAdjustContentInsets={feedBottomClearance === undefined}
        initialNumToRender={INITIAL_FEED_CELLS}
        renderItem={({ item, index }) => {
          if (item.kind === "modes") {
            return <FeedTabs mode={mode} pinned={modesPinned} renderHeader={renderFeedHeader} onOpenCreationPlaza={onOpenCreationPlaza}
              onSelect={next => next === mode ? feedToTop() : openTab(next)} />;
          }
          if (item.kind === "status") return renderStatus(tab);
          return <View style={localStyles.fullWidthPost}>{renderPost(item.post, index)}</View>;
        }}
        ListFooterComponent={nextCursor ? (
          <Button
            disabled={bucket.loading}
            label={bucket.loading ? "正在加载…" : bucket.error ? "重试加载更多" : "加载更多"}
            onPress={() => void load(tab, nextCursor)}
          />
        ) : undefined}
        onEndReached={() => { if (inFront && nextCursor && !bucket.loading && !bucket.error) void load(tab, nextCursor); }}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing && inFront}
            onRefresh={() => void refresh()}
            tintColor="transparent"
            colors={["transparent"]}
            progressBackgroundColor="transparent"
          />
        }
        contentContainerStyle={[s.content, s.feedContent, localStyles.feedContent,
          feedBottomClearance !== undefined && { paddingBottom: feedBottomClearance }]}
        onScroll={e => {
          if (!visible || !inFront) return;
          const offset = e.nativeEvent.contentOffset.y;
          updateModesPinned(offset);
          if (wasHidden.current) return;
          keepOffset(tab, offset);
          const now = Date.now();
          if (now - lastSave.current >= 120) {
            lastSave.current = now;
            onScroll(offset);
          }
        }}
        onScrollEndDrag={savePlace}
        onMomentumScrollEnd={savePlace}
        scrollEventThrottle={16}
      />
    );
  }

  const failure = buckets[mode].error || error;
  return (
    <PageFrame feed>
      <View style={{ flex: 1 }}>
        {renderList("RECOMMENDED")}
        {renderList("FOLLOWING")}
        {offered && (
          <PressableScale variant="capsule" haptic="impactLight" accessibilityRole="button" accessibilityLabel="看最新动态"
            onPress={() => { feedToTop(); void refresh(); }}
            style={[localStyles.latestPill, SOFT_SURFACE_SHADOW, { bottom: (feedBottomClearance ?? 0) + SPACING.gridGap }]}
            contentStyle={localStyles.latestPillInner}>
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="arrow-up" size={14} color={ui.accentInk} />
            <Text style={localStyles.latestPillText}>看最新动态</Text>
          </PressableScale>
        )}
      </View>
      <TopGlassToast
        // Over an empty tab a failed read is written in the page itself.
        message={notice || (!buckets[mode].error || posts.length > 0 ? failure : "") || undefined}
        onHide={() => {
          if (notice) setNotice("");
          else {
            setError("");
            clearError();
          }
        }}
      />
      {shareSheet}
    </PageFrame>
  );
}
