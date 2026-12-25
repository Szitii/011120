import { useMemo } from "react";
import type { CommunityPost } from "../../../../contracts/community.ts";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { PageFrame } from "../PageFrame";
import { ListTitle, PageList, PageLoader } from "../PageList";
import { withoutRow, type PostRows } from "../post-rows";
import { useCommunityPage, type CommunityScreenProps } from "../useCommunityPage";
import { useKeptList } from "../useKeptScroll";
import { usePageErrors } from "../usePageErrors";
import { usePageRead, type PageSource } from "../usePageRead";
import { usePostActions } from "../usePostActions";
import { remembered, usePostRows } from "../usePostRows";

const EMPTY_POSTS: CommunityPost[] = [];

/** The posts this identity keeps. */
export function BookmarksPage(props: CommunityScreenProps) {
  const page = useCommunityPage(props);
  const { client, viewer, store, error } = page;
  const reading = usePageRead(page, useMemo<PageSource<{ rows: PostRows }> | undefined>(() => client && {
    async read({ list }) {
      const { bookmarks } = client;
      if (!bookmarks) throw new Error("Bookmarks unavailable.");
      return { rows: await list(cursor => bookmarks(viewer, cursor)) };
    },
    settle: (next, started) => remembered(store, next, started),
  }, [client, store, viewer.kind, viewer.id]));
  const { data, setData, loading } = reading;
  usePostRows(page, setData);
  const place = useKeptList(page.visible);
  const posts = data?.rows.items ?? EMPTY_POSTS;
  const { renderPost, shareSheet } = usePostActions(page, { posts, loading, inFeed: false,
    onUnkept: id => setData(previous => previous && { rows: withoutRow(previous.rows, id) }) });
  const { notices, toast } = usePageErrors(page, reading);

  return (
    <PageFrame>
      <PageList page={page} reading={reading} place={place} posts={posts} renderPost={renderPost}>
        <ListTitle>我的收藏</ListTitle>
        {notices}
        {loading && <PageLoader />}
        {!loading && !error && data && posts.length === 0 && !data.rows.nextCursor
          && <GlassEmptyState icon="bookmark-outline" title="当前身份还没有收藏动态。" compact />}
      </PageList>
      {toast}
      {shareSheet}
    </PageFrame>
  );
}
