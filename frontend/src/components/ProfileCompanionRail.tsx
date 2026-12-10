import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { companionModeLabel, type CompanionModes } from "../onboarding/companion-setup";
import type { OwnerCompanionSummary } from "../contracts";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { GlassPopover } from "./GlassPopover";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { StableAvatar } from "./StableAvatar";
import { PressableScale } from "./PressableScale";
import { SpecularSweep } from "./SpecularSweep";
import { hapticImpactLight } from "../utils/haptics";

const CARD = 148;
const STEP = CARD + CHROME.gridGap;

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
  const scroll = useRef(new Animated.Value(0)).current;
  const rail = useRef<ComponentRef<typeof Animated.ScrollView>>(null);
  const activeIndex = items.findIndex(item => item.companionId === currentId);
  useEffect(() => {
    if (visible && activeIndex >= 0) rail.current?.scrollTo({ x: activeIndex * STEP, animated: !reduced });
  }, [activeIndex, reduced, visible]);
  const [width, setWidth] = useState(0);
  const [centered, setCentered] = useState(0);
  const [menuAnchor, setMenu] = useState<{ id: string; x?: number; y?: number }>();
  const menu = items.find(item => item.companionId === menuAnchor?.id);
  const anchorStyle = menuAnchor?.x !== undefined && menuAnchor.y !== undefined ? {
    left: Math.max(CHROME.screenInset, Math.min(menuAnchor.x - 92, viewport.width - 184 - CHROME.screenInset)),
    top: Math.max(CHROME.screenInset, Math.min(menuAnchor.y + 8, viewport.height - 160)),
    right: undefined,
  } : undefined;
  const [pulseId, setPulseId] = useState<string>();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      pulse.stopAnimation();
      setPulseId(undefined);
      setMenu(undefined);
    }
    return () => pulse.stopAnimation();
  }, [pulse, visible]);

  function chat(item: OwnerCompanionSummary) {
    if (!onChat) return;
    hapticImpactLight();
    if (reduced) { onChat(item); return; }
    pulse.stopAnimation();
    setPulseId(item.companionId);
    pulse.setValue(0);
    Animated.timing(pulse, { toValue: 1, duration: 220, useNativeDriver: Platform.OS !== "web" })
      .start(({ finished }) => { if (finished) { setPulseId(undefined); onChat(item); } });
  }

  return <>
    <Animated.ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      contentContainerStyle={[styles.row, { paddingHorizontal: CHROME.screenInset }]} scrollEventThrottle={16}
      onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scroll } } }], {
        useNativeDriver: Platform.OS !== "web",
        listener: (event: { nativeEvent: { contentOffset: { x: number } } }) => {
          setCentered(Math.max(0, Math.round(event.nativeEvent.contentOffset.x / STEP)));
        },
      })}>
      {items.map((item, index) => {
        const center = index * STEP;
        const inputRange = [center - STEP, center, center + STEP];
        const active = currentId === item.companionId;
        return <Animated.View key={item.companionId} style={[styles.card, !reduced && width > 0 && { transform: [
          { translateY: scroll.interpolate({ inputRange, outputRange: [0, -8, 0], extrapolate: "clamp" }) },
          { scale: scroll.interpolate({ inputRange, outputRange: [0.94, 1.025, 0.94], extrapolate: "clamp" }) },
        ] }]}>
          <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
          <SpecularSweep triggerKey={Math.min(centered, items.length)} active={centered === index} borderRadius={RADIUS.cardOuter} />
          <PressableScale variant="card" haptic="selection" accessibilityRole="button"
            accessibilityLabel={`打开 ${item.displayName} 的主页，${companionModeLabel(modes[item.companionId])}`} accessibilityHint="长按打开快捷菜单" accessibilityActions={[{ name: "options", label: "打开快捷菜单" }]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === "options") setMenu({ id: item.companionId }); }}
            onPress={() => onProfile(item)} onLongPress={event => {
              hapticImpactLight();
              setMenu({ id: item.companionId, x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
            }}
            style={styles.transparent} contentStyle={styles.identity}>
            <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={38} />
            <Text numberOfLines={1} style={[styles.name, { color: ui.ink }]}>{item.displayName}</Text>
            <Text numberOfLines={1} style={[styles.statusText, { color: ui.muted }]}>{companionModeLabel(modes[item.companionId])}</Text>
            <View style={styles.status}>
              {active && <StatusDroplet />}
              <Text numberOfLines={1} style={[styles.statusText, { color: ui.muted }]}>{active ? "正在小家" : "可切换到小家"}</Text>
            </View>
          </PressableScale>
          {onChat && <PressableScale accessibilityRole="button" accessibilityLabel={`与 ${item.displayName} 聊天`}
            onPress={() => chat(item)} style={styles.transparent} contentStyle={styles.chat}>
            <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />
            {pulseId === item.companionId && <Animated.View pointerEvents="none" style={[styles.pulse, {
              backgroundColor: ui.iceBlue,
              opacity: pulse.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0.12, 0.72, 0] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.24] }) }],
            }]} />}
            <Text style={[styles.name, { color: ui.accentInk }]}>聊天</Text>
          </PressableScale>}
        </Animated.View>;
      })}
      <PressableScale variant="card" haptic="selection" accessibilityRole="button" accessibilityLabel="添加家机"
        onPress={onAdd} style={styles.add} contentStyle={styles.addContent}>
        <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
        <Ionicons name="add" size={22} color={ui.accentInk} />
        <Text style={{ color: ui.accentInk }}>添加</Text>
      </PressableScale>
    </Animated.ScrollView>
    <GlassPopover visible={!!menu} anchorStyle={anchorStyle} onClose={() => setMenu(undefined)} items={menu ? [
      { key: "home", label: "进小家", icon: "home-outline", onPress: () => onHome(menu) },
      ...(onChat ? [{ key: "chat", label: "聊天", icon: "chatbubble-outline" as const, onPress: () => onChat(menu) }] : []),
      { key: "profile", label: "看主页", icon: "person-outline", onPress: () => onProfile(menu) },
    ] : []} />
  </>;
}

function StatusDroplet() {
  const { ui } = useSkin();
  const reduced = useReducedMotion();
  const glow = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return;
    const motion = Animated.sequence([
      animateWithMotion(glow, 0.45, "gentle", false),
      animateWithMotion(glow, 1, "gentle", false),
    ]);
    motion.start();
    return () => motion.stop();
  }, [glow, reduced]);
  return <Animated.View pointerEvents="none" style={[styles.droplet, {
    backgroundColor: ui.accent, boxShadow: `0px 0px 7px ${ui.highlight}`, opacity: reduced ? 1 : glow,
  }]} />;
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: "transparent" },
  row: { gap: CHROME.gridGap, paddingVertical: CHROME.gridGap },
  card: { width: CARD, borderRadius: RADIUS.cardOuter, backgroundColor: "transparent", padding: CHROME.gridGap, gap: 8 },
  identity: { gap: 4 },
  name: { fontSize: 14, fontWeight: "600" },
  status: { flexDirection: "row", alignItems: "center", gap: 5 },
  statusText: { fontSize: 11.5 },
  droplet: { width: 7, height: 7, borderRadius: RADIUS.chip },
  chat: { minHeight: 34, justifyContent: "center", alignItems: "center" },
  pulse: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.chip },
  add: { width: CARD, borderRadius: RADIUS.cardOuter, backgroundColor: "transparent", justifyContent: "center" },
  addContent: { flex: 1, minHeight: 104, justifyContent: "center", alignItems: "center", gap: 6 },
});
