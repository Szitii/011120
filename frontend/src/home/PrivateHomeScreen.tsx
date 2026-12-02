import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionMood, HomeChange, HomeWeek } from "../../../contracts/chat";
import { HomeRecap } from "./HomeRecap";
import { recapIsVisible } from "./recap";
import { useAppIsActive } from "../state/useAppIsActive";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { saveRoomCapture } from "../album/capture";
import { addAlbumPhoto } from "../album/store";
import { useHomeAction } from "../chat/useHomeAction";
import type { ChatClient } from "../chat/client";
import { BottomSheet } from "../components/BottomSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PearlInteractiveRoom } from "../components/PearlInteractiveRoom";
import { PixelAvatar } from "../components/PixelAvatar";
import type { OwnerCompanionSummary } from "../contracts";
import { ALBUM_SLOT_IMAGE, DIARY_SLOT_IMAGE } from "../room/roomSlots";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { AnniversaryPill } from "./AnniversaryPill";
import type { HomeScope } from "./keys";

const HOME_MAX_WIDTH = 560;

export function PrivateHomeScreen({
  chatClient,
  scope,
  companionName,
  companionAvatar,
  companions = [],
  onSelectCompanion,
  onOpenProfile,
  onOpenChat,
  isActive,
  inHomeStack,
  onOpenDiary,
  onOpenAlbum,
  onOpenLife,
  moodEnabled = false,
  onHomeChange,
  onHomeWeek,
  onOpenImportantDays,
}: {
  chatClient?: ChatClient;
  scope?: HomeScope;
  companionName: string;
  companionAvatar?: string | null;
  companions?: OwnerCompanionSummary[];
  onSelectCompanion?: (companionId: string) => void;
  onOpenProfile?: () => void;
  onOpenChat?: () => void;
  isActive: boolean;
  inHomeStack: boolean;
  onOpenDiary?: () => void;
  onOpenAlbum?: () => void;
  onOpenLife?: () => void;
  moodEnabled?: boolean;
  onHomeChange?: (item: HomeChange) => void;
  onHomeWeek?: (week: HomeWeek) => void;
  onOpenImportantDays?: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [externalAction, setExternalAction] = useState<{ key: number; action: CompanionAction } | null>(null);
  const [companionSpeech, setCompanionSpeech] = useState<string | null>(null);
  const speechTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (speechTimer.current) clearTimeout(speechTimer.current); }, []);
  const submitAction = useHomeAction(chatClient, scope?.companionId, isActive, {
    onCompanionAction: action => setExternalAction(prev => ({ key: (prev?.key ?? 0) + 1, action })),
    onCompanionSpeech: body => {
      setCompanionSpeech(body);
      if (speechTimer.current) clearTimeout(speechTimer.current);
      speechTimer.current = setTimeout(() => setCompanionSpeech(null), 4500);
    },
  });
  const pendingCapture = useRef(false);
  const [capturing, setCapturing] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [mood, setMood] = useState<CompanionMood | null>(null);
  const [recapVisible, setRecapVisible] = useState(false);
  const viewport = useRef({ offset: 0, height: 0 });
  const recap = useRef({ y: 0, height: 0 });
  const foreground = useAppIsActive();
  const companionId = scope?.companionId;

  function updateRecapVisibility() {
    setRecapVisible(recapIsVisible(recap.current.y, recap.current.height, viewport.current.offset,
      Math.max(0, viewport.current.height - CHROME.scrollBottomClearance)));
  }

  useEffect(() => {
    setMood(null);
    if (!moodEnabled || !isActive || !foreground || !companionId || !chatClient?.companionMood) return;
    let current = true;
    void chatClient.companionMood(companionId).then(result => {
      if (current) setMood(result.mood);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [chatClient, companionId, foreground, isActive, moodEnabled]);

  const [roomAttempt, setRoomAttempt] = useState(0);

  async function capture(scene: ComponentRef<typeof View>) {
    if (!scope || !isActive || pendingCapture.current) return;
    pendingCapture.current = true;
    setCapturing(true);
    setNotice("");
    try {
      await saveRoomCapture(scene, uri => addAlbumPhoto(scope, "room_snapshot", uri, "png"));
      setNotice("已存入相册。");
    } catch {
      setNotice("这张照片没保存成功，请再拍一次。");
    } finally {
      pendingCapture.current = false;
      setCapturing(false);
    }
  }

  const canSwitch = companions.length > 1 && Boolean(onSelectCompanion);
  function recordTile(label: string, image: typeof DIARY_SLOT_IMAGE | undefined,
    onPress?: () => void, disabled = false, accessibilityLabel = label) {
    const unavailable = disabled || !onPress;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} disabled={unavailable}
        onPress={onPress} style={({ pressed }) => [styles.card, (pressed || unavailable) && styles.pressed]}>
        <View style={styles.iconWell}>
          {image ? <Image source={image} style={styles.icon} resizeMode="contain" />
            : <Ionicons name="calendar-outline" size={19} color={ui.accentInk} />}
        </View>
        <Text style={styles.label}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
      onLayout={event => { viewport.current.height = event.nativeEvent.layout.height; updateRecapVisibility(); }}
      onScroll={event => { viewport.current.offset = event.nativeEvent.contentOffset.y; updateRecapVisibility(); }}
      scrollEventThrottle={32}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>小家</Text>
        {(onOpenProfile || canSwitch) && <View style={styles.switchRow}>
          {onOpenProfile && (
            <Pressable accessibilityRole="button" accessibilityLabel={`打开 ${companionName} 的主页`}
              onPress={onOpenProfile} style={({ pressed }) => [styles.switchPill, pressed && { opacity: 0.8 }]}>
              <LiquidGlassSurface glass style={StyleSheet.absoluteFill} />
              <PixelAvatar name={companionName} role="companion" uri={companionAvatar} size={24} />
              <Text style={styles.switchText} numberOfLines={1}>{companionName}</Text>
            </Pressable>
          )}
          {canSwitch && (
            <Pressable accessibilityRole="button" accessibilityLabel="切换小家家机"
              onPress={() => setSwitcherOpen(true)} style={styles.switchButton}>
              <Ionicons name="chevron-down" size={16} color={ui.accentInk} />
            </Pressable>
          )}
        </View>}
      </View>

      <PearlInteractiveRoom
        key={roomAttempt}
        companionName={companionName}
        isActive={isActive}
        externalAction={externalAction}
        companionSpeech={companionSpeech}
        onOpenDiary={onOpenDiary}
        onOpenChat={onOpenChat}
        onAction={submitAction}
        onCapture={scope ? scene => void capture(scene) : undefined}
        capturing={capturing}
        onRetryLoad={() => setRoomAttempt(attempt => attempt + 1)}
      />
      {moodEnabled && mood && <Text style={styles.notice} accessibilityLabel={`家机心情：${mood.mood}`}>
        {mood.strength === 1 ? "有点" : mood.strength === 3 ? "很" : ""}{mood.mood}
      </Text>}
      {companionId && chatClient && onHomeChange && onHomeWeek &&
        <HomeRecap client={chatClient} id={companionId} active={isActive && !switcherOpen} inHomeStack={inHomeStack} visible={recapVisible}
          onLayout={event => { recap.current = event.nativeEvent.layout; updateRecapVisibility(); }}
          onChange={onHomeChange} onWeek={onHomeWeek} />}
      {notice !== "" && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
      {scope && (
        <View style={styles.records}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>共同生活</Text>
          <View style={styles.cards}>
            {recordTile("日记", DIARY_SLOT_IMAGE, onOpenDiary)}
            {recordTile("相册", ALBUM_SLOT_IMAGE, onOpenAlbum, capturing)}
            {onOpenImportantDays ? recordTile("纪念日", undefined, onOpenImportantDays) : (
              <AnniversaryPill scope={scope} client={chatClient} active={isActive}
                renderTrigger={({ onPress, disabled, accessibilityLabel }) =>
                  recordTile("纪念日", undefined, onPress, disabled, accessibilityLabel)} />
            )}
          </View>
          {onOpenLife && (
            <Pressable accessibilityRole="button" onPress={onOpenLife}
              style={({ pressed }) => [styles.lifeCard, pressed && styles.pressed]}>
              <Ionicons name="time-outline" size={19} color={ui.accentInk} />
              <Text style={styles.lifeLabel}>生活记录</Text>
              <Ionicons name="chevron-forward" size={15} color={ui.muted} />
            </Pressable>
          )}
        </View>
      )}

      <BottomSheet visible={isActive && switcherOpen} title="选择小家家机" onClose={() => setSwitcherOpen(false)}>
        <View style={styles.sheetList}>
          {companions.map(item => {
            const active = item.companionId === scope?.companionId;
            return (
              <Pressable
                key={item.companionId}
                accessibilityRole="button"
                accessibilityLabel={item.displayName}
                aria-pressed={active}
                onPress={() => {
                  onSelectCompanion?.(item.companionId);
                  setSwitcherOpen(false);
                }}
                style={[styles.sheetItem, active && styles.sheetItemActive]}
              >
                <PixelAvatar name={item.displayName} role="companion" uri={item.avatar} size={34} />
                <Text style={[styles.sheetName, active && styles.sheetNameActive]}>{item.displayName}</Text>
                {active && <Ionicons name="checkmark-circle" size={20} color={ui.accent} />}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>
    </ScrollView>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  scroll: { flex: 1 },
  content: { width: "100%", maxWidth: HOME_MAX_WIDTH, alignSelf: "center", paddingHorizontal: CHROME.screenInset,
    paddingTop: 8, paddingBottom: CHROME.scrollBottomClearance + 20, gap: 12 },
  heading: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 },
  title: { color: ui.ink, fontSize: 30, fontWeight: "700", letterSpacing: -0.7 },
  switchRow: { minWidth: 0, maxWidth: "100%", flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  switchPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    flexShrink: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  switchText: { flexShrink: 1, fontSize: 13, fontWeight: "600", color: ui.ink },
  switchButton: { width: 44, height: 44, borderRadius: RADIUS.pill, backgroundColor: ui.accentWash,
    alignItems: "center", justifyContent: "center" },
  records: { gap: SPACING.concentricPadding },
  sectionTitle: { color: ui.ink, fontSize: 16, fontWeight: "700" },
  cards: { flexDirection: "row", gap: SPACING.concentricPadding },
  card: {
    flex: 1, minWidth: 0, minHeight: 70, padding: SPACING.concentricPadding, borderRadius: RADIUS.cardOuter,
    ...SOFT_SURFACE_SHADOW, shadowColor: ui.shadow,
    backgroundColor: ui.white, alignItems: "center", justifyContent: "center", gap: 4,
  },
  lifeCard: {
    flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding,
    minHeight: 48, paddingHorizontal: CHROME.screenInset, borderRadius: RADIUS.cardInner, backgroundColor: ui.white,
  },
  lifeLabel: { flex: 1, fontSize: 13, fontWeight: "600", color: ui.ink },
  iconWell: { width: 30, height: 30, borderRadius: RADIUS.pill, backgroundColor: ui.accentWash,
    alignItems: "center", justifyContent: "center" },
  icon: { width: 22, height: 22 },
  label: { fontSize: 13, fontWeight: "600", color: ui.ink, textAlign: "center" },
  pressed: { opacity: 0.72 },
  notice: { textAlign: "center", color: ui.muted, fontSize: 13 },
  sheetList: { gap: 8 },
  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 16,
    backgroundColor: ui.background[0],
  },
  sheetItemActive: {
    backgroundColor: ui.accentWash,
    borderWidth: 1,
    borderColor: ui.accent,
  },
  sheetName: { flex: 1, fontSize: 15, fontWeight: "600", color: ui.ink },
  sheetNameActive: { color: ui.accentInk },
});
