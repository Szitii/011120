import { BottomSheet } from "../components/BottomSheet";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import type { Badge, BadgeWall } from "../../../contracts/chat";
import type { ActorContext, CommunityBadges } from "../../../contracts/community";
import { safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { RADIUS } from "../theme/layoutTokens";
import type { OwnerCompanionSummary } from "../contracts";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";
import type { CommunityClient } from "./client";
import { CommunityButton, useCommunityStyles } from "./components";

const BADGE_ICONS = {
  together_7: "calendar-outline", together_30: "calendar-outline", together_100: "calendar-outline",
  together_365: "calendar-outline", married: "heart-outline", diary_1: "book-outline", diary_10: "book-outline",
  memories_50: "sparkles-outline", post_1: "chatbubble-outline", likes_100: "thumbs-up-outline",
} as const;

function badgeDescription(item: Badge) {
  return item.description?.replace(/主人/g, "用户").replace(/真人/g, "用户");
}

function resolveBadgeIcon(item: Badge) {
  return Object.hasOwn(BADGE_ICONS, item.id)
    ? BADGE_ICONS[item.id as keyof typeof BADGE_ICONS]
    : item.earnedAt ? "ribbon" : "ribbon-outline";
}

/**
 * 徽章 3D 实体把玩聚焦弹窗：
 * 点击已解锁徽章后，支持手指在表面拖拽自由倾斜（perspective 置于 rotateX/rotateY 之前），
 * 表面同步掠过随倾角移动的液态银白镜面反光，松手弹簧回正（Reduce Motion 下切换为静态聚焦展示）。
 */
function BadgeInspectModal({ badge, onClose }: { badge: Badge | null; onClose: () => void }) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const glassTint = skin.isDark ? "dark" : "light";
  const native = Platform.OS !== "web";

  const tiltX = useRef(new Animated.Value(0)).current;
  const tiltY = useRef(new Animated.Value(0)).current;
  const shake = useRef(new Animated.Value(0)).current;
  const earned = !!badge?.earnedAt;

  useEffect(() => {
    if (!badge || earned || reducedMotion) return;
    shake.setValue(-1);
    const motion = animateWithMotion(shake, 0, "snappy", false);
    motion.start();
    return () => motion.stop();
  }, [badge, earned, reducedMotion, shake]);

  useEffect(() => {
    tiltX.setValue(0);
    tiltY.setValue(0);
  }, [badge, tiltX, tiltY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !reducedMotion && earned,
        onMoveShouldSetPanResponder: () => !reducedMotion && earned,
        onPanResponderMove: (_e, g) => {
          if (reducedMotion) return;
          tiltY.setValue(Math.max(-1, Math.min(1, g.dx / 90)));
          tiltX.setValue(Math.max(-1, Math.min(1, -g.dy / 90)));
        },
        onPanResponderRelease: () => {
          if (reducedMotion) return;
          hapticImpactLight();
          Animated.parallel([
            Animated.spring(tiltX, { toValue: 0, speed: 18, bounciness: 8, useNativeDriver: native }),
            Animated.spring(tiltY, { toValue: 0, speed: 18, bounciness: 8, useNativeDriver: native }),
          ]).start();
        },
        onPanResponderTerminate: () => {
          if (reducedMotion) return;
          Animated.parallel([
            Animated.spring(tiltX, { toValue: 0, speed: 18, bounciness: 8, useNativeDriver: native }),
            Animated.spring(tiltY, { toValue: 0, speed: 18, bounciness: 8, useNativeDriver: native }),
          ]).start();
        },
      }),
    [native, reducedMotion, tiltX, tiltY, earned],
  );

  if (!badge) return null;

  const rotateX = tiltX.interpolate({ inputRange: [-1, 1], outputRange: ["-18deg", "18deg"] });
  const rotateY = tiltY.interpolate({ inputRange: [-1, 1], outputRange: ["-18deg", "18deg"] });
  const sheenX = tiltY.interpolate({ inputRange: [-1, 1], outputRange: [-70, 70] });
  const sheenY = tiltX.interpolate({ inputRange: [-1, 1], outputRange: [40, -40] });

  return (
    <Modal visible transparent animationType={reducedMotion ? "none" : "fade"} onRequestClose={onClose}>
      <View style={[modalStyles.backdrop, { backgroundColor: ui.scrim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭徽章预览" />
        <Animated.View
          {...panResponder.panHandlers}
          style={[
            modalStyles.cardWrap,
            earned && !reducedMotion && Platform.OS === "web" && ({ touchAction: "none" } as ViewStyle),
            !reducedMotion && earned && {
              transform: [{ perspective: 800 }, { rotateX }, { rotateY }],
            },
          ]}
        >
          <LiquidGlassSurface glass tint={glassTint} variant="popover" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
          <Animated.View style={[modalStyles.medallion, { backgroundColor: ui.accentWash, borderColor: ui.highlight },
            !earned && !reducedMotion && { transform: [{ rotate: shake.interpolate({ inputRange: [-1, 1], outputRange: ["-13deg", "13deg"] }) }],
              opacity: shake.interpolate({ inputRange: [-1, 0], outputRange: [0.55, 1], extrapolate: "clamp" }) }]}>
            {earned && <LinearGradient pointerEvents="none" colors={ui.sheen} style={modalStyles.medalFinish} />}
            <Ionicons name={earned ? resolveBadgeIcon(badge) : "lock-closed-outline"} size={48} color={ui.accentInk} />
            {!reducedMotion && earned && <View pointerEvents="none" style={modalStyles.medalShine}>
            <Animated.View
              pointerEvents="none"
              style={[
                modalStyles.sheenBeam,
                { transform: [{ translateX: sheenX }, { translateY: sheenY }, { rotate: "-22deg" }] },
              ]}
            >
              <LinearGradient
                colors={["rgba(255,255,255,0)", "rgba(255,255,255,0.66)", "rgba(255,255,255,0)"]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
            </View>}
          </Animated.View>
          <Text style={[modalStyles.title, { color: ui.ink }]}>{badge.title}</Text>
          {!!badge.description && <Text style={[modalStyles.desc, { color: ui.muted }]}>{badgeDescription(badge)}</Text>}
          <Text style={[modalStyles.hint, { color: ui.accentInk }]}>
            {earned ? (reducedMotion ? "已点亮徽章" : "拖动可转动徽章") : badge.progress
              ? `解锁进度 ${badge.progress.now} / ${badge.progress.target}` : "未点亮"}
          </Text>
          <PressableScale
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel="收起"
            onPress={onClose}
            style={modalStyles.closeBtnWrap}
            contentStyle={[modalStyles.closeBtn, { backgroundColor: ui.white }]}
          >
            <Text style={[modalStyles.closeText, { color: ui.ink }]}>收起</Text>
          </PressableScale>
        </Animated.View>
      </View>
    </Modal>
  );
}

function BadgeItems({ items, compact = false }: { items: Badge[]; compact?: boolean }) {
  const { ui } = useSkin();
  const styles = useCommunityStyles();
  const [focusedBadge, setFocusedBadge] = useState<Badge | null>(null);

  return (
    <View style={compact ? undefined : styles.card}>
      {!compact && <Text accessibilityRole="header" style={styles.author}>徽章墙</Text>}
      <ScrollView horizontal={compact} scrollEnabled={compact} showsHorizontalScrollIndicator={false}
        contentContainerStyle={compact ? modalStyles.badgeRail : undefined}>
      {items.map(item => {
        const unlocked = Boolean(item.earnedAt);
        return (
          <PressableScale
            key={item.id}
            haptic={unlocked ? "selection" : "impactLight"}
            accessibilityRole="button"
            accessibilityLabel={unlocked ? `查看徽章 ${item.title}` : item.title}
            onPress={() => setFocusedBadge(item)}
            style={modalStyles.transparent}
            contentStyle={compact ? modalStyles.badgeTile : styles.row}
          >
            <View style={compact ? modalStyles.medalTile : undefined}>
              {compact && <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />}
              <Ionicons name={resolveBadgeIcon(item)} size={22} color={unlocked ? ui.accentInk : ui.muted} />
              {compact && !unlocked && <Ionicons name="lock-closed" color={ui.muted} size={10} style={modalStyles.lock} />}
            </View>
            <View style={compact ? undefined : { flex: 1 }}>
              <Text numberOfLines={compact ? 1 : undefined} style={compact ? styles.meta : styles.author}>{item.title}</Text>
              {!compact && !!item.description && <Text style={styles.meta}>{badgeDescription(item)}</Text>}
              {!compact && !item.earnedAt && <Text style={styles.meta}>{item.progress
                ? `未点亮 · ${item.progress.now} / ${item.progress.target}` : "未点亮"}</Text>}
            </View>
            {!compact && unlocked && <Ionicons name="sparkles-outline" size={14} color={ui.accentInk} />}
          </PressableScale>
        );
      })}
      </ScrollView>
      <BadgeInspectModal badge={focusedBadge} onClose={() => setFocusedBadge(null)} />
    </View>
  );
}

export function CompanionBadgeDisplay({ client, companion, refreshTick, visible, onAddCompanion }: {
  client?: ChatClient; companion?: OwnerCompanionSummary; refreshTick: number; visible: boolean; onAddCompanion: () => void;
}) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const id = companion?.companionId;
  const [wall, setWall] = useState<BadgeWall>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [rules, setRules] = useState(false);
  useEffect(() => {
    if (!visible || !id || !client?.companionBadges) return;
    let active = true;
    setError("");
    void client.companionBadges(id).then(next => { if (active) setWall(next); })
      .catch(problem => { if (active) setError(safeClientMessage(problem).title); });
    return () => { active = false; };
  }, [client, id, refreshTick, retry, visible]);
  const anyEarned = wall?.items.some(item => item.earnedAt);
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.author}>{companion ? `${companion.displayName}的徽章陈列` : "家机徽章陈列"}</Text>
    {wall?.items.length ? <BadgeItems items={wall.items} compact /> : null}
    {error !== "" && <><Text accessibilityRole="alert" style={s.error}>{error}</Text>
      <CommunityButton label="重试徽章" onPress={() => setRetry(value => value + 1)} /></>}
    {companion && client?.companionBadges && !wall && !error && <Text style={s.meta}>正在读取徽章…</Text>}
    {(!companion || (wall && !wall.items.length)) && <View style={modalStyles.medalTile}>
      <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />
      <Ionicons name="lock-closed-outline" size={22} color={ui.muted} />
    </View>}
    {!companion ? <CommunityButton label="添加家机" onPress={onAddCompanion} /> : !client?.companionBadges
      ? <Text style={s.meta}>当前无法读取这台家机的徽章。</Text> : wall && !anyEarned
        ? <CommunityButton label="查看解锁条件" onPress={() => setRules(true)} /> : null}
    <BottomSheet visible={rules} title="徽章解锁条件" onClose={() => setRules(false)}>
      {wall?.items.length ? wall.items.map(item => <View key={item.id} style={s.card}>
        <Text style={s.author}>{item.title}</Text>
        {!!item.description && <Text style={s.meta}>{badgeDescription(item)}</Text>}
        {!!item.progress && <Text style={s.meta}>{item.progress.now} / {item.progress.target}</Text>}
      </View>) : <Text style={s.meta}>当前没有可解锁的徽章。</Text>}
    </BottomSheet>
  </View>;
}

export function PublicBadgeWall({ client, viewer, id }: { client: CommunityClient; viewer: ActorContext; id: string }) {
  const [wall, setWall] = useState<CommunityBadges>();
  useEffect(() => {
    let current = true;
    const actor = { kind: viewer.kind, id: viewer.id };
    void client.profileBadges?.(actor, id).then(value => { if (current) setWall(value); }).catch(() => {});
    return () => { current = false; };
  }, [client, viewer.kind, viewer.id, id]);
  return wall?.public && wall.items.length > 0 ? <BadgeItems items={wall.items} /> : null;
}

export function BadgeWallSettings({ client, id }: { client: ChatClient; id: string }) {
  const styles = useCommunityStyles();
  const [wall, setWall] = useState<BadgeWall>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const scope = useRef(0);
  useEffect(() => {
    const token = ++scope.current;
    void client.companionBadges?.(id).then(value => {
      if (scope.current === token) setWall(value);
    }).catch(problem => {
      if (scope.current === token) setError(safeClientMessage(problem).title);
    });
    return () => { scope.current++; };
  }, [attempt, client, id]);

  async function save(visible: boolean) {
    if (pending.current || !client.showCompanionBadges) return;
    pending.current = true;
    setSaving(true);
    setError("");
    const token = scope.current;
    try {
      const value = await client.showCompanionBadges(id, visible);
      if (scope.current === token) setWall(value);
    } catch (problem) {
      if (scope.current === token) setError(safeClientMessage(problem).title);
    } finally {
      pending.current = false;
      if (scope.current === token) setSaving(false);
    }
  }

  return <View style={[styles.card, { borderWidth: 0, borderRadius: RADIUS.cardOuter }]}>
    <Text accessibilityRole="header" style={styles.author}>徽章公开设置</Text>
    {wall ? <>
      <View style={styles.row}>
        <Text style={styles.body}>在主页上展示徽章</Text>
        <ElasticSwitch accessibilityLabel="在主页上展示徽章" value={wall.public} disabled={saving || !client.showCompanionBadges}
          onValueChange={value => void save(value)} />
      </View>
      {wall.items.length > 0 && <BadgeItems items={wall.items} />}
    </> : error ? <CommunityButton label="重试" onPress={() => { setError(""); retry(value => value + 1); }} />
      : <Text style={styles.meta}>正在读取徽章…</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </View>;
}

const modalStyles = StyleSheet.create({
  transparent: { backgroundColor: "transparent" },
  badgeRail: { flexDirection: "row", gap: 10, paddingVertical: 4 },
  badgeTile: { width: 64, alignItems: "center", gap: 5 },
  medalShine: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.chip, overflow: "hidden", alignItems: "center" },
  medalFinish: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.chip },
  medalTile: { width: 48, height: 48, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  lock: { position: "absolute", right: 5, bottom: 5 },
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  cardWrap: {
    width: "100%",
    maxWidth: 300,
    borderRadius: RADIUS.cardOuter,
    padding: 24,
    alignItems: "center",
    gap: 10,
    overflow: "hidden",
    backgroundColor: "transparent",
  },
  sheenBeam: {
    position: "absolute",
    top: -40,
    bottom: -40,
    width: 96,
  },
  medallion: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  title: { fontSize: 19, fontWeight: "700", textAlign: "center" },
  desc: { fontSize: 13.5, lineHeight: 20, textAlign: "center" },
  hint: { fontSize: 11.5, fontWeight: "600", marginTop: 2 },
  closeBtnWrap: { marginTop: 8, borderRadius: RADIUS.pill, backgroundColor: "transparent", overflow: "hidden" },
  closeBtn: { paddingHorizontal: 22, paddingVertical: 10, borderRadius: RADIUS.pill },
  closeText: { fontSize: 13.5, fontWeight: "600" },
});
