import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { OwnerCompanionSummary } from "../contracts";
import { frameLeft } from "../state/web-frame";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { GlassPopover } from "./GlassPopover";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { StableAvatar } from "./StableAvatar";
import { PressableScale } from "./PressableScale";
import { hapticImpactLight } from "../utils/haptics";

const MAX_ITEM_WIDTH = 68;
const VISIBLE_SLOTS = 5;
const AVATAR_SIZE = 48;


export function ProfileCompanionRail({ items, currentId, visible, onAdd, onProfile, onChat, onHome }: {
  items: readonly OwnerCompanionSummary[];
  currentId?: string;
  visible: boolean;
  onAdd: () => void;
  onProfile: (item: OwnerCompanionSummary) => void;
  onChat?: (item: OwnerCompanionSummary) => void;
  onHome: (item: OwnerCompanionSummary) => void;
}) {
  const { ui } = useSkin();
  const viewport = useWindowDimensions();
  const reduced = useReducedMotion();
  const [railWidth, setRailWidth] = useState(0);
  const available = railWidth || viewport.width - CHROME.screenInset * 2;
  const slots = Math.min(items.length + 1, VISIBLE_SLOTS);
  const itemWidth = Math.max(AVATAR_SIZE, Math.min(MAX_ITEM_WIDTH,
    Math.floor((available - (slots - 1) * CHROME.gridGap) / slots)));
  const step = itemWidth + CHROME.gridGap;
  const maxOffset = Math.max(0, step * (items.length + 1) - CHROME.gridGap - available);
  const rail = useRef<ComponentRef<typeof ScrollView>>(null);
  const activeIndex = items.findIndex(item => item.companionId === currentId);
  useEffect(() => {
    if (visible && activeIndex >= 0) rail.current?.scrollTo({ x: Math.min(activeIndex * step, maxOffset), animated: !reduced });
  }, [activeIndex, reduced, step, visible, maxOffset]);
  const [menuAnchor, setMenu] = useState<{ id: string; x?: number; y?: number }>();
  const menu = items.find(item => item.companionId === menuAnchor?.id);
  const anchorStyle = menuAnchor?.x !== undefined && menuAnchor.y !== undefined ? {
    left: Math.max(CHROME.screenInset, Math.min(menuAnchor.x - 92, viewport.width - 184 - CHROME.screenInset)),
    top: Math.max(CHROME.screenInset, Math.min(menuAnchor.y + 8, viewport.height - 160)),
    right: undefined,
  } : undefined;
  useEffect(() => {
    if (!visible) setMenu(undefined);
  }, [visible]);

  return <>
    <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false}
      onLayout={event => setRailWidth(event.nativeEvent.layout.width)}
      contentContainerStyle={styles.row}>
      {items.map(item => {
        const active = currentId === item.companionId;
        return (
          <PressableScale
            key={item.companionId}
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel={`打开 ${item.displayName} 的主页`}
            accessibilityHint="长按打开快捷菜单"
            accessibilityActions={[{ name: "options", label: "打开快捷菜单" }]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === "options") setMenu({ id: item.companionId }); }}
            onPress={() => onProfile(item)}
            onLongPress={event => {
              hapticImpactLight();
              setMenu({ id: item.companionId, x: event.nativeEvent.pageX - frameLeft(), y: event.nativeEvent.pageY });
            }}
            style={{ width: itemWidth }}
            contentStyle={styles.itemInner}
          >
            <View style={styles.avatarBox}>
              <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={AVATAR_SIZE} />
              {active && <View style={[styles.activeDot, { backgroundColor: ui.accentInk, borderColor: ui.background[0] }]} />}
            </View>
            <Text numberOfLines={1} style={[styles.name, { color: active ? ui.ink : ui.muted, fontWeight: active ? "600" : "500" }]}>
              {item.displayName}
            </Text>
          </PressableScale>
        );
      })}
      <PressableScale
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel="添加家机"
        onPress={onAdd}
        style={{ width: itemWidth }}
        contentStyle={styles.itemInner}
      >
        <View style={styles.addCircle}>
          <LiquidGlassSurface glass blur={false} variant="capsule" borderRadius={AVATAR_SIZE / 2} style={StyleSheet.absoluteFill} />
          <Ionicons name="add" size={20} color={ui.accentInk} />
        </View>
        <Text numberOfLines={1} style={[styles.name, { color: ui.muted }]}>添加</Text>
      </PressableScale>
    </ScrollView>
    <GlassPopover visible={!!menu} anchorStyle={anchorStyle} onClose={() => setMenu(undefined)} items={menu ? [
      { key: "home", label: "进小家", icon: "home-outline", onPress: () => onHome(menu) },
      ...(onChat ? [{ key: "chat", label: "聊天", icon: "chatbubble-outline" as const, onPress: () => onChat(menu) }] : []),
      { key: "profile", label: "看主页", icon: "person-outline", onPress: () => onProfile(menu) },
    ] : []} />
  </>;
}

const styles = StyleSheet.create({
  row: { gap: CHROME.gridGap, paddingVertical: 4 },
  itemInner: { alignItems: "center", gap: 6 },
  avatarBox: { position: "relative", width: AVATAR_SIZE, height: AVATAR_SIZE },
  activeDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  name: { fontSize: 12, textAlign: "center", maxWidth: "100%" },
  addCircle: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
});
