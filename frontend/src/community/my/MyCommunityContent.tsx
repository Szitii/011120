import { CommunityRequestScope } from "../request-scope";
import type { PostStore } from "../postReactionStore";
import { mergeRows, readPages } from "../read-pages";
import { useThemedStyles } from "../../theme/SkinProvider";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Pressable } from "../../components/TouchTarget";
import { ApiProblemError, safeClientMessage } from "../../api/errors";
import type { ActorContext, CommunityPost } from "../../../../contracts/community";
import { AuthPostImage } from "../PostImage";
import { CommunityButton } from "../../components/kit";
import type { CommunityClient } from "../client";
import { useSkin } from "../../theme/SkinProvider";
import { CHROME } from "../../theme/layoutTokens";
import type { ProfileContentTab } from "../../components/ProfileContentHeader";
import { useReducedMotion } from "../../theme/motionTokens";
import { DewdropLoader } from "../../components/DewdropLoader";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { createStyles } from "../../components/page-styles";
import { formatChineseRelativeDate } from "../../utils/dateFormat";

function ProfilePostEntrance({ index, reduced, children }: { index: number; reduced: boolean; children: React.ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.timing(progress, {
      toValue: 1, duration: 270, delay: Math.min(index, 6) * 40, useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [index, progress, reduced]);
  return <Animated.View style={!reduced && {
    opacity: progress,
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
  }}>{children}</Animated.View>;
}

export function MyCommunityContent({ store, visible, client, actorKind, actorId, authorId, tab, revision, refreshTick, onOpenPost }: {
  store: PostStore;
  visible: boolean;
  client: CommunityClient;
  actorKind: ActorContext["kind"];
  actorId: string;
  authorId?: string;
  tab: ProfileContentTab;
  revision: number;
  refreshTick: number;
  onOpenPost: (postId: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const { textSize } = useSkin();
  const [contentWidth, setContentWidth] = useState(0);
  const tileWidth = (contentWidth - CHROME.gridGap) / 2;
  const twoColumns = tab !== "posts" && tileWidth >= 140 && fontScale < 1.35 && textSize !== "extra";
  const scope = useRef(new CommunityRequestScope());
  const [page, setPage] = useState<{ items: CommunityPost[]; nextCursor: string | null }>();
  const rows = useRef(page?.items);
  rows.current = page?.items;
  const pagesRead = useRef(1);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<{ message: string; cursor?: string }>();

  const load = useCallback(async (cursor?: string, depth = 1) => {
    const current = scope.current.begin();
    const viewer = { kind: actorKind, id: actorId };
    setLoading(true);
    setFailed(undefined);
    try {
      const { items, nextCursor, pages } = await readPages<CommunityPost>(next => tab === "bookmarks" ? client.bookmarks!(viewer, next)
        : tab === "likes" ? client.liked!(viewer, next) : client.feed(viewer, { authorId, cursor: next }), { cursor, depth, current });
      if (!current()) return;
      pagesRead.current = cursor ? pagesRead.current + 1 : pages;
      setPage(previous => ({ items: cursor && previous ? mergeRows(previous.items, items) : items, nextCursor }));
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiProblemError && (error.status === 401 || error.status === 403 || error.status === 404)) setPage(undefined);
      // Only a server without the route answers this list with a 404.
      setFailed({ message: tab === "likes" && error instanceof ApiProblemError && error.status === 404
        ? "服务器更新后才能查看这份列表。" : safeClientMessage(error).title, cursor });
    } finally {
      if (current()) setLoading(false);
    }
  }, [client, actorKind, actorId, authorId, tab]);

  // What is done to a post on any page shows here too: taken off, it leaves this list. Put on, only the server knows where it belongs.
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const own = `${actorKind}:${actorId}`;
    const listed = tab === "bookmarks" ? "bookmarkedByMe" : tab === "likes" ? "likedByMe" : undefined;
    const change = (update: (items: CommunityPost[]) => CommunityPost[]) =>
      setPage(previous => previous && { ...previous, items: update(previous.items) });
    const reactions = store.subscribePostReactions((viewerKey, id, changes) => {
      if (viewerKey !== own) return;
      if (listed && changes[listed] === false) change(items => items.filter(item => item.id !== id));
      else if (rows.current?.some(item => item.id === id)) change(items => items.map(item => item.id === id ? { ...item, ...changes } : item));
      else if (listed && changes[listed]) setMissing(true);
    });
    const removals = store.subscribePrependedPosts((viewerKey, event) => {
      if (viewerKey === own && event.type === "remove") change(items => items.filter(item => item.id !== event.tempId));
    });
    return () => { reactions(); removals(); };
  }, [store, actorKind, actorId, tab]);
  useEffect(() => {
    if (!visible || !missing) return;
    setMissing(false);
    void load(undefined, pagesRead.current);
  }, [visible, missing, load]);

  const unread = useRef(false);
  unread.current = failed !== undefined && !failed.cursor;
  useEffect(() => {
    if (visible && unread.current) void load(undefined, pagesRead.current);
  }, [visible, load]);

  const available = tab === "bookmarks" ? !!client.bookmarks : tab !== "likes" || !!client.liked;
  useEffect(() => {
    setPage(undefined);
    pagesRead.current = 1;
  }, [actorKind, actorId, authorId, tab]);
  const refreshed = useRef(refreshTick);
  useEffect(() => {
    if (!available) return;
    // Pulled down by hand it starts over. A change elsewhere keeps the place.
    void load(undefined, refreshed.current === refreshTick ? pagesRead.current : 1);
    refreshed.current = refreshTick;
    const requests = scope.current;
    return () => requests.invalidate();
  }, [available, load, revision, refreshTick]);

  if (!available) return <Text style={styles.myContentNote}>此版本还不能查看这份列表。</Text>;
  const next = page?.nextCursor;
  const empty = tab === "posts" ? "暂无动态" : tab === "bookmarks" ? "暂无收藏" : "还没有赞过动态";

  const tiles = page?.items.map((post, index) => {
    const images = post.media?.filter(item => item.kind === "IMAGE") ?? [];
    const firstImage = images[0];
    const artwork = firstImage && (
      <View style={[styles.myThumbnail, twoColumns && styles.myGridCover]}>
        <AuthPostImage path={firstImage.path} alt={firstImage.alt} postId={post.id}
          publicMedia={post.visibility === "PUBLIC"} resolveMedia={client.postMediaSource}
          cacheScope={`${actorKind}:${actorId}`} style={StyleSheet.absoluteFill} />
        {images.length > 1 && <Text style={styles.myThumbnailCount}>+{images.length - 1}</Text>}
      </View>
    );
    return (
      <ProfilePostEntrance key={post.id} index={index} reduced={reducedMotion}>
        <Pressable accessibilityRole="button" onPress={() => onOpenPost(post.id)}
          style={({ pressed }) => [styles.privateHomeRecordRow, twoColumns && styles.myGridCard, pressed && styles.myRowPressed]}>
          {twoColumns && artwork}
          <View style={twoColumns ? styles.myGridText : styles.privateHomeRecordText}>
            {tab !== "posts" && <Text numberOfLines={1} style={styles.recordAuthor}>{post.author.displayName}</Text>}
            <Text style={styles.privateHomeRecordTitle} numberOfLines={twoColumns && !firstImage ? 5 : 3}>
              {post.body.trim() || (images.length ? `${images.length} 张照片` : "查看动态")}
            </Text>
            <Text style={styles.privateHomeRecordCaption}>
              {[formatChineseRelativeDate(post.createdAt), post.likeCount > 0 && `${post.likeCount} 个赞`,
                post.commentsCount > 0 && `${post.commentsCount} 条评论`].filter(Boolean).join("  ·  ")}
            </Text>
          </View>
          {!twoColumns && artwork}
        </Pressable>
      </ProfilePostEntrance>
    );
  }) ?? [];

  return (
    <View style={styles.privateHomeRecordList}>
      {tab === "bookmarks" && <Text style={styles.myContentNote}>只有你能看到自己的收藏。</Text>}
      {tab === "likes" && <Text style={styles.myContentNote}>只有你能看到这份列表，按点赞时间排列。已删除或不再对你可见的动态不会出现。</Text>}
      <View onLayout={event => setContentWidth(event.nativeEvent.layout.width)}
        style={twoColumns ? styles.myContentGrid : styles.myContentColumn}>
        {twoColumns ? [0, 1].map(column => (
          <View key={column} style={[styles.myContentColumn, { width: tileWidth }]}>
            {tiles.filter((_, index) => index % 2 === column)}
          </View>
        )) : tiles}
      </View>
      {!failed && page?.items.length === 0 && !next && <GlassEmptyState icon="albums-outline" title={empty} compact />}
      {loading && !page && <DewdropLoader size="sm" accessibilityLabel="正在加载个人内容" />}
      {failed && <>
        <Text accessibilityRole="alert" style={styles.myContentNote}>{failed.message}</Text>
        <CommunityButton label="重试" onPress={() => void load(failed.cursor, failed.cursor ? 1 : pagesRead.current)} />
      </>}
      {!failed && next && <CommunityButton disabled={loading} label={loading ? "正在加载…" : "加载更多"} onPress={() => void load(next)} />}
    </View>
  );
}
