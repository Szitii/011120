import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { OwnerCompanionSummary } from "../contracts";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { GlassPopover } from "./GlassPopover";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { StableAvatar } from "./StableAvatar";
import { PressableScale } from "./PressableScale";
import { hapticImpactLight } from "../utils/haptics";

const CARD = 208;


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
  const cardWidth = Math.min(viewport.width - 2 * CHROME.screenInset, CARD * Math.max(1, viewport.fontScale));
  const step = cardWidth + CHROME.gridGap;
  const rail = useRef<ComponentRef<typeof ScrollView>>(null);
  const activeIndex = items.findIndex(item => item.companionId === currentId);
  useEffect(() => {
    if (visible && activeIndex >= 0) rail.current?.scrollTo({ x: activeIndex * step, animated: !reduced });
  }, [activeIndex, reduced, step, visible]);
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
      contentContainerStyle={styles.row}>
      {items.map(item => {
        const active = currentId === item.companionId;
        return <View key={item.companionId} style={[styles.card, { width: cardWidth }]}>
          <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
          {active && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ui.accentWash }]} />}
          <PressableScale variant="card" haptic="selection" accessibilityRole="button"
            accessibilityLabel={`打开 ${item.displayName} 的主页`} accessibilityHint="长按打开快捷菜单" accessibilityActions={[{ name: "options", label: "打开快捷菜单" }]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === "options") setMenu({ id: item.companionId }); }}
            onPress={() => onProfile(item)} onLongPress={event => {
              hapticImpactLight();
              setMenu({ id: item.companionId, x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
            }}
            style={styles.flex} contentStyle={styles.identity}>
            <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={36} />
            <View style={styles.identityCopy}>
              <Text numberOfLines={1} style={[styles.name, { color: ui.ink }]}>{item.displayName}</Text>
              {active && <Text numberOfLines={1} style={[styles.statusText, { color: ui.accentInk }]}>当前小家</Text>}
            </View>
          </PressableScale>
          <View style={styles.actions}>
            <PressableScale accessibilityRole="button" haptic="selection"
              accessibilityLabel={active ? `进入 ${item.displayName} 的小家` : `切换到 ${item.displayName} 的小家`}
              onPress={() => onHome(item)} contentStyle={styles.home}>
              <Ionicons name={active ? "home" : "home-outline"} size={17} color={ui.accentInk} />
            </PressableScale>
            {onChat && <PressableScale accessibilityRole="button" accessibilityLabel={`与 ${item.displayName} 聊天`}
              haptic="impactLight" onPress={() => onChat(item)} contentStyle={styles.chat}>
              <Ionicons name="chatbubble-outline" size={16} color={ui.accentInk} />
            </PressableScale>}
          </View>
        </View>;
      })}
      <PressableScale variant="card" haptic="selection" accessibilityRole="button" accessibilityLabel="添加家机"
        onPress={onAdd} style={styles.add} contentStyle={styles.addContent}>
        <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
        <Ionicons name="add" size={20} color={ui.accentInk} />
        <Text style={[styles.name, { color: ui.accentInk }]}>添加</Text>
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
  flex: { flex: 1, minWidth: 0 },
  row: { gap: CHROME.gridGap, paddingVertical: 2 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.cardInner,
    overflow: "hidden",
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 8,
    gap: 6,
  },
  identity: { flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },
  identityCopy: { flex: 1, minWidth: 0, gap: 1 },
  name: { fontSize: 13.5, fontWeight: "600" },
  statusText: { fontSize: 11 },
  actions: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 2 },
  home: { minHeight: 38, minWidth: 34, justifyContent: "center", alignItems: "center" },
  chat: { minHeight: 38, minWidth: 34, justifyContent: "center", alignItems: "center" },
  add: { borderRadius: RADIUS.cardInner, overflow: "hidden", backgroundColor: "transparent", justifyContent: "center" },
  addContent: { minHeight: 54, paddingHorizontal: 14, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 4 },
});
