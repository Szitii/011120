import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { hapticImpactLight, hapticSelection } from "../utils/haptics";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { PressableScale } from "../components/PressableScale";
import type { OwnerCompanionSummary } from "../contracts";
import type { Badge, BadgeWall } from "../../../contracts/chat";
import type { ActorContext, CommunityBadges } from "../../../contracts/community";
import { safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { motionTokens } from "../theme/motionTokens";
import type { UiPalette } from "../theme/skinTokens";
import { BottomSheet } from "../components/BottomSheet";
import type { CommunityClient } from "./client";
import { CommunityButton, useCommunityStyles } from "./components";
import { badgeDate, BadgeInspector, Medallion } from "./BadgeInspector";

const GRID_GAP = 8;
const COLUMNS = 3;

function badgeStatus(item: Badge) {
  if (item.earnedAt) return "已点亮";
  return item.progress ? `${item.progress.now} / ${item.progress.target}` : "未点亮";
}

function BadgeItems({ items, embedded = false, compact = false }: { items: Badge[]; embedded?: boolean; compact?: boolean }) {
  const styles = useCommunityStyles();
  const gridStyles = useThemedStyles(createGridStyles);
  const { ui } = useSkin();
  const [focused, setFocused] = useState<Badge>();
  const [locked, setLocked] = useState<Badge>();
  const [showProgress, setShowProgress] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const rows = Array.from({ length: Math.ceil(items.length / COLUMNS) }, (_, index) =>
    items.slice(index * COLUMNS, (index + 1) * COLUMNS));
  const earned = items.filter(item => item.earnedAt).length;

  const compactPreviewItems = useMemo(() => {
    const unlocked = items.filter(item => item.earnedAt);
    const nextLocked = items.find(item => !item.earnedAt);
    return nextLocked ? [...unlocked, nextLocked] : unlocked;
  }, [items]);

  function open(item: Badge) {
    if (item.earnedAt) {
      hapticImpactLight();
      setFocused(item);
    } else {
      hapticSelection();
      setLocked(item);
      setShowProgress(true);
    }
  }

  const renderGrid = () => (
    <View style={[gridStyles.fullWidth, gridStyles.grid]}>
      {rows.map(row => (
        <View key={row[0].id} style={[gridStyles.fullWidth, gridStyles.row]}>
          {row.map(item => (
            <Pressable key={item.id} accessibilityRole="button"
              accessibilityLabel={`${item.title}，${badgeStatus(item)}`}
              onPress={() => open(item)}
              style={({ pressed }) => [gridStyles.column, gridStyles.tile,
                pressed && { transform: [{ scale: motionTokens.pressScale }] }]}>
              <Medallion item={item} />
              <Text style={gridStyles.tileTitle} numberOfLines={2}>{item.title}</Text>
              <Text style={gridStyles.status} numberOfLines={1}>
                {item.earnedAt ? badgeDate(item.earnedAt, true) || badgeStatus(item) : badgeStatus(item)}
              </Text>
            </Pressable>
          ))}
          {Array.from({ length: COLUMNS - row.length }, (_, index) => <View key={index} style={gridStyles.column} />)}
        </View>
      ))}
    </View>
  );

  return <View style={[!embedded && styles.card, gridStyles.fullWidth, embedded && gridStyles.embedded]}>
    {compact ? (
      <PressableScale
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`纪念章，已点亮 ${earned} / ${items.length}，查看全部`}
        onPress={() => setSheetOpen(true)}
        style={gridStyles.headingPress}
        contentStyle={gridStyles.heading}
      >
        <Text accessibilityRole="header" style={styles.author}>纪念章</Text>
        <View style={gridStyles.headingRight}>
          <Text style={gridStyles.count}>{`${earned} / ${items.length}`}</Text>
          <Ionicons name="chevron-forward" size={14} color={ui.muted} />
        </View>
      </PressableScale>
    ) : (
      <View style={gridStyles.heading}>
        <Text accessibilityRole="header" style={styles.author}>纪念章</Text>
        <Text style={gridStyles.count}>{embedded ? `${earned} / ${items.length}` : `${earned} 枚`}</Text>
      </View>
    )}

    {compact ? (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={gridStyles.compactRow}
      >
        {compactPreviewItems.map(item => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}，${badgeStatus(item)}`}
            onPress={() => open(item)}
            style={({ pressed }) => [gridStyles.compactTile, pressed && { transform: [{ scale: motionTokens.pressScale }] }]}
          >
            <Medallion item={item} />
            <Text style={gridStyles.tileTitle} numberOfLines={1}>{item.title}</Text>
            <Text style={gridStyles.status} numberOfLines={1}>
              {item.earnedAt ? badgeDate(item.earnedAt, true) || badgeStatus(item) : badgeStatus(item)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    ) : renderGrid()}

    {compact && (
      <BottomSheet
        visible={sheetOpen && !focused && !showProgress}
        title="纪念章"
        badge={`${earned} / ${items.length}`}
        onClose={() => setSheetOpen(false)}
      >
        {renderGrid()}
      </BottomSheet>
    )}
    {focused && <BadgeInspector badge={focused} onClose={() => setFocused(undefined)} />}
    {(embedded || compact) && (
      <BottomSheet visible={showProgress} title={locked?.title} onClose={() => setShowProgress(false)}>
        {locked && <View style={gridStyles.detailContent}>
          {!!locked.description && <Text style={styles.body}>{locked.description}</Text>}
          <Text style={styles.meta}>{badgeStatus(locked)}</Text>
        </View>}
      </BottomSheet>
    )}
  </View>;
}

const createGridStyles = (ui: UiPalette) => StyleSheet.create({
  fullWidth: { width: "100%", alignSelf: "stretch", minWidth: 0 },
  embedded: { gap: GRID_GAP },
  headingPress: { width: "100%" },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: GRID_GAP, minHeight: 28 },
  headingRight: { flexDirection: "row", alignItems: "center", gap: 3 },
  count: { fontSize: 12, color: ui.muted, fontVariant: ["tabular-nums"] },
  compactRow: { flexDirection: "row", gap: 10, paddingTop: 2, paddingBottom: 2 },
  compactTile: {
    width: 78, minHeight: 92, borderRadius: RADIUS.bubble,
    paddingVertical: 6, paddingHorizontal: 4, alignItems: "center", gap: 4,
  },
  grid: { gap: GRID_GAP },
  row: { flexDirection: "row", gap: GRID_GAP },
  column: { flex: 1, flexBasis: 0, minWidth: 0 },
  tile: {
    minHeight: 100, minWidth: 0, borderRadius: RADIUS.bubble,
    paddingVertical: GRID_GAP, paddingHorizontal: 3, alignItems: "center", gap: 4,
  },
  tileTitle: { width: "100%", color: ui.ink, fontSize: 12, fontWeight: "600", textAlign: "center" },
  status: { width: "100%", color: ui.muted, fontSize: 11, textAlign: "center" },
  detailContent: { width: "100%", gap: GRID_GAP, paddingBottom: CHROME.screenInset },
});

const width = { width: "100%", alignSelf: "stretch" } as const;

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
  return <View style={[s.card, width]}>
    <Text accessibilityRole="header" style={s.author}>{companion ? `${companion.displayName}的徽章陈列` : "家机徽章陈列"}</Text>
    {wall?.items.length ? <BadgeItems items={wall.items} embedded /> : null}
    {error !== "" && <><Text accessibilityRole="alert" style={s.error}>{error}</Text>
      <CommunityButton label="重试徽章" onPress={() => setRetry(value => value + 1)} /></>}
    {companion && client?.companionBadges && !wall && !error && <Text style={s.meta}>正在读取徽章…</Text>}
    {(!companion || (wall && !wall.items.length)) && <View style={{ alignSelf: "flex-start" }}>
      <Ionicons name="lock-closed-outline" size={22} color={ui.muted} />
    </View>}
    {!companion ? <CommunityButton label="添加家机" onPress={onAddCompanion} /> : !client?.companionBadges
      ? <Text style={s.meta}>当前无法读取这台家机的徽章。</Text> : wall && !anyEarned
        ? <CommunityButton label="查看解锁条件" onPress={() => setRules(true)} /> : null}
    <BottomSheet visible={rules} title="徽章解锁条件" onClose={() => setRules(false)}>
      {wall?.items.length ? wall.items.map(item => <View key={item.id} style={s.card}>
        <Text style={s.author}>{item.title}</Text>
        {!!item.description && <Text style={s.meta}>{item.description}</Text>}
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
  return wall?.public && wall.items.length > 0 ? <LiquidGlassSurface glass borderRadius={RADIUS.cardInner}
    style={{ marginHorizontal: CHROME.screenInset, padding: CHROME.gridGap }}>
    <BadgeItems items={wall.items} compact embedded />
  </LiquidGlassSurface> : null;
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

  return <View style={[styles.card, width, { borderWidth: 0, borderRadius: RADIUS.cardOuter }]}>
    <Text accessibilityRole="header" style={styles.author}>徽章公开设置</Text>
    {wall ? <>
      <View style={styles.row}>
        <Text style={styles.body}>在主页上展示徽章</Text>
        <ElasticSwitch accessibilityLabel="在主页上展示徽章" value={wall.public} disabled={saving || !client.showCompanionBadges}
          onValueChange={value => void save(value)} />
      </View>
      {wall.items.length > 0 && <BadgeItems items={wall.items} embedded />}
    </> : error ? <CommunityButton label="重试" onPress={() => { setError(""); retry(value => value + 1); }} />
      : <Text style={styles.meta}>正在读取徽章…</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </View>;
}
