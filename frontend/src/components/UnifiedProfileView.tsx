import { opticalIcon } from "./optical-icon";
import { publicHandle } from "../community/social-display";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Pressable } from "./TouchTarget";
import type { CommunityProfile } from "../../../contracts/community";
import { PressableScale } from "./PressableScale";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { setStringAsync } from "expo-clipboard";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { ProfileIdentityMotion } from "./ProfileIdentityMotion";
import { BottomSheet } from "./BottomSheet";
import { parseProfileArchive } from "./profile-archive";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { motionTokens } from "../theme/motionTokens";
import { ActionCapsule, type CapsuleAction } from "../community/FollowCapsule";
import { StableAvatar } from "./StableAvatar";

export type ProfileAction = CapsuleAction;

type Stats = Pick<CommunityProfile, "postsCount" | "followersCount" | "followingCount">;

export function UnifiedProfileView({ name, entityId, role, avatar, bio, subtitle, handle: rawHandle, compact = false, interactive, afterBio, stats, onFollowList, scrollY, primaryAction, secondaryAction }: {
  name: string;
  role: "owner" | "companion";
  entityId?: string;
  avatar?: string | null;
  bio?: string;
  subtitle?: string;
  handle?: string;
  compact?: boolean;
  interactive?: boolean;
  afterBio?: ReactNode;
  stats?: Stats;
  onFollowList?: (direction: "followers" | "following") => void;
  scrollY?: Animated.Value;
  primaryAction?: ProfileAction;
  secondaryAction?: ProfileAction;
}) {
  const { skin, ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const capsuleRim = skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.86)";
  const reducedMotion = useReducedMotion();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const stackActions = width / fontScale < 320;
  const companion = role === "companion";
  const archive = useMemo(() => parseProfileArchive(companion ? bio : undefined), [bio, companion]);
  const status = companion ? archive.signature : bio;
  const [copyNotice, setCopyNotice] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const handle = publicHandle(rawHandle, entityId);
  const avatarNode = <StableAvatar entityId={entityId || handle || name} name={name} role={role} uri={avatar} size={compact ? 60 : 78} />;
  const avatarScrollStyle = scrollY && !reducedMotion
    ? {
        opacity: scrollY.interpolate({ inputRange: [0, 72], outputRange: [1, 0], extrapolate: "clamp" }),
        transform: [
          { translateY: scrollY.interpolate({ inputRange: [0, 72], outputRange: [0, -10], extrapolate: "clamp" }) },
          { scale: scrollY.interpolate({ inputRange: [-40, 0, 72], outputRange: [1.08, 1, 0.72], extrapolate: "clamp" }) },
        ],
      }
    : undefined;
  const shortHandle = handle && (handle.length > 16 ? `${handle.slice(0, 10)}…${handle.slice(-4)}` : handle);
  async function copyHandle() {
    if (!handle) return;
    try {
      const copied = await setStringAsync(`@${handle}`);
      setCopyNotice(copied ? "已复制完整 ID" : "复制失败");
    } catch {
      setCopyNotice("复制失败");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopyNotice(""), 1600);
  }

  const avatarControl = (
    <Animated.View style={avatarScrollStyle}>
      {interactive ? <ProfileIdentityMotion name={name} identity={role === "owner" ? "用户身份" : "AI 家机"}>{avatarNode}</ProfileIdentityMotion> : <View style={s.avatarHaloWrap}>
        <View pointerEvents="none" style={[s.avatarHalo, { backgroundColor: ui.accentWash }]} />
        {avatarNode}
      </View>}
    </Animated.View>
  );

  return (
    <View style={[s.profile, compact && s.compactProfile]}>
      {compact ? (
        <View style={s.compactHeaderRow}>
          {avatarControl}
          <View style={s.compactHeaderBody}>
            <View style={s.compactTitleLine}>
              <Text accessibilityRole="header" numberOfLines={1} style={s.compactName}>{name}</Text>
              {shortHandle && <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel={`复制完整 ID @${handle}`}
                onPress={() => void copyHandle()} style={s.handle} contentStyle={s.compactHandleContent}>
                <Text numberOfLines={1} style={s.handleMeta}>@{shortHandle}</Text>
              </PressableScale>}
            </View>
            {!!subtitle && <Text style={s.compactMeta} numberOfLines={1}>{subtitle}</Text>}
            {!!status && <Text selectable numberOfLines={2} style={s.compactBio}>{status}</Text>}
            {(stats || primaryAction) && (
              <View style={s.compactFooterRow}>
                {stats && <View style={s.compactStats}>
                  <Stat count={stats.postsCount} label="动态" />
                  <Stat count={stats.followersCount} label="粉丝" onPress={onFollowList && (() => onFollowList("followers"))} />
                  <Stat count={stats.followingCount} label="关注" onPress={onFollowList && (() => onFollowList("following"))} />
                </View>}
                {primaryAction && <PressableScale haptic="selection" accessibilityRole="button"
                  disabled={primaryAction.disabled} onPress={primaryAction.onPress}
                  style={[s.editProfileWrap, { borderColor: capsuleRim }]} contentStyle={s.editProfile}>
                  <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                  <Text style={s.editLabel}>{primaryAction.label}</Text>
                </PressableScale>}
              </View>
            )}
          </View>
        </View>
      ) : <>
        {avatarControl}
        {!interactive && <Text accessibilityRole="header" style={s.name}>{name}</Text>}
        {shortHandle && <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel={`复制完整 ID @${handle}`}
          onPress={() => void copyHandle()} style={s.handle} contentStyle={s.handleContent}>
          <Text numberOfLines={1} style={s.handleMeta}>@{shortHandle}</Text>
        </PressableScale>}
        {!!subtitle && <Text style={s.meta}>{subtitle}</Text>}
        {!!status && <Text selectable style={s.bio}>{status}</Text>}
      </>}
      {!!copyNotice && <LiquidGlassSurface glass blur={false} style={s.notice}>
        <Text accessibilityLiveRegion="polite" style={s.meta}>{copyNotice}</Text>
      </LiquidGlassSurface>}
      {archive.interests.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          accessibilityLabel="公开兴趣" style={s.fullWidth} contentContainerStyle={s.interestRail}>
          {archive.interests.map(interest => (
            <View key={interest} style={s.interest}>
              <Text style={s.interestText} numberOfLines={1}>{interest}</Text>
            </View>
          ))}
        </ScrollView>
      )}
      {afterBio}
      {!compact && stats && <View style={s.stats}>
        <Stat count={stats.postsCount} label="动态" />
        <Stat count={stats.followersCount} label="粉丝" onPress={onFollowList && (() => onFollowList("followers"))} />
        <Stat count={stats.followingCount} label="关注" onPress={onFollowList && (() => onFollowList("following"))} />
      </View>}
      {((!compact && primaryAction) || secondaryAction) && (
        <View style={[s.actions, stackActions && s.stackedActions]}>
          {!compact && primaryAction && <View style={stackActions ? undefined : s.actionSlot}><ActionCapsule {...primaryAction} large /></View>}
          {secondaryAction && <View style={stackActions ? undefined : s.actionSlot}><ActionCapsule {...secondaryAction} selected large /></View>}
        </View>
      )}
      {archive.sections.length > 0 && (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel="记忆档案，查看完整设定"
            onPress={() => setArchiveOpen(true)}
            style={({ pressed }) => [s.fullWidth, s.archiveEntry,
              pressed && { transform: [{ scale: motionTokens.pressScale }] }]}>
            <LiquidGlassSurface glass borderRadius={RADIUS.bubble} style={StyleSheet.absoluteFill} />
            <Ionicons name="book-outline" size={19} color={ui.accentInk} />
            <View style={s.entryLabel}>
              <Text style={s.entryTitle}>记忆档案</Text>
              <Text style={s.interestText}>查看完整设定</Text>
            </View>
            <Ionicons name="chevron-forward" size={17} style={opticalIcon("chevron-forward", 17)} color={ui.muted} />
          </Pressable>
          <BottomSheet visible={archiveOpen} title="记忆档案" onClose={() => setArchiveOpen(false)}>
            <View style={s.archiveContent}>
              {archive.sections.map((section, index) => (
                <View key={index} style={s.section}>
                  <Text accessibilityRole="header" style={s.sectionTitle}>{section.title}</Text>
                  <Text selectable style={s.sectionText}>{section.body}</Text>
                </View>
              ))}
            </View>
          </BottomSheet>
        </>
      )}
    </View>
  );
}

function Stat({ count, label, onPress }: { count: number; label: string; onPress?: () => void }) {
  const s = useThemedStyles(createStyles);
  const value = <><Text style={s.count}>{count}</Text><Text style={s.meta}>{label}</Text></>;
  return onPress
    ? <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel={`${label} ${count}`} style={s.stat} contentStyle={s.statInner} onPress={onPress}>{value}</PressableScale>
    : <View style={s.stat}>{value}</View>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  fullWidth: { width: "100%", alignSelf: "stretch", minWidth: 0 },
  interestRail: { gap: 7, paddingVertical: 2, flexGrow: 1, justifyContent: "center" },
  interest: {
    maxWidth: 220, paddingHorizontal: 11, paddingVertical: 5, borderRadius: RADIUS.pill,
    backgroundColor: ui.background[0], borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line,
  },
  interestText: { fontSize: 12, color: ui.muted },
  archiveEntry: {
    flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52,
    paddingHorizontal: CHROME.screenInset, paddingVertical: 8,
  },
  entryLabel: { flex: 1, gap: 2 },
  entryTitle: { fontSize: 14, fontWeight: "600", color: ui.ink },
  archiveContent: { width: "100%", alignSelf: "stretch", gap: 10 },
  section: { width: "100%", padding: CHROME.screenInset, gap: 7, backgroundColor: ui.background[0], borderRadius: RADIUS.bubble },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: ui.ink, textAlign: "left" },
  sectionText: { fontSize: 14, lineHeight: 23, color: ui.ink, textAlign: "left" },
  profile: { width: "100%", alignSelf: "stretch", minWidth: 0, alignItems: "center", gap: 8, paddingVertical: 10, backgroundColor: "transparent" },
  compactProfile: { alignItems: "stretch", gap: 6, paddingVertical: 2 },
  compactHeaderRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  compactHeaderBody: { flex: 1, minWidth: 0, gap: 4 },
  compactTitleLine: { flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" },
  compactName: { fontSize: 19, fontWeight: "700", color: ui.ink, flexShrink: 1 },
  compactHandleContent: { paddingHorizontal: 2, minHeight: 22, justifyContent: "center" },
  compactMeta: { fontSize: 12, color: ui.muted },
  compactBio: { fontSize: 13, lineHeight: 18, color: ui.ink },
  compactFooterRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 2 },
  compactStats: { flexDirection: "row", alignItems: "center", gap: 14 },
  editProfileWrap: { borderRadius: RADIUS.pill, borderWidth: 0.5, overflow: "hidden", backgroundColor: "transparent" },
  editProfile: { minHeight: 36, justifyContent: "center", paddingHorizontal: 14, borderRadius: RADIUS.pill, backgroundColor: "transparent" },
  editLabel: { fontSize: 13, fontWeight: "600", color: ui.ink },
  avatarHaloWrap: { position: "relative", alignItems: "center", justifyContent: "center" },
  avatarHalo: { position: "absolute", width: 96, height: 96, borderRadius: 48, opacity: 0.45 },
  name: { fontSize: 22, fontWeight: "700", textAlign: "center", color: ui.ink },
  handle: { maxWidth: "90%", backgroundColor: "transparent" },
  handleContent: { paddingHorizontal: 8, minHeight: 24, justifyContent: "center" },
  handleMeta: { fontSize: 11.5, textAlign: "center", color: ui.muted },
  notice: { position: "absolute", top: 4, right: 4, zIndex: 3, paddingHorizontal: 12, paddingVertical: 6 },
  meta: { fontSize: 12.5, textAlign: "center", color: ui.muted },
  bio: { fontSize: 14, lineHeight: 21, textAlign: "center", color: ui.ink, paddingHorizontal: 12 },
  actionSlot: { flex: 1, minWidth: 0, maxWidth: 168 },
  actions: { alignSelf: "stretch", flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 10 },
  stackedActions: { flexDirection: "column", alignItems: "stretch" },
  stats: { flexWrap: "wrap", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24, marginVertical: 6 },
  stat: { minWidth: 52, minHeight: 44, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  statInner: { alignItems: "center", justifyContent: "center", gap: 2 },
  count: { fontSize: 18, fontWeight: "700", color: ui.ink, fontVariant: ["tabular-nums"] },
});
