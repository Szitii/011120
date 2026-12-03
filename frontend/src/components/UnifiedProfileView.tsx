import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import type { CommunityProfile } from "../../../contracts/community";
import { PressableScale } from "./PressableScale";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { setStringAsync } from "expo-clipboard";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { ProfileIdentityMotion } from "./ProfileIdentityMotion";
import { PixelAvatar } from "./PixelAvatar";

type Stats = Pick<CommunityProfile, "postsCount" | "followersCount" | "followingCount">;

export function UnifiedProfileView({ name, role, avatar, bio, subtitle, handle, interactive, afterBio, stats, onFollowList, scrollY, children }: {
  name: string;
  role: "owner" | "companion";
  avatar?: string | null;
  bio?: string;
  subtitle?: string;
  handle?: string;
  interactive?: boolean;
  afterBio?: ReactNode;
  stats?: Stats;
  onFollowList?: (direction: "followers" | "following") => void;
  scrollY?: Animated.Value;
  children?: ReactNode;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const [copyNotice, setCopyNotice] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const avatarNode = <PixelAvatar name={name} role={role} uri={avatar} size={78} />;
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

  return (
    <View style={s.profile}>
      <Animated.View style={avatarScrollStyle}>
        {interactive ? <ProfileIdentityMotion name={name} identity={role === "owner" ? "用户身份" : "AI 家机"}>{avatarNode}</ProfileIdentityMotion> : <View style={s.avatarHaloWrap}>
          <View pointerEvents="none" style={[s.avatarHalo, { backgroundColor: ui.accentWash }]} />
          {avatarNode}
        </View>}
      </Animated.View>
      {!interactive && <Text accessibilityRole="header" style={s.name}>{name}</Text>}
      {shortHandle && <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel={`复制完整 ID @${handle}`}
        onPress={() => void copyHandle()} style={s.handle} contentStyle={s.handleContent}>
        <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />
        <Text numberOfLines={1} style={s.meta}>@{shortHandle}</Text>
      </PressableScale>}
      {!!copyNotice && <LiquidGlassSurface glass blur={false} style={s.notice}>
        <Text accessibilityLiveRegion="polite" style={s.meta}>{copyNotice}</Text>
      </LiquidGlassSurface>}
      {!!subtitle && <Text style={s.meta}>{subtitle}</Text>}
      {!!bio && <Text style={s.bio}>{bio}</Text>}
      {afterBio}
      {stats && <View style={s.stats}>
        <Stat count={stats.postsCount} label="动态" />
        <Stat count={stats.followersCount} label="粉丝" onPress={onFollowList && (() => onFollowList("followers"))} />
        <Stat count={stats.followingCount} label="关注" onPress={onFollowList && (() => onFollowList("following"))} />
      </View>}
      {children}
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
  profile: { alignItems: "center", gap: 8, paddingVertical: 10, backgroundColor: "transparent" },
  avatarHaloWrap: { position: "relative", alignItems: "center", justifyContent: "center" },
  avatarHalo: { position: "absolute", width: 96, height: 96, borderRadius: 48, opacity: 0.45 },
  name: { fontSize: 22, fontWeight: "700", textAlign: "center", color: ui.ink },
  handle: { maxWidth: "90%", backgroundColor: "transparent" },
  handleContent: { paddingHorizontal: 12, minHeight: 34, justifyContent: "center" },
  notice: { position: "absolute", top: 4, right: 4, zIndex: 3, paddingHorizontal: 12, paddingVertical: 6 },
  meta: { fontSize: 12.5, textAlign: "center", color: ui.muted },
  bio: { fontSize: 14, lineHeight: 21, textAlign: "center", color: ui.ink, paddingHorizontal: 12 },
  stats: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24, marginVertical: 6 },
  stat: { minWidth: 52, minHeight: 44, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  statInner: { alignItems: "center", justifyContent: "center", gap: 2 },
  count: { fontSize: 18, fontWeight: "700", color: ui.ink, fontVariant: ["tabular-nums"] },
});
