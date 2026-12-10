import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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
import { PearlInteractiveRoom, type RoomBookFrame } from "../components/PearlInteractiveRoom";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { companionModeLabel, type CompanionModes } from "../onboarding/companion-setup";
import type { OwnerCompanionSummary } from "../contracts";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { HomeRecordIcon, type HomeRecordKind } from "./HomeRecordIcon";
import { RoomDiaryTransition } from "./RoomDiaryTransition";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { AnniversaryPill } from "./AnniversaryPill";
import type { HomeScope } from "./keys";

const HOME_MAX_WIDTH = 560;

export function HomeCompanionControl({ name, avatar, onProfile, onSwitch }: {
  name: string;
  avatar?: string | null;
  onProfile: () => void;
  onSwitch?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();

  return <View style={styles.switchRow}>
    <LiquidGlassSurface glass style={StyleSheet.absoluteFill} />
    <PressableScale accessibilityRole="button" accessibilityLabel={`打开 ${name} 的主页`}
      onPress={onProfile} haptic="selection" style={styles.switchProfile} contentStyle={styles.switchPill}>
      <StableAvatar entityId={name} name={name} role="companion" uri={avatar} size={24} />
      <Text style={styles.switchText} numberOfLines={1}>{name}</Text>
    </PressableScale>
    {onSwitch && <PressableScale accessibilityRole="button" accessibilityLabel="切换小家家机"
      onPress={onSwitch} haptic="selection" style={styles.switchButton}>
      <Ionicons name="chevron-down" size={16} color={ui.secondaryIcon} />
    </PressableScale>}
  </View>;
}

function HomeRecordTile({ kind, label, onPress, disabled, accessibilityLabel = label, reducedMotion }: {
  kind: HomeRecordKind;
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  reducedMotion: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const motion = useRef(new Animated.Value(0)).current;
  const unavailable = disabled || !onPress;

  function lift(target: number) {
    motion.stopAnimation();
    if (reducedMotion) motion.setValue(0);
    else animateWithMotion(motion, target, "gentle", false).start();
  }

  useEffect(() => () => motion.stopAnimation(), [motion]);

  return (
    <PressableScale variant="card" haptic="selection" accessibilityRole="button"
      accessibilityLabel={accessibilityLabel} disabled={unavailable}
      onPressIn={() => lift(1)} onPressOut={() => lift(0)} onPress={onPress}
      style={[styles.card, unavailable && styles.pressed]} contentStyle={styles.cardContent}>
      <HomeRecordIcon kind={kind} motion={motion} />
      <Text style={styles.label}>{label}</Text>
    </PressableScale>
  );
}

export function PrivateHomeScreen({
  chatClient,
  scope,
  companionName,
  companions = [],
  onSelectCompanion,
  switcherOpen,
  companionModes,
  onCloseSwitcher,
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
  companions?: OwnerCompanionSummary[];
  onSelectCompanion?: (companionId: string) => void;
  switcherOpen: boolean;
  companionModes: CompanionModes;
  onCloseSwitcher: () => void;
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

  const reducedMotion = useReducedMotion();
  const screenRef = useRef<ComponentRef<typeof View> | null>(null);
  const [diaryFrame, setDiaryFrame] = useState<RoomBookFrame>();
  const liftingDiary = useRef(false);
  const resetFallbackRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const roomActive = useRef(isActive);
  roomActive.current = isActive;

  function stopDiaryLift() {
    if (resetFallbackRef.current) {
      clearTimeout(resetFallbackRef.current);
      resetFallbackRef.current = undefined;
    }
    liftingDiary.current = false;
    setDiaryFrame(undefined);
  }

  useEffect(() => {
    if (isActive && !switcherOpen) return;
    stopDiaryLift();
  }, [isActive, switcherOpen]);

  useEffect(() => () => {
    if (resetFallbackRef.current) clearTimeout(resetFallbackRef.current);
  }, []);

  return (
    <View ref={screenRef} collapsable={false} style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
        onLayout={event => { viewport.current.height = event.nativeEvent.layout.height; updateRecapVisibility(); }}
        onScroll={event => { viewport.current.offset = event.nativeEvent.contentOffset.y; updateRecapVisibility(); }}
        scrollEventThrottle={32}>
        <Text accessibilityRole="header" style={styles.title}>小家</Text>

        <PearlInteractiveRoom
          key={roomAttempt}
          companionName={companionName}
          isActive={isActive}
          externalAction={externalAction}
          companionSpeech={companionSpeech}
          diaryLifted={!!diaryFrame}
          onOpenDiary={onOpenDiary ? frame => {
            if (!roomActive.current || liftingDiary.current || frame.width <= 0 || frame.height <= 0) return;
            liftingDiary.current = true;
            hapticImpactLight();
            const commit = (ox: number, oy: number) => {
              if (!roomActive.current || !liftingDiary.current) return;
              setDiaryFrame({
                ...frame,
                x: frame.x - (Number.isFinite(ox) ? ox : 0),
                y: frame.y - (Number.isFinite(oy) ? oy : 0),
              });
            };
            if (screenRef.current?.measureInWindow) {
              screenRef.current.measureInWindow((ox, oy) => commit(ox, oy));
            } else {
              commit(0, 0);
            }
          } : undefined}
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
            <HomeRecordTile kind="diary" label="日记" onPress={onOpenDiary} reducedMotion={reducedMotion} />
            <HomeRecordTile kind="album" label="相册" onPress={onOpenAlbum} disabled={capturing} reducedMotion={reducedMotion} />
            {onOpenImportantDays ? <HomeRecordTile kind="anniversary" label="纪念日" onPress={onOpenImportantDays} reducedMotion={reducedMotion} /> : (
              <AnniversaryPill scope={scope} client={chatClient} active={isActive}
                renderTrigger={({ onPress, disabled, accessibilityLabel }) =>
                  <HomeRecordTile kind="anniversary" label="纪念日" onPress={onPress} disabled={disabled}
                    accessibilityLabel={accessibilityLabel} reducedMotion={reducedMotion} />} />
            )}
          </View>
          {onOpenLife && (
            <PressableScale variant="card" haptic="selection" accessibilityRole="button" onPress={onOpenLife}
              contentStyle={styles.lifeContent}>
              <Ionicons name="time-outline" size={19} color={ui.accentInk} />
              <Text style={styles.lifeLabel}>生活记录</Text>
              <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
            </PressableScale>
          )}
        </View>
      )}

      <BottomSheet visible={isActive && switcherOpen} title="选择小家家机" onClose={onCloseSwitcher}>
        <View style={styles.sheetList}>
          {companions.map(item => {
            const active = item.companionId === scope?.companionId;
            return (
              <Pressable
                key={item.companionId}
                accessibilityRole="button"
                accessibilityLabel={`${item.displayName}，${companionModeLabel(companionModes[item.companionId])}`}
                aria-pressed={active}
                onPress={() => {
                  onSelectCompanion?.(item.companionId);
                  onCloseSwitcher();
                }}
                style={[styles.sheetItem, active && styles.sheetItemActive]}
              >
                <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={34} />
                <View style={styles.sheetIdentity}>
                  <Text style={[styles.sheetName, active && styles.sheetNameActive]}>{item.displayName}</Text>
                  <Text style={styles.sheetMode}>{companionModeLabel(companionModes[item.companionId])}</Text>
                </View>
                {active && <Ionicons name="checkmark-circle" size={20} color={ui.accent} />}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>
      </ScrollView>
      {diaryFrame && isActive && !switcherOpen && <RoomDiaryTransition
        frame={diaryFrame} reducedMotion={reducedMotion}
        onCancel={stopDiaryLift} onFinish={() => {
          if (!roomActive.current || !liftingDiary.current) return;
          onOpenDiary?.();
          if (resetFallbackRef.current) clearTimeout(resetFallbackRef.current);
          resetFallbackRef.current = setTimeout(stopDiaryLift, 450);
        }} />}
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  root: { flex: 1, position: "relative" },
  scroll: { flex: 1 },
  content: { width: "100%", maxWidth: HOME_MAX_WIDTH, alignSelf: "center", paddingHorizontal: CHROME.screenInset,
    paddingTop: 8, paddingBottom: CHROME.scrollBottomClearance + 20, gap: 12 },
  title: { color: ui.ink, fontSize: 30, fontWeight: "700", letterSpacing: -0.7 },
  switchRow: { minWidth: 0, flexShrink: 1, flexDirection: "row", alignItems: "center", borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  switchProfile: { minWidth: 0, flexShrink: 1, borderRadius: RADIUS.chip, backgroundColor: "transparent" },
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
  switchButton: { width: 44, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  records: { gap: SPACING.concentricPadding },
  sectionTitle: { color: ui.ink, fontSize: 16, fontWeight: "700" },
  cards: { flexDirection: "row", gap: SPACING.concentricPadding },
  card: { flex: 1, minWidth: 0, borderRadius: RADIUS.cardOuter, overflow: "hidden", backgroundColor: "transparent" },
  cardContent: {
    minHeight: 70, padding: SPACING.concentricPadding, borderRadius: RADIUS.cardOuter,
    ...SOFT_SURFACE_SHADOW, shadowColor: ui.shadow, backgroundColor: ui.white,
    alignItems: "center", justifyContent: "center", gap: SPACING.concentricPadding,
    overflow: "hidden",
  },
  lifeContent: {
    minHeight: 48, paddingHorizontal: CHROME.screenInset, borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.white, flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding,
    overflow: "hidden",
  },
  lifeLabel: { flex: 1, fontSize: 13, fontWeight: "600", color: ui.ink },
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
  sheetIdentity: { flex: 1 },
  sheetMode: { color: ui.muted, fontSize: 12 },
  sheetName: { fontSize: 15, fontWeight: "600", color: ui.ink },
  sheetNameActive: { color: ui.accentInk },
});
