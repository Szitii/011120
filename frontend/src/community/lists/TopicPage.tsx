import { useMemo } from "react";
import { View } from "react-native";
import type { CommunityPost } from "../../../../contracts/community.ts";
import { DewdropLoader } from "../../components/DewdropLoader";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { ScreenSkeleton } from "../../theme/ScreenSkeleton";
import { useThemedStyles } from "../../theme/SkinProvider";
import { PageFrame, PageHeader } from "../PageFrame";
import { PageList } from "../PageList";
import type { PostRows } from "../post-rows";
import { createLocalStyles } from "../screen-styles";
import { useCommunityPage, type CommunityTargetProps } from "../useCommunityPage";
import { useKeptList } from "../useKeptScroll";
import { usePageErrors } from "../usePageErrors";
import { usePageRead, type PageSource } from "../usePageRead";
import { usePostActions } from "../usePostActions";
import { remembered, usePostRows } from "../usePostRows";

const EMPTY_POSTS: CommunityPost[] = [];

/** The posts under one #话题. */
export function TopicPage({ target, ...props }: CommunityTargetProps<{ type: "topic" }>) {
  const page = useCommunityPage(props);
  const { client, viewer, store, ownUnavailable, onBack } = page;
  const localStyles = useThemedStyles(createLocalStyles);
  const reading = usePageRead(page, useMemo<PageSource<{ rows: PostRows }> | undefined>(() => client && {
    read: async ({ list }) => ({ rows: await list(cursor => client.feed(viewer, { mode: "LATEST", filter: "ALL", cursor, topic: target.topic })) }),
    settle: (next, started) => remembered(store, next, started),
  }, [client, store, viewer.kind, viewer.id, target]));
  const { data, loading, refreshing } = reading;
  usePostRows(page, reading.setData);
  const place = useKeptList(page.visible);
  const posts = data?.rows.items ?? EMPTY_POSTS;
  const { renderPost, shareSheet } = usePostActions(page, { posts, loading, inFeed: true });
  const { inPage, notices, toast } = usePageErrors(page, reading, { listed: posts.length > 0 });
  const empty = !loading && data !== undefined && posts.length === 0;

  return (
    <PageFrame feed>
      <PageHeader title={`#${target.topic}`} onBack={onBack} />
      <PageList page={page} reading={reading} place={place} posts={posts} renderPost={renderPost} feed={{
        status: ((loading && !data) || empty || ownUnavailable || inPage || refreshing) && (
          <View style={localStyles.feedStatus}>
            {refreshing && (
              <View style={localStyles.refreshBanner}>
                <DewdropLoader size="sm" accessibilityLabel="正在刷新" />
              </View>
            )}
            {notices}
            {loading && !data && <ScreenSkeleton variant="feed" label="正在加载社区动态" />}
            {empty && !inPage && <GlassEmptyState icon="chatbubbles-outline" title="这个话题还没有可见动态。" compact />}
          </View>
        ),
      }} />
      {toast}
      {shareSheet}
    </PageFrame>
  );
}
