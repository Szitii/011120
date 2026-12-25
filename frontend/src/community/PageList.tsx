import { useMemo, type ReactNode } from "react";
import { FlatList, RefreshControl, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { CommunityPost } from "../../../contracts/community.ts";
import { DewdropLoader } from "../components/DewdropLoader";
import { CommunityButton as Button, useCommunityStyles } from "../components/kit.tsx";
import { useThemedStyles } from "../theme/SkinProvider";
import { buildCommunityCells, INITIAL_FEED_CELLS } from "./feed-layout";
import { createLocalStyles } from "./screen-styles";
import type { CommunityPageState } from "./useCommunityPage";
import type { useKeptList } from "./useKeptScroll";
import type { PageRead } from "./usePageRead";

const NO_POSTS: CommunityPost[] = [];

/**
 * The one list of a page: `children` stand above the posts and scroll with them. `feed`: laid out like the feed, with
 * this in place of a header. `paused`: reaching the end does not read on by itself.
 */
export function PageList({ page, reading, place, posts = NO_POSTS, renderPost, feed, wide = false, nextCursor = reading.data?.rows.nextCursor, paused = false, contentStyle, children }: {
  page: CommunityPageState;
  reading: PageRead;
  place: ReturnType<typeof useKeptList>;
  posts?: CommunityPost[];
  renderPost?: (post: CommunityPost, index: number) => ReactNode;
  feed?: { status: ReactNode };
  wide?: boolean;
  nextCursor?: string | null;
  paused?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const localStyles = useThemedStyles(createLocalStyles);
  const s = useCommunityStyles();
  const { visible, busy, error, failedRead, store } = page;
  const { loading, load, refreshing, refresh } = reading;
  const isFeed = feed !== undefined;
  const cells = useMemo(() => buildCommunityCells(posts, isFeed), [posts, isFeed]);
  return (
    <FlatList
      ref={place.ref}
      style={[{ flex: 1 }, wide && localStyles.profileWidth]}
      ListHeaderComponentStyle={wide && localStyles.profileWidth}
      data={cells}
      keyExtractor={item => item.kind === "post" ? store.getStablePostRenderKey(item.post.id) : item.key}
      removeClippedSubviews={isFeed ? false : undefined}
      initialNumToRender={isFeed ? INITIAL_FEED_CELLS : undefined}
      renderItem={({ item, index }) => item.kind === "post"
        ? <View style={[localStyles.fullWidthPost, wide && localStyles.profileWidth]}>{renderPost?.(item.post, index)}</View>
        : item.kind === "status" ? <>{feed?.status}</> : null}
      ListFooterComponent={nextCursor ? <Button disabled={loading || busy} label={loading ? "正在加载…" : error ? "重试加载更多" : "加载更多"} onPress={() => void load(nextCursor)} /> : undefined}
      onEndReached={() => { if (visible && !paused && nextCursor && !loading && !busy && !error && !failedRead) void load(nextCursor); }}
      onEndReachedThreshold={0.4}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor="transparent"
          colors={["transparent"]}
          progressBackgroundColor="transparent"
        />
      }
      contentContainerStyle={[s.content, s.feedContent, (isFeed || wide) && localStyles.feedContent, wide && localStyles.profileWidth, contentStyle]}
      onScroll={place.onScroll}
      scrollEventThrottle={16}
      ListHeaderComponent={isFeed ? undefined : <View style={localStyles.statusStack}>{children}</View>}
    />
  );
}

/** The name of a page without a top bar. */
export function ListTitle({ children }: { children: string }) {
  const localStyles = useThemedStyles(createLocalStyles);
  return <View style={localStyles.subHeader}><Text style={localStyles.subTitle}>{children}</Text></View>;
}

export function PageLoader() {
  return <DewdropLoader size="sm" accessibilityLabel="正在加载社区" />;
}
