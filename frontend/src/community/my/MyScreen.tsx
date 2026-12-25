import type { PostStore } from "../postReactionStore";
import { FEED_MAX_AGE_MS } from "../feed-scroll";
import { useAppIsActive } from "../../state/useAppIsActive";
import { useWhenShown } from "../../state/useWhenShown";
import { useThemedStyles } from "../../theme/SkinProvider";
import { useEffect, useRef, useState } from "react";
import { Animated, Platform, RefreshControl, ScrollView, Text, View } from "react-native";
import { ApiProblemError, safeClientMessage } from "../../api/errors";
import type { CommunityProfile } from "../../../../contracts/community";
import { CommunityButton } from "../../components/kit";
import type { FollowDirection } from "../CommunityFollowList";
import type { CommunityClient } from "../client";
import type { ActiveIdentityContext, CompanionProfile, OwnerCompanionCollection, OwnerCompanionSummary } from "../../contracts";
import { useSkin } from "../../theme/SkinProvider";
import { CHROME } from "../../theme/layoutTokens";
import { ProfileContentHeader, type ProfileContentTab } from "../../components/ProfileContentHeader";
import { ProgressiveBlurEdge } from "../../components/ProgressiveBlurEdge";
import { ProfileCompanionRail } from "../../components/ProfileCompanionRail";
import { useReducedMotion } from "../../theme/motionTokens";
import { UnifiedProfileView } from "../../components/UnifiedProfileView";
import { DewdropLoader } from "../../components/DewdropLoader";
import type { CommunityPrivacy } from "../privacy-preferences";
import type { LoadState } from "../../components/PageStates";
import { createStyles } from "../../components/page-styles";
import { MyCommunityContent } from "./MyCommunityContent";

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
