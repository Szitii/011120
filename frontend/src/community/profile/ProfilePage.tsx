import { useLayoutEffect, useState } from "react";
import { Text, View } from "react-native";
import type { CommunityPost, CommunityProfile, ReportTarget } from "../../../../contracts/community.ts";
import { BottomSheet } from "../../components/BottomSheet.tsx";
import { DewdropLoader } from "../../components/DewdropLoader";
import { GlassActionGroups, type GlassAction } from "../../components/GlassActionGroups";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { CommunityButton as Button, useCommunityStyles } from "../../components/kit.tsx";
import { ProfileContentHeader } from "../../components/ProfileContentHeader";
import { Pressable } from "../../components/TouchTarget";
import { UnifiedProfileView, type ProfileAction } from "../../components/UnifiedProfileView";
import { useThemedStyles } from "../../theme/SkinProvider";
import { communityIdentityLabel } from "../ActorLine.tsx";
import { PublicBadgeWall } from "../BadgeWall";
import { PageFrame, PageHeader } from "../PageFrame";
import { PageList, PageLoader } from "../PageList";
import { ReportModal } from "../ReportModal";
import { createLocalStyles } from "../screen-styles";
import { COMMUNITY_SUSPENDED, communitySuspended, isOtherHuman, ownCompanion } from "../social-display";
import { useAfterSheet } from "../useAfterSheet";
import { useCommunityPage, type CommunityTargetProps } from "../useCommunityPage";
import { useFollow } from "../useFollow";
import { useKeptList } from "../useKeptScroll";
import { usePageErrors } from "../usePageErrors";
import { usePostActions } from "../usePostActions";
import { BlockSheet } from "./BlockSheet";
import { profileHeading } from "./profile-heading";
import { useProfile } from "./useProfile";

const EMPTY_POSTS: CommunityPost[] = [];

/** Somebody's page: a person's, a companion's, or the way to look after one's own companion. */
export function ProfilePage({ target, ...props }: CommunityTargetProps<{ type: "profile" }>) {
  const page = useCommunityPage(props);
  const {
    client, viewer, visible, active, own, busy, error, navigate, onBack, onFollowList, onMessagePerson,
    ownedCompanion, ownedCompanions, getManagedActions, onEditHumanProfile, legacyProfile, legacyProfileError, onRetryLegacyProfile,
  } = page;
  const localStyles = useThemedStyles(createLocalStyles);
  const s = useCommunityStyles();
  const [menuOpen, setMenuOpen] = useState(false);
  const afterMenu = useAfterSheet(active);
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const [blockTarget, setBlockTarget] = useState<CommunityProfile>();
  // The page stays drawn, and the sheet it was left from would lie on top of the next one.
  useLayoutEffect(() => { if (!visible) setBlockTarget(undefined); }, [visible]);
  const reading = useProfile(page, target);
  const { data, setData, loading } = reading;
  const place = useKeptList(visible);
  const profile = data?.profile;
  const posts = data?.rows.items ?? EMPTY_POSTS;
  const { renderPost, shareSheet } = usePostActions(page, { posts, loading, inFeed: true });

  const managed = ownedCompanion ?? ownCompanion(ownedCompanions, profile);
  const managedActions = managed && getManagedActions?.(managed);
  const stranger = profile && !profile.isSelf && !managedActions ? profile : undefined;
  const heading = profileHeading({ target, profile, managed, legacy: legacyProfile });
  const follow = useFollow(page, {
    person: managedActions ? undefined : profile, refreshes: reading.refreshes,
    onFollowed: ({ id }, following) => setData(previous => previous?.profile.id === id ? { ...previous, profile: { ...previous.profile, following } } : previous),
  });
  const { notices, toast } = usePageErrors(page, reading, { asking: blockTarget !== undefined || follow.asking });

  const messageAction = profile && onMessagePerson && isOtherHuman(profile, own?.id)
    ? { label: "私信", onPress: () => onMessagePerson(profile) } : undefined;
  const homeAction = managedActions && { label: "去小家", onPress: managedActions.onHome };
  let primaryAction: ProfileAction | undefined;
  if (managedActions?.onChat) primaryAction = { label: "聊天", onPress: managedActions.onChat };
  else if (homeAction) primaryAction = homeAction;
  else if (profile?.isSelf && profile.kind === "HUMAN" && onEditHumanProfile) primaryAction = { label: "编辑资料", onPress: onEditHumanProfile, disabled: busy };
  else if (stranger) primaryAction = follow.action;

  const menuRow = (row: GlassAction): GlassAction => ({ ...row, onPress: () => afterMenu.choose(() => setMenuOpen(false), row.onPress) });

  return (
    <PageFrame>
      <PageHeader title="" onBack={onBack} menu={managedActions || stranger || profile?.isSelf
        ? { accessibilityLabel: "更多主页操作", disabled: busy, onPress: () => setMenuOpen(true) } : undefined} />
      <PageList page={page} reading={reading} place={place} posts={posts} renderPost={renderPost} wide>
        {notices}
        {loading && !heading.name && <PageLoader />}

        {legacyProfileError && (
          <View style={s.card}>
            <Text accessibilityRole="alert" style={s.error}>{legacyProfileError}</Text>
            {onRetryLegacyProfile && <Button label="重新加载" onPress={onRetryLegacyProfile} />}
          </View>
        )}
        {target.companionId && !heading.name && !legacyProfileError && !loading &&
          <DewdropLoader size="sm" accessibilityLabel="正在加载主页" />}

        {heading.name && (
          <View style={[localStyles.profileAmbientSection, localStyles.profileWidth]}>
            <UnifiedProfileView key={target.companionId ?? target.id ?? heading.name} entityId={heading.entityId}
              name={heading.name}
              role={heading.kind === "HUMAN" ? "owner" : "companion"}
              avatar={heading.avatar}
              handle={heading.handle}
              subtitle={communityIdentityLabel(heading.kind)}
              primaryAction={primaryAction}
              secondaryAction={managedActions?.onChat ? homeAction : messageAction}
              bio={heading.bio}
              stats={heading.stats}
              onFollowList={profile?.isSelf && !managedActions && !busy ? onFollowList : undefined}
              afterBio={managedActions && managed?.socialReady !== true && (
                <Pressable accessibilityRole="button" onPress={managedActions.onCommunitySettings}
                  style={localStyles.profilePrompt}>
                  <Text style={localStyles.profilePromptText}>{managed && communitySuspended(managed) ? COMMUNITY_SUSPENDED : "尚未公开到社区，点击开启"}</Text>
                </Pressable>
              )}
            />
          </View>
        )}

        {client?.profileBadges && profile?.kind === "AI" && profile.id && (
          <PublicBadgeWall key={JSON.stringify([viewer.kind, viewer.id, profile.id, reading.revision])}
            client={client} viewer={viewer} id={profile.id} />
        )}

        {heading.name && <ProfileContentHeader kind="public" />}
        {heading.name && !loading && !error && (profile || managed || legacyProfile) && posts.length === 0 && (
          <GlassEmptyState
            icon="albums-outline"
            title={legacyProfile ? "暂时没有可显示的社区动态。" : "暂无动态"}
            compact
          />
        )}
      </PageList>
      {toast}
      {shareSheet}

      <BottomSheet glass visible={menuOpen} title={managedActions ? "家机管理" : "更多主页操作"}
        onClose={() => setMenuOpen(false)} onDismiss={afterMenu.ran}>
        <GlassActionGroups main={[
          ...(managedActions?.menu.map(row => menuRow({ ...row, key: row.label })) ?? []),
          ...(profile?.isSelf && !managedActions
            ? [menuRow({ key: "blocks", label: "屏蔽管理", icon: "ban-outline", onPress: () => navigate({ type: "blocks" }) })] : []),
        ]} danger={stranger ? [
          menuRow({ key: "report", label: "举报", icon: "flag-outline", onPress: () => setReportTarget({ kind: "ACTOR", id: stranger.id }) }),
          menuRow({ key: "block", label: "屏蔽对方", icon: "ban-outline", onPress: () => setBlockTarget(stranger) }),
        ] : []} />
      </BottomSheet>
      <BlockSheet page={page} person={blockTarget} onClose={() => setBlockTarget(undefined)} />
      {follow.sheet}
      <ReportModal page={page} target={reportTarget} onClose={() => setReportTarget(undefined)} />
    </PageFrame>
  );
}
