import { formatChineseRelativeDate } from "./utils/dateFormat";
import { CommunityRequestScope } from "./community/request-scope";
import type { PostStore } from "./community/postReactionStore";
import { mergeRows, readPages } from "./community/read-pages";
import { FEED_MAX_AGE_MS } from "./community/feed-scroll";
import { useAppIsActive } from "./state/useAppIsActive";
import { useWhenShown } from "./state/useWhenShown";
import { useThemedStyles } from "./theme/SkinProvider";
import type { UiPalette } from "./theme/skinTokens";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Pressable } from "./components/TouchTarget";
import { ApiProblemError, safeClientMessage, type AgeGate } from "./adapters/real-api";
import type { ActorContext, CommunityPost, CommunityProfile } from "../../contracts/community";
import { AuthPostImage, CommunityButton, SecondaryHeading } from "./community/components";
import { type FollowDirection } from "./community/CommunityFollowList";
import { type CommunityClient } from "./community/client";
import type {
  ActiveIdentityContext,
  CompanionProfile,
  LifeContinuityCollection,
  LifeContinuityItem,
  OwnerCompanionCollection,
  OwnerCompanionSummary,
  WorldCollection,
  WorldItem,
} from "./contracts";
import { toStage1MediaPresentation } from "./media";
import { useSkin } from "./theme/SkinProvider";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW } from "./theme/layoutTokens";
import { ProfileContentHeader, type ProfileContentTab } from "./components/ProfileContentHeader";
import { ProgressiveBlurEdge } from "./components/ProgressiveBlurEdge";
import { StableAvatar } from "./components/StableAvatar";
import { ProfileCompanionRail } from "./components/ProfileCompanionRail";
import { useReducedMotion } from "./theme/motionTokens";
import { UnifiedProfileView } from "./components/UnifiedProfileView";
import { DewdropLoader } from "./components/DewdropLoader";
import { GlassEmptyState } from "./components/GlassEmptyState";
import { type CommunityPrivacy } from "./community/privacy-preferences";

export type LoadState<T> =
  | { kind: "idle" | "loading" }
  /** `unconfirmed`: kept from the last time, the server has not answered yet. */
  | { kind: "success"; value: T; unconfirmed?: true }
  | { kind: "empty" }
  | { kind: "error"; title: string; retry: boolean; suspended?: boolean; ageGate?: AgeGate };

function formatDate(value: string): string {
  return formatChineseRelativeDate(value);
}

export function identityLabel(identity?: ActiveIdentityContext, ownerNickname?: string): string {
  const subject = identity?.activeSubject;
  const name = subject?.presentation.displayName.trim();
  if (subject?.kind === "OWNER") return ownerNickname?.trim() || (name !== "Owner" && name) || "账号";
  return name || (subject ? "家机" : "账号");
}

export function WorldScreen({
  state,
  onPreviewFriend,
  isMockMode = false,
  scrollRef,
  onScroll,
  onOpenActor,
  onRetry,
}: {
  state: LoadState<WorldCollection>;
  onPreviewFriend?: () => void;
  isMockMode?: boolean;
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  onScroll: (y: number) => void;
  onOpenActor: (companionId: string) => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading />;
  if (state.kind === "empty") {
    return <Centered title="公共社区还没有可见内容" body="这里会展示真实发布或授权公开的社区记录。" />;
  }
  if (state.kind === "error") {
    return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;
  }
  if (state.kind !== "success") return <Centered title="公共社区暂时无法连接。" />;

  const items = state.value.items.filter(item => item.kind !== "ENCOUNTER_EXCERPT");

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.content}
      contentContainerStyle={styles.feed}
      onScroll={(event) => onScroll(event.nativeEvent.contentOffset.y)}
      scrollEventThrottle={100}
    >
      <View style={styles.feedHeading}>
        <Text style={styles.feedTitle}>{isMockMode ? "社区动态 · 预览" : "社区动态"}</Text>
        {onPreviewFriend && <CommunityButton label="互关好友" onPress={onPreviewFriend} glass />}
      </View>

      {items.length === 0 && (
        <View style={styles.feedEnd}><Text style={styles.tinyMuted}>已加载的记录中没有匹配内容。</Text></View>
      )}

      {items.map((item) => (
        <FeedItem
          key={item.id}
          item={item}
          onOpenActor={item.author.companionId ? () => onOpenActor(item.author.companionId!) : undefined}
        />
      ))}

      <View style={styles.feedEnd}>
        <Text style={styles.tinyMuted}>到这里了。</Text>
      </View>
    </ScrollView>
  );
}

function FeedItem({
  item,
  onOpenActor,
}: {
  item: WorldItem;
  onOpenActor?: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const hasMedia = (item.media?.length ?? 0) > 0;

  return (
    <View style={styles.feedItem}>
      <Pressable style={styles.feedAuthorRow} disabled={!onOpenActor} onPress={onOpenActor}>
        <StableAvatar
          entityId={item.author.displayName}
          name={item.author.displayName}
          role={item.author.subjectKind === "OWNER" ? "owner" : "companion"}
          size={38}
        />
        <View style={styles.feedAuthorText}>
          <View style={styles.feedAuthorLine}>
            <Text style={styles.feedAuthorName} numberOfLines={1}>{item.author.displayName}</Text>
          </View>
          <Text style={styles.feedMeta}>{formatDate(item.publishedAt)}</Text>
        </View>
      </Pressable>

      {item.body && (
        <Text style={styles.feedBody}>
          {item.body.split(/(#[^\s#]+)/g).map((seg, i) =>
            seg.startsWith("#") ? (
              <Text key={i} style={{ color: ui.accent, fontWeight: "600" }}>{seg}</Text>
            ) : (
              <Text key={i}>{seg}</Text>
            ),
          )}
        </Text>
      )}

      {item.completeness === "PARTIAL" && (
        <View style={styles.inlineNotice}>
          <Text style={styles.inlineNoticeText}>有一部分没回来。</Text>
        </View>
      )}

      {hasMedia ? (
        <View style={styles.mediaStack}>
          {item.media!.map((media, index) => {
            const presentation = toStage1MediaPresentation(media);
            if (presentation.kind === "IMAGE") {
              return (
                <Image
                  key={`${item.id}-media-${index}`}
                  source={{ uri: presentation.url }}
                  accessibilityLabel={presentation.alt}
                  resizeMode="cover"
                  style={styles.feedMediaImage}
                />
              );
            }
            return (
              <View key={`${item.id}-media-${index}`} style={styles.mediaUnavailable}>
                <Text style={styles.noMediaGlyph}>⌁</Text>
                <Text style={styles.noMediaText}>{presentation.label}</Text>
              </View>
            );
          })}
        </View>
      ) : (
        item.body ? null : (
          <View style={styles.noMedia}>
            <Text style={styles.noMediaGlyph}>⌁</Text>
            <Text style={styles.noMediaText}>这条记录没有媒体内容</Text>
          </View>
        )
      )}

    </View>
  );
}

export function LifeScreen({
  state,
  isCompanion,
  companionName,
  homeName,
  onRetry,
}: {
  state: LoadState<LifeContinuityCollection>;
  isCompanion: boolean;
  companionName: string;
  homeName?: string;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading label="正在读取生活记录…" />;
  if (state.kind === "error") return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;

  return (
    <ScrollView style={styles.secondaryPage} contentContainerStyle={styles.lifePage}>
      <SecondaryHeading title={homeName ? "生活记录" : isCompanion ? `${companionName} 的生活` : "生活"} />
      <Text style={styles.lifeSub}>
        {homeName ? `${homeName} · 仅展示已同步的生活记录，房间里的本地动画不会自动记入。` : (isCompanion
          ? "这里只放已经确认的痕迹。没发生的，不补。"
          : "你不在的时候，TA 们留下的东西会在这里。")}
      </Text>

      {state.kind === "empty" && (
        <View style={styles.timelineCard}>
          <Text style={styles.bodyText}>{homeName ? "这里还没有生活记录。" : "最近没什么新鲜事。"}</Text>
        </View>
      )}

      {state.kind === "success" && (
        <View style={styles.lifeTimelineList}>
          {state.value.items
            .map((item: LifeContinuityItem) => (
              <View key={item.id} style={[styles.lifeContinuityCard, styles.lifeCardContent]}>
                <Text style={styles.sectionLabel}>{item.kind === "ENCOUNTER" ? "相遇" : "新经历"}</Text>
                <Text style={styles.lifeContinuityTitle}>{homeName ? item.title : `${item.companion.displayName} · ${item.title}`}</Text>
                {item.counterpart?.displayName && (
                  <Text style={styles.tinyMuted}>和 {item.counterpart.displayName}</Text>
                )}
                {item.summary && <Text style={styles.bodyText}>{item.summary}</Text>}
                <Text style={styles.feedMeta}>{formatDate(item.occurredAt)}</Text>
              </View>
            ))}
        </View>
      )}
    </ScrollView>
  );
}

export function MyScreen({
  store,
  identity,
  avatar,
  community,
  isSampleCompanion,
  companionName,
  companions,
  selfProfile,
  homeCompanionId,
  visible,
  onOpenCompanionHome,
  onAddCompanion,
  onOpenCompanionProfile,
  onOpenCompanionChat,
  onFollowList,
  contentTab,
  onContentTab,
  communityPrivacy,
  onOpenPostDetail,
  onRefresh,
  communityRevision,
  followRevision,
  onEditHumanProfile,
  onSwitchIdentity,
}: {
  store: PostStore;
  community?: CommunityClient;
  identity: LoadState<ActiveIdentityContext>;
  avatar?: string | null;
  isSampleCompanion: boolean;
  companionName: string;
  companions: LoadState<OwnerCompanionCollection>;
  selfProfile: LoadState<CompanionProfile>;
  homeCompanionId?: string;
  visible: boolean;
  onOpenCompanionHome: (item: OwnerCompanionSummary) => void;
  onAddCompanion: () => void;
  onOpenCompanionProfile: (item: OwnerCompanionSummary) => void;
  onOpenCompanionChat?: (item: OwnerCompanionSummary) => void;
  onFollowList: (direction: FollowDirection) => void;
  communityRevision: number;
  followRevision: number;
  contentTab: ProfileContentTab;
  onContentTab: (tab: ProfileContentTab) => void;
  communityPrivacy?: CommunityPrivacy;
  onOpenPostDetail: (postId: string) => void;
  onRefresh: () => void;
  onEditHumanProfile?: () => void;
  onSwitchIdentity?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();

  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const [ownProfile, setOwnProfile] = useState<CommunityProfile>();
  const [refreshing, setRefreshing] = useState(false);
  const [manualRefreshTick, setManualRefreshTick] = useState(0);
  // The page stays behind the others with its place kept. Coming back to it after a while reads it again, as far as it had been read.
  const inFront = useAppIsActive() && visible;
  const readAt = useRef<number>(undefined);
  const [returns, countReturn] = useState(0);
  useEffect(() => {
    if (inFront && readAt.current !== undefined && Date.now() - readAt.current >= FEED_MAX_AGE_MS) countReturn(value => value + 1);
  }, [inFront]);
  const shownRevision = useWhenShown(communityRevision, visible) + returns;
  const shownFollows = useWhenShown(followRevision, visible);
  const subject = identity.kind === "success" ? identity.value.activeSubject : undefined;
  const actorKind = subject?.kind;
  const actorId = subject?.id;

  useEffect(() => {
    if (!community || !actorKind || !actorId) {
      setRefreshing(false);
      setCommunityLoading(false);
      setOwnProfile(undefined);
      setCommunityError("");
      return;
    }
    const viewer = { kind: actorKind, id: actorId };
    let active = true;
    setCommunityLoading(true);
    setCommunityError("");
    void community.profile(viewer).then(profile => {
      if (!active) return;
      readAt.current = Date.now();
      setOwnProfile(profile);
    }).catch(error => {
      if (!active) return;
      readAt.current = 0;
      if (error instanceof ApiProblemError && (error.status === 401 || error.status === 403 || error.status === 404)) {
        setOwnProfile(undefined);
      }
      setCommunityError(safeClientMessage(error).title);
    }).finally(() => {
      if (active) {
        setCommunityLoading(false);
        setRefreshing(false);
      }
    });
    return () => { active = false; };
  }, [community, actorKind, actorId, shownRevision, shownFollows, manualRefreshTick]);
  const displayName = ownProfile?.displayName ?? subject?.presentation.displayName
    ?? (isSampleCompanion ? companionName : "我的账号");
  const bio = ownProfile?.bio;
  const ownedItems = companions.kind === "success" ? companions.value.items : [];
  const defaultSkin = skin.id === "default";
  const ink = defaultSkin ? ui.ink : skin.colors.ink;
  const muted = defaultSkin ? ui.muted : skin.colors.inkSub;

  const scrollY = useRef(new Animated.Value(0)).current;
  const contentFade = useRef(new Animated.Value(1)).current;
  const identitySwitchKey = `${actorKind ?? "none"}:${actorId ?? "none"}`;
  const prevSwitchKey = useRef(identitySwitchKey);

  useEffect(() => {
    if (prevSwitchKey.current === identitySwitchKey) return;
    prevSwitchKey.current = identitySwitchKey;
    if (reducedMotion) {
      contentFade.setValue(1);
      return;
    }
    contentFade.stopAnimation();
    contentFade.setValue(0.18);
    Animated.timing(contentFade, {
      toValue: 1,
      duration: 180,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [contentFade, identitySwitchKey, reducedMotion]);

  useEffect(() => () => contentFade.stopAnimation(), [contentFade]);

  function refreshMy() {
    if (communityLoading) return;
    setRefreshing(true);
    setManualRefreshTick(t => t + 1);
    onRefresh();
  }

  return (
    <Animated.View style={[styles.rootContent, { opacity: contentFade }]}>
      <Animated.ScrollView
        style={styles.rootContent}
        contentContainerStyle={[styles.mySocialPage, { paddingBottom: CHROME.scrollBottomClearance + CHROME.sectionGap * 2 }]}
        scrollEventThrottle={16}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: Platform.OS !== "web" },
        )}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={ui.accentInk}
            colors={[ui.accentInk]}
            onRefresh={refreshMy}
          />
        }
      >
        <UnifiedProfileView name={displayName} role={isSampleCompanion ? "companion" : "owner"}
          avatar={avatar === undefined ? ownProfile?.avatar : avatar} bio={bio}
          compact interactive handle={ownProfile?.handle ?? (isSampleCompanion && selfProfile.kind === "success" ? selfProfile.value.handle : undefined)}
          stats={ownProfile} onFollowList={onFollowList} scrollY={scrollY}
          primaryAction={onEditHumanProfile ? { label: "编辑资料", onPress: onEditHumanProfile } : undefined}
          onSwitchIdentity={onSwitchIdentity} />

      {!isSampleCompanion && (companions.kind === "success" || companions.kind === "empty") && (
        <View style={{ gap: 8 }}>
          <View style={styles.postSectionHeader}>
            <Text style={[styles.privateHomeSectionTitle, { color: ink }]}>我的家机 ({companions.kind === "success" ? companions.value.items.length : 0})</Text>
          </View>
          <ProfileCompanionRail visible={visible} items={ownedItems} currentId={homeCompanionId} onAdd={onAddCompanion}
            onProfile={onOpenCompanionProfile} onChat={onOpenCompanionChat} onHome={onOpenCompanionHome} />
        </View>
      )}

      {community && actorKind && actorId && (
        <View style={styles.myContents}>
          <ProfileContentHeader kind="personal" selected={contentTab} onSelect={onContentTab} />
          {contentTab === "posts" && communityError !== "" && (
            <View>
              <Text accessibilityRole="alert" style={[styles.heroBio, { color: muted }]}>{communityError}</Text>
              <CommunityButton label="重试读取社区资料" onPress={refreshMy} />
            </View>
          )}
          {((contentTab === "posts" && !ownProfile && communityLoading) || (contentTab !== "posts" && !communityPrivacy))
            && <DewdropLoader size="sm" accessibilityLabel="正在读取个人内容" />}
          {((contentTab === "bookmarks" && communityPrivacy?.showBookmarks === false)
            || (contentTab === "likes" && communityPrivacy?.showLikes === false))
            ? <Text style={styles.myContentNote}>已在本机隐藏，可在设置中的「隐私设置」恢复显示。</Text>
            : ((contentTab === "posts" && ownProfile) || (contentTab !== "posts" && communityPrivacy)) && (
              <MyCommunityContent store={store} visible={visible} key={JSON.stringify([actorKind, actorId, ownProfile?.id, contentTab])} client={community} actorKind={actorKind} actorId={actorId}
                authorId={contentTab === "posts" ? ownProfile?.id : undefined}
                tab={contentTab} revision={shownRevision} refreshTick={manualRefreshTick} onOpenPost={onOpenPostDetail} />
            )}
        </View>
      )}
      </Animated.ScrollView>
      <ProgressiveBlurEdge edge="top" height={24} style={{ position: "absolute", top: 0, left: 0, right: 0 }} />
    </Animated.View>
  );
}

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

function MyCommunityContent({ store, visible, client, actorKind, actorId, authorId, tab, revision, refreshTick, onOpenPost }: {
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
              {[formatDate(post.createdAt), post.likeCount > 0 && `${post.likeCount} 个赞`,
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

export function Loading({ label = "稍等。" }: { label?: string } = {}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <DewdropLoader size="md" label={label} />
    </View>
  );
}

export function Centered({ title, body }: { title: string; body?: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <Text style={styles.centerTitle}>{title}</Text>
      {body ? <Text style={styles.centerBody}>{body}</Text> : null}
    </View>
  );
}

export function ErrorState({
  title,
  retry,
  onRetry,
  onSignOut,
}: {
  title: string;
  retry: boolean;
  onRetry: () => void;
  onSignOut?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <GlassEmptyState
        icon="cloud-offline-outline"
        title={title}
        actionLabel={retry ? "重试" : undefined}
        onAction={retry ? onRetry : undefined}
        secondaryActionLabel={onSignOut ? "退出登录" : undefined}
        onSecondaryAction={onSignOut}
      />
    </View>
  );
}

export const createStyles = (ui: UiPalette) => StyleSheet.create({
  postSectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  safe: { flex: 1, backgroundColor: "transparent" },
  content: { flex: 1 },

  rootContent: { flex: 1 },
  contentNotice: { paddingHorizontal: CHROME.screenInset, gap: 4, alignItems: "flex-start" },
  privateHomeSectionTitle: { marginTop: CHROME.gridGap, fontSize: 16, fontWeight: "700", color: ui.ink },
  privateHomeRecordList: { marginTop: CHROME.gridGap, gap: CHROME.gridGap },
  privateHomeRecordRow: {
    padding: CHROME.gridGap,
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.readingSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    flexDirection: "row",
    alignItems: "center",
    gap: CHROME.gridGap,
  },
  myContentGrid: { flexDirection: "row", gap: CHROME.gridGap, alignItems: "flex-start" },
  myContentColumn: { gap: CHROME.gridGap },
  myGridCard: { flexDirection: "column", alignItems: "stretch" },
  myGridCover: { width: "100%", height: undefined, aspectRatio: 4 / 3 },
  myGridText: { gap: 6 },
  myRowPressed: { opacity: 0.8 },
  myThumbnail: { width: 68, height: 68, overflow: "hidden", borderRadius: RADIUS.micro, backgroundColor: ui.accentWash },
  myThumbnailCount: { position: "absolute", right: 4, bottom: 4, overflow: "hidden", backgroundColor: ui.accent,
    color: ui.onAccent, borderRadius: RADIUS.pill, paddingHorizontal: 5, paddingVertical: 1, fontSize: 10, fontWeight: "700" },
  myContents: { marginTop: CHROME.gridGap },
  myContentNote: { color: ui.muted, fontSize: 13, lineHeight: 20, paddingVertical: 8 },

  privateHomeRecordText: { flex: 1, gap: 6 },
  recordAuthor: { fontSize: 13, fontWeight: "600", color: ui.accentInk },
  privateHomeRecordTitle: { fontSize: 15, lineHeight: 22, color: ui.ink },
  privateHomeRecordCaption: { fontSize: 12, lineHeight: 17, color: ui.muted },

  feed: { paddingBottom: 26 },
  feedHeading: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  feedTitle: { fontSize: 26, lineHeight: 32, fontWeight: "700", color: ui.ink, letterSpacing: -0.6 },
  feedItem: {
    backgroundColor: ui.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ui.line,
    padding: 16,
    marginHorizontal: 16,
    marginBottom: 12,
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 1,
  },
  feedAuthorRow: { flexDirection: "row", alignItems: "center" },
  feedAuthorText: { flex: 1, marginLeft: 10 },
  feedAuthorLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  feedAuthorName: { fontSize: 14, fontWeight: "600", color: ui.ink },
  feedMeta: { marginTop: 2, fontSize: 11, color: ui.placeholder },
  feedBody: { marginTop: 12, fontSize: 15, lineHeight: 22, color: ui.ink },
  mediaStack: { gap: 8, marginTop: 4 },
  feedMediaImage: { width: "100%", height: 196, borderRadius: 16, backgroundColor: ui.accentWash },
  mediaUnavailable: { minHeight: 120, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: ui.background[0], gap: 6, padding: 16 },
  noMedia: {
    height: 150,
    marginTop: 13,
    borderRadius: 16,
    backgroundColor: ui.background[0],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  noMediaGlyph: { fontSize: 30, color: ui.placeholder },
  noMediaText: { marginTop: 4, fontSize: 12, color: ui.placeholder },
  feedEnd: { padding: 24, alignItems: "center" },

  sectionLabel: { fontSize: 10, letterSpacing: 1.1, color: ui.placeholder, fontWeight: "600" },
  bodyText: { marginTop: 10, fontSize: 15, lineHeight: 23, color: ui.ink },

  secondaryPage: { flex: 1 },

  lifePage: { padding: CHROME.screenInset, paddingBottom: 44 },
  lifeSub: { marginTop: 10, fontSize: 14, lineHeight: 22, color: ui.muted },
  lifeTimelineList: { marginTop: 22, gap: 10 },
  lifeContinuityCard: { padding: CHROME.screenInset, borderRadius: RADIUS.cardOuter, backgroundColor: ui.white, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, ...SOFT_SURFACE_SHADOW, shadowColor: ui.shadow },
  lifeCardContent: { gap: CHROME.gridGap / 2 },
  lifeContinuityTitle: { marginTop: 7, fontSize: 16, lineHeight: 22, fontWeight: "700", color: ui.ink },
  timelineCard: { marginTop: CHROME.gridGap, padding: CHROME.screenInset, borderRadius: RADIUS.cardOuter, backgroundColor: ui.white, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  accountHandle: { marginTop: 3, fontSize: 11, color: ui.placeholder },

  identitySheet: { gap: 8 },
  sheetLabel: { marginTop: 14, marginBottom: 4, fontSize: 12, fontWeight: "600", color: ui.muted },
  switchAccountRow: {
    minHeight: 68,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  switchAccountRowActive: {
    borderWidth: 1,
    backgroundColor: ui.accentWash,
  },
  switchAccountText: { flex: 1, minWidth: 0, marginLeft: 12 },
  switchAccountName: { fontSize: 14, fontWeight: "700", color: ui.ink },
  activeCheckBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 0.5,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  inlineNotice: {
    alignSelf: "flex-start",
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ui.warningSurface,
  },
  inlineNoticeText: { fontSize: 11, color: ui.warning },
  center: { flex: 1, padding: 28, alignItems: "center", justifyContent: "center", gap: 12 },
  centerTitle: { fontSize: 22, lineHeight: 28, fontWeight: "700", textAlign: "center", color: ui.ink },
  centerBody: { maxWidth: 360, fontSize: 14, lineHeight: 21, color: ui.muted, textAlign: "center" },
  tinyMuted: { fontSize: 11, lineHeight: 17, color: ui.placeholder },
  disabled: { opacity: 0.38 },
  mySocialPage: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 4,
  },
  heroBio: {
    fontSize: 13,
    marginTop: 4,
    textAlign: "center",
  },
});
