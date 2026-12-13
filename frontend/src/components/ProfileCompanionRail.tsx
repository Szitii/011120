import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { companionModeLabel, type CompanionModes } from "../onboarding/companion-setup";
import type { OwnerCompanionSummary } from "../contracts";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { GlassPopover } from "./GlassPopover";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { StableAvatar } from "./StableAvatar";
import { PressableScale } from "./PressableScale";
import { hapticImpactLight } from "../utils/haptics";

const CARD = 148;


export function ProfileCompanionRail({ items, modes, currentId, visible, onAdd, onProfile, onChat, onHome }: {
  items: readonly OwnerCompanionSummary[];
  modes: CompanionModes;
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
        return <View key={item.companionId} style={[styles.card, {
          width: cardWidth, backgroundColor: active ? ui.accentWash : "transparent",
          borderColor: active ? ui.accentInk : ui.line,
        }]}>
          <PressableScale variant="card" haptic="selection" accessibilityRole="button"
            accessibilityLabel={`打开 ${item.displayName} 的主页，${companionModeLabel(modes[item.companionId])}`} accessibilityHint="长按打开快捷菜单" accessibilityActions={[{ name: "options", label: "打开快捷菜单" }]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === "options") setMenu({ id: item.companionId }); }}
            onPress={() => onProfile(item)} onLongPress={event => {
              hapticImpactLight();
              setMenu({ id: item.companionId, x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
            }}
            style={styles.flex} contentStyle={styles.identity}>
            <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={38} />
            <Text numberOfLines={1} style={[styles.name, { color: ui.ink }]}>{item.displayName}</Text>
            <Text numberOfLines={1} style={[styles.statusText, { color: ui.muted }]}>{companionModeLabel(modes[item.companionId])}</Text>
            {active && <Text style={[styles.statusText, { color: ui.accentInk }]}>当前小家</Text>}
          </PressableScale>
          <View style={styles.actions}>
            <PressableScale accessibilityRole="button" haptic="selection"
              accessibilityLabel={active ? `进入 ${item.displayName} 的小家` : `切换到 ${item.displayName} 的小家`}
              onPress={() => onHome(item)} contentStyle={styles.home}>
              <Ionicons name={active ? "home" : "home-outline"} size={18} color={ui.accentInk} />
            </PressableScale>
            {onChat && <PressableScale accessibilityRole="button" accessibilityLabel={`与 ${item.displayName} 聊天`}
              haptic="impactLight" onPress={() => onChat(item)} style={styles.flex} contentStyle={styles.chat}>
              <Text style={[styles.name, { color: ui.accentInk }]}>聊天</Text>
            </PressableScale>}
          </View>
        </View>;
      })}
      <PressableScale variant="card" haptic="selection" accessibilityRole="button" accessibilityLabel="添加家机"
        onPress={onAdd} style={[styles.add, { width: cardWidth }]} contentStyle={styles.addContent}>
        <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
        <Ionicons name="add" size={22} color={ui.accentInk} />
        <Text style={{ color: ui.accentInk }}>添加</Text>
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
  flex: { flex: 1 },
  row: { gap: CHROME.gridGap, padding: CHROME.screenInset },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.cardOuter, padding: CHROME.gridGap, gap: 8 },
  identity: { gap: 4, alignItems: "center" },
  name: { fontSize: 14, fontWeight: "600" },
  statusText: { fontSize: 12 },
  actions: { flexDirection: "row", alignItems: "center" },
  home: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" },
  chat: { minHeight: 44, justifyContent: "center", alignItems: "center" },
  add: { borderRadius: RADIUS.cardOuter, backgroundColor: "transparent", justifyContent: "center" },
  addContent: { flex: 1, minHeight: 104, justifyContent: "center", alignItems: "center", gap: 6 },
});
