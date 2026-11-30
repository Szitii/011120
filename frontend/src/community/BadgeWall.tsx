import { useEffect, useRef, useState } from "react";
import { Switch, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Badge, BadgeWall } from "../../../contracts/chat";
import type { ActorContext, CommunityBadges } from "../../../contracts/community";
import { safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { useSkin } from "../theme/SkinProvider";
import type { CommunityClient } from "./client";
import { CommunityButton, useCommunityStyles } from "./components";

const BADGE_ICONS = {
  together_7: "calendar-outline", together_30: "calendar-outline", together_100: "calendar-outline",
  together_365: "calendar-outline", married: "heart-outline", diary_1: "book-outline", diary_10: "book-outline",
  memories_50: "sparkles-outline", post_1: "chatbubble-outline", likes_100: "thumbs-up-outline",
} as const;

function BadgeItems({ items }: { items: Badge[] }) {
  const { ui } = useSkin();
  const styles = useCommunityStyles();
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.author}>徽章墙</Text>
    {items.map(item => <View key={item.id} style={styles.row}>
      <Ionicons name={Object.hasOwn(BADGE_ICONS, item.id)
        ? BADGE_ICONS[item.id as keyof typeof BADGE_ICONS] : item.earnedAt ? "ribbon" : "ribbon-outline"} size={22} color={item.earnedAt ? ui.accentInk : ui.muted} />
      <View style={{ flex: 1 }}>
        <Text style={styles.author}>{item.title}</Text>
        {!!item.description && <Text style={styles.meta}>{item.description}</Text>}
        {!item.earnedAt && <Text style={styles.meta}>{item.progress
          ? `未点亮 · ${item.progress.now} / ${item.progress.target}` : "未点亮"}</Text>}
      </View>
    </View>)}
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
  const { ui } = useSkin();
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

  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.author}>徽章公开设置</Text>
    {wall ? <>
      <View style={styles.row}>
        <Text style={styles.body}>在主页上展示徽章</Text>
        <Switch accessibilityLabel="在主页上展示徽章" value={wall.public} disabled={saving || !client.showCompanionBadges}
          trackColor={{ true: ui.accent }} onValueChange={value => void save(value)} />
      </View>
      {wall.items.length > 0 && <BadgeItems items={wall.items} />}
    </> : error ? <CommunityButton label="重试" onPress={() => { setError(""); retry(value => value + 1); }} />
      : <Text style={styles.meta}>正在读取徽章…</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </View>;
}
