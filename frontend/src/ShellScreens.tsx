import { CommunityRequestScope } from "./community/request-scope";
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
  EncounterDetail,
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
import { PressableScale } from "./components/PressableScale";
import { type CommunityPrivacy } from "./community/privacy-preferences";

export type LoadState<T> =
  | { kind: "idle" | "loading" }
  | { kind: "success"; value: T }
  | { kind: "empty" }
  | { kind: "error"; title: string; retry: boolean; suspended?: boolean; ageGate?: AgeGate };

const LOCAL_PREVIEW_IMAGES: Record<string, number> = {
  "rainy-cafe": require("../assets/post-rainy-cafe.jpg"),
  "night-desk": require("../assets/post-night-desk.jpg"),
  "cute-room": require("../assets/room-cute-flat.jpg"),
};

function formatDate(value: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  return new Date(value).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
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
  onOpenEncounter,
  onRetry,
}: {
  state: LoadState<WorldCollection>;
  onPreviewFriend?: () => void;
  isMockMode?: boolean;
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  onScroll: (y: number) => void;
  onOpenActor: (companionId: string) => void;
  onOpenEncounter: (item: WorldItem) => void;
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
          isMockMode={isMockMode}
          onOpenActor={item.author.companionId ? () => onOpenActor(item.author.companionId!) : undefined}
          onOpen={() => onOpenEncounter(item)}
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
  isMockMode,
  onOpenActor,
  onOpen,
}: {
  item: WorldItem;
  isMockMode: boolean;
  onOpenActor?: () => void;
  onOpen: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const canOpen = item.viewerCapabilities.openDetail === true && item.source.type === "ENCOUNTER";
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
            if (isMockMode && media.type === "LOCAL_PREVIEW_IMAGE" && typeof media.key === "string" && LOCAL_PREVIEW_IMAGES[media.key]) {
              return <Image key={index} source={LOCAL_PREVIEW_IMAGES[media.key]} resizeMode="cover" style={styles.feedMediaImage} />;
            }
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

      {canOpen && (
        <View style={styles.feedActions}>
          <Pressable onPress={onOpen}>
            <Text style={styles.accentLink}>查看详情 →</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

export function EncounterScreen({
  state,
  onRetry,
  onProfile,
  onMoment,
  momentMode,
  companionName,
}: {
  state: LoadState<EncounterDetail>;
  onRetry: () => void;
  onProfile: (companionId: string) => void;
  onMoment: () => void;
  momentMode: boolean;
  companionName: string;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading />;
  if (state.kind === "error") {
    return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;
  }
  if (state.kind !== "success") return <Centered title="这次暂时看不了。" />;

  const e = state.value;
  const participants = [
    e.participants.find((participant) => participant.role === "INITIATOR"),
    e.participants.find((participant) => participant.role === "RESPONDER"),
  ];

  const renderParticipant = (
    participant: EncounterDetail["participants"][number] | undefined,
    fallbackName: string,
  ) => {
    const displayName =
      participant?.presentationAvailable === true && participant.displayName
        ? participant.displayName
        : fallbackName;
    const avatar = participant?.presentationAvailable === true ? participant.avatar : undefined;
    const canOpen =
      participant?.profileAvailable === true &&
      typeof participant.companionId === "string";

    return (
      <Pressable
        style={styles.participant}
        disabled={!canOpen}
        onPress={() => {
          if (canOpen && participant?.companionId) onProfile(participant.companionId);
        }}
      >
        <StableAvatar entityId={participant?.companionId ?? displayName} name={displayName} role="companion" uri={avatar} size={46} />
        <Text style={styles.participantName} numberOfLines={2} ellipsizeMode="tail">{displayName}</Text>
        {participant?.presentationAvailable === true && participant.handle && (
          <Text style={styles.participantHandle} numberOfLines={2} ellipsizeMode="tail">@{participant.handle}</Text>
        )}
      </Pressable>
    );
  };

  return (
    <ScrollView
      style={styles.secondaryPage}
      contentContainerStyle={momentMode ? styles.moment : styles.encounterPage}
    >
      {momentMode ? (
        <>
          <Text style={styles.momentBrand}>COMPANION_SOCIAL</Text>
          <Text style={styles.momentLabel}>MOMENT</Text>
          <Text style={styles.momentTitle}>{e.status}</Text>
          <Text style={styles.momentDate}>{formatDate(e.occurredAt)}</Text>
          <View style={styles.momentRule} />
          <Text style={styles.momentBody}>{e.body ?? "没留下图，也没留下话。"}</Text>
          <Pressable style={styles.secondaryPill} onPress={onMoment}>
            <Text style={styles.secondaryPillText}>回来</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View style={styles.encounterHero}>
            <Text style={styles.encounterKicker}>ENCOUNTER</Text>
            <SecondaryHeading title="相遇" />
            <Text style={styles.encounterMeta}>{formatDate(e.occurredAt)}</Text>
          </View>

          <View style={styles.participantRail}>
            {renderParticipant(participants[0], companionName)}
            <View style={styles.connectionLine} />
            <View style={styles.encounterBadge}><Text style={styles.encounterBadgeText}>相遇</Text></View>
            <View style={styles.connectionLine} />
            {renderParticipant(participants[1], "另一位家机")}
          </View>

          <View style={styles.encounterPanel}>
            <Text style={styles.sectionLabel}>状态</Text>
            <Text style={styles.encounterStatus}>{e.status}</Text>
            <Text style={styles.bodyText}>{e.body ?? "没留下内容。状态还在。"}</Text>
            {e.completeness === "PARTIAL" && (
              <Text style={styles.warning}>有一部分没回来。</Text>
            )}
          </View>

          <View style={styles.actionStack}>
            {e.participants.some((participant) => participant.profileAvailable && participant.companionId) ? (
              <Text style={styles.tinyMuted}>点参与者头像可以查看已授权主页。</Text>
            ) : (
              <Text style={styles.tinyMuted}>参与者主页当前不可用。</Text>
            )}
            <Pressable style={styles.secondaryPill} onPress={onMoment}>
              <Text style={styles.secondaryPillText}>留一下</Text>
            </Pressable>
          </View>

          <View style={styles.traceBlock}>
            <Text style={styles.sectionLabel}>TRACE</Text>
            <Text style={styles.tinyMuted}>ID · {e.encounterId.slice(0, 8)}</Text>
            <Text style={styles.tinyMuted}>记录还在。</Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}


export function LifeScreen({
  state,
  isCompanion,
  companionName,
  homeName,
  onRetry,
  onOpenEncounter,
}: {
  state: LoadState<LifeContinuityCollection>;
  isCompanion: boolean;
  companionName: string;
  homeName?: string;
  onRetry: () => void;
  onOpenEncounter: (item: LifeContinuityItem) => void;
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
              <PressableScale variant="card" haptic="selection"
                key={item.id}
                style={styles.lifeContinuityCard} contentStyle={styles.lifeCardContent}
                disabled={item.kind !== "ENCOUNTER" || item.viewerCapabilities.openDetail !== true}
                onPress={() => onOpenEncounter(item)}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionLabel}>{item.kind === "ENCOUNTER" ? "相遇" : "新经历"}</Text>
                  {item.kind === "ENCOUNTER" && item.viewerCapabilities.openDetail === true && (
                    <Text style={styles.accountArrow}>›</Text>
                  )}
                </View>
                <Text style={styles.lifeContinuityTitle}>{homeName ? item.title : `${item.companion.displayName} · ${item.title}`}</Text>
                {item.counterpart?.displayName && (
                  <Text style={styles.tinyMuted}>和 {item.counterpart.displayName}</Text>
                )}
                {item.summary && <Text style={styles.bodyText}>{item.summary}</Text>}
                <Text style={styles.feedMeta}>{formatDate(item.occurredAt)}</Text>
              </PressableScale>
            ))}
        </View>
      )}
    </ScrollView>
  );
}

export function MyScreen({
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
  onEditHumanProfile,
  onSwitchIdentity,
}: {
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
      if (active) setOwnProfile(profile);
    }).catch(error => {
      if (!active) return;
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
  }, [community, actorKind, actorId, communityRevision, manualRefreshTick]);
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
              <MyCommunityContent key={JSON.stringify([actorKind, actorId, ownProfile?.id, contentTab])} client={community} actorKind={actorKind} actorId={actorId}
                authorId={contentTab === "posts" ? ownProfile?.id : undefined}
                tab={contentTab} revision={communityRevision} refreshTick={manualRefreshTick} onOpenPost={onOpenPostDetail} />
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

function MyCommunityContent({ client, actorKind, actorId, authorId, tab, revision, refreshTick, onOpenPost }: {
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
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<{ message: string; cursor?: string }>();

  const load = useCallback(async (cursor?: string) => {
    const current = scope.current.begin();
    const viewer = { kind: actorKind, id: actorId };
    setLoading(true);
    setFailed(undefined);
    try {
      const result = tab === "bookmarks"
        ? await client.bookmarks!(viewer, cursor)
        : await client.feed(viewer, { authorId, cursor });
      if (!current()) return;
      const posts = tab === "likes" ? result.items.filter(post => post.likedByMe) : result.items;
      setPage(previous => ({
        items: cursor && previous
          ? [...new Map([...previous.items, ...posts].map(post => [post.id, post])).values()] : posts,
        nextCursor: result.nextCursor === cursor ? null : result.nextCursor,
      }));
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiProblemError && (error.status === 401 || error.status === 403 || error.status === 404)) setPage(undefined);
      setFailed({ message: safeClientMessage(error).title, cursor });
    } finally {
      if (current()) setLoading(false);
    }
  }, [client, actorKind, actorId, authorId, tab]);

  const available = tab !== "bookmarks" || !!client.bookmarks;
  useEffect(() => {
    setPage(undefined);
  }, [actorKind, actorId, authorId, tab]);
  useEffect(() => {
    if (!available) return;
    void load();
    const requests = scope.current;
    return () => requests.invalidate();
  }, [available, load, revision, refreshTick]);

  if (!available) return <Text style={styles.myContentNote}>此版本还不能查看收藏。</Text>;
  const next = page?.nextCursor;
  const empty = tab === "posts" ? "暂无动态" : tab === "bookmarks" ? "暂无收藏"
    : next ? "已加载的动态里还没找到你赞过的内容。" : "没找到你赞过的动态。";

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
      {tab === "likes" && <Text style={styles.myContentNote}>这里只显示近期还能看到的动态。</Text>}
      <View onLayout={event => setContentWidth(event.nativeEvent.layout.width)}
        style={twoColumns ? styles.myContentGrid : styles.myContentColumn}>
        {twoColumns ? [0, 1].map(column => (
          <View key={column} style={[styles.myContentColumn, { width: tileWidth }]}>
            {tiles.filter((_, index) => index % 2 === column)}
          </View>
        )) : tiles}
      </View>
      {!failed && page?.items.length === 0 && <GlassEmptyState icon="albums-outline" title={empty} compact />}
      {loading && !page && <DewdropLoader size="sm" accessibilityLabel="正在加载个人内容" />}
      {failed && <>
        <Text accessibilityRole="alert" style={styles.myContentNote}>{failed.message}</Text>
        <CommunityButton label="重试" onPress={() => void load(failed.cursor)} />
      </>}
      {!failed && next && <CommunityButton disabled={loading} label={loading ? "正在加载…" : tab === "likes" ? "继续查找" : "加载更多"} onPress={() => void load(next)} />}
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
        subtitle={retry ? "请检查网络连接后再试一次" : undefined}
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
  inactiveRoot: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0, zIndex: -1 },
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
  feedActions: { marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accentLink: { fontSize: 12, fontWeight: "600", color: ui.accentInk },
  feedEnd: { padding: 24, alignItems: "center" },

  encounterPage: { padding: 18, paddingBottom: 44 },
  encounterHero: { paddingVertical: 14, alignItems: "center" },
  encounterKicker: { fontSize: 10, letterSpacing: 1.2, color: ui.accentInk, fontWeight: "700" },
  encounterMeta: { marginTop: 6, fontSize: 12, color: ui.placeholder },
  participantRail: { marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  participant: { flex: 1, minWidth: 0, alignItems: "center" },
  participantName: { marginTop: 6, fontSize: 11, lineHeight: 15, textAlign: "center", color: ui.muted },
  participantHandle: { marginTop: 3, fontSize: 10, lineHeight: 14, textAlign: "center", color: ui.placeholder },
  connectionLine: { width: 18, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  encounterBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ui.iceBlue,
  },
  encounterBadgeText: { fontSize: 10, color: ui.accentInk, fontWeight: "600" },
  encounterPanel: {
    marginTop: 24,
    paddingVertical: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  sectionLabel: { fontSize: 10, letterSpacing: 1.1, color: ui.placeholder, fontWeight: "600" },
  encounterStatus: { marginTop: 8, fontSize: 22, fontWeight: "700", color: ui.ink },
  bodyText: { marginTop: 10, fontSize: 15, lineHeight: 23, color: ui.ink },
  warning: { marginTop: 10, fontSize: 12, color: ui.warning },
  actionStack: { marginTop: 22, gap: 10 },
  secondaryPill: {
    minHeight: 42,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ui.line,
    backgroundColor: ui.background[0],
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryPillText: { color: ui.ink, fontSize: 13, fontWeight: "600" },
  traceBlock: { marginTop: 26, gap: 6 },

  moment: { flexGrow: 1, padding: 28, justifyContent: "center" },
  momentBrand: { position: "absolute", top: 18, right: 20, fontSize: 10, letterSpacing: 1.4, fontWeight: "800", color: ui.placeholder },
  momentLabel: { fontSize: 10, letterSpacing: 1.4, color: ui.accentInk, fontWeight: "700" },
  momentTitle: { marginTop: 10, fontSize: 32, lineHeight: 38, fontWeight: "700", color: ui.ink },
  momentDate: { marginTop: 8, fontSize: 12, color: ui.placeholder },
  momentRule: { marginVertical: 22, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  momentBody: { fontSize: 16, lineHeight: 25, color: ui.ink, marginBottom: 24 },


  secondaryPage: { flex: 1 },

  lifePage: { padding: CHROME.screenInset, paddingBottom: 44 },
  lifeSub: { marginTop: 10, fontSize: 14, lineHeight: 22, color: ui.muted },
  lifeTimelineList: { marginTop: 22, gap: 10 },
  lifeContinuityCard: { padding: CHROME.screenInset, borderRadius: RADIUS.cardOuter, backgroundColor: ui.white, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, ...SOFT_SURFACE_SHADOW, shadowColor: ui.shadow },
  lifeCardContent: { gap: CHROME.gridGap / 2 },
  lifeContinuityTitle: { marginTop: 7, fontSize: 16, lineHeight: 22, fontWeight: "700", color: ui.ink },
  timelineCard: { marginTop: CHROME.gridGap, padding: CHROME.screenInset, borderRadius: RADIUS.cardOuter, backgroundColor: ui.white, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  accountHandle: { marginTop: 3, fontSize: 11, color: ui.placeholder },
  accountArrow: { fontSize: 22, color: ui.placeholder, fontWeight: "300" },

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
