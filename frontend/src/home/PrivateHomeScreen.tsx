import { homeChangeLabel, relationshipChanges, withoutReadDiary } from "./recap";
import { diaryMarks } from "../diary/diary-read";
import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Animated, BackHandler, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { TopGlassToast } from "../components/TopGlassToast";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionMood, HomeChange, HomeChanges } from "../../../contracts/chat";
import { HomeRecap } from "./HomeRecap";
import { HomeRecordCards } from "./HomeRecordCards";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { useAppIsActive } from "../state/useAppIsActive";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { useRoomPhoto } from "./useRoomPhoto";
import type { HomeAppearance } from "./useHomeAppearance";
import { previewRoomArtwork, type RoomAppearanceDraft } from "./roomAppearanceDraft";
import { pickRoomArtwork } from "./roomArtworkInput";
import { RoomLocalPngError, type RoomArtworkDraft } from "./roomLocalArtwork";
import { MAX_SLOT_SKIN_BYTES, roomSlotTemplate, type RoomManifestSlot } from "./roomManifest";
import { RoomEditorDrawer } from "./RoomEditorDrawer";
import { editorTabForRoomSlot, type HomeEditorTab, type WallArtSide } from "./roomEditor";
import { ORIGINAL_DECOR, sameDecor, type RoomDecor, type RoomLayout } from "./roomLayout";
import { ImmersiveChatOverlay } from "./ImmersiveChatOverlay";
import { formatRoomSpeechBubble } from "./immersiveChat";
import { DewdropLoader } from "../components/DewdropLoader";
import { CommunityButton } from "../community/components";
import { useHomeAction } from "../chat/useHomeAction";
import type { ChatClient } from "../chat/client";
import { BottomSheet } from "../components/BottomSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PearlInteractiveRoom, type RoomBookFrame } from "../components/PearlInteractiveRoom";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { formatCompactSourceTag, resolveCompanionProvenance, type CompanionProvenanceMap } from "../onboarding/companion-provenance";
import { companionModeLabel, type CompanionModes } from "../onboarding/companion-setup";
import type { OwnerCompanionSummary } from "../contracts";
import { useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { RoomDiaryTransition } from "./RoomDiaryTransition";
import { useWebHeight } from "../state/web-frame";
import { CHROME, RADIUS, SPACING, WEB_HOME } from "../theme/layoutTokens";
import type { HomeScope } from "./keys";

const HOME_MAX_WIDTH = 560;
/** The room is as wide as the page and a quarter higher than wide: a narrower page in a low window makes room for what is under it. */
const homeWidthIn = (height: number) => 2 * SPACING.concentricPadding + Math.max(WEB_HOME.minRoom,
  Math.min(WEB_HOME.nameRoom, (height - WEB_HOME.aroundRoomAndChat) * .8), (height - WEB_HOME.aroundRoom) * .8);

export function PrivateHomeScreen({
  chatClient,
  scope,
  companionName,
  onSwitch, onIdentity, onProfile, onNightChange, chromeOpacity,
  companions = [],
  onSelectCompanion,
  switcherOpen,
  companionModes,
  provenances,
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
  appearance,
  pendingAppearance,
  onAppearancePreviewOpened,
  focused = false,
  immersiveInsets,
  onFocusRoom,
  onExitRoomFocus,
  onEditingChange,
  onOpenPlaza,
}: {
  chatClient?: ChatClient;
  scope?: HomeScope;
  companionName: string;
  onSwitch: () => void;
  onIdentity: () => void;
  onProfile?: () => void;
  onNightChange: (night: boolean) => void;
  chromeOpacity: Animated.Value;
  companions?: OwnerCompanionSummary[];
  onSelectCompanion?: (companionId: string) => void;
  switcherOpen: boolean;
  companionModes: CompanionModes;
  provenances?: CompanionProvenanceMap;
  onCloseSwitcher: () => void;
  onOpenChat?: () => void;
  isActive: boolean;
  inHomeStack: boolean;
  onOpenDiary?: () => void;
  onOpenAlbum?: () => void;
  onOpenLife?: () => void;
  moodEnabled?: boolean;
  onHomeChange?: (item: HomeChange) => void;
  onHomeWeek?: () => void;
  onOpenImportantDays?: () => void;
  appearance: HomeAppearance;
  pendingAppearance?: RoomAppearanceDraft;
  onAppearancePreviewOpened?: () => void;
  focused?: boolean;
  immersiveInsets?: { top: number; bottom: number };
  onFocusRoom?: () => void;
  onExitRoomFocus?: () => void;
  onEditingChange?: (editing: boolean) => void;
  onOpenPlaza?: () => void;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const capsuleRim = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)";
  const [externalAction, setExternalAction] = useState<{ key: number; action: CompanionAction } | null>(null);
  const [companionSpeech, setCompanionSpeech] = useState<string | null>(null);
  const [homeRevision, setHomeRevision] = useState(0);
  const submitAction = useHomeAction(chatClient, scope?.companionId, isActive, {
    onCompanionAction: action => setExternalAction(prev => ({ key: (prev?.key ?? 0) + 1, action })),
    onCompanionSpeech: setCompanionSpeech,
    onReplyComplete: () => setHomeRevision(value => value + 1),
    onActionFailed: () => roomPhoto.setNotice("刚才的互动没送到，稍后再试。"),
  });
  const [mood, setMood] = useState<CompanionMood | null>(null);
  const foreground = useAppIsActive();
  const roomPhoto = useRoomPhoto(scope, isActive && foreground && !switcherOpen);
  const homeScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const webHeight = useWebHeight();
  const [immersiveHudVisible, setImmersiveHudVisible] = useState(false);
  const [immersiveChatOpen, setImmersiveChatOpen] = useState(false);
  const [captureTrigger, setCaptureTrigger] = useState(0);
  const [nightTrigger, setNightTrigger] = useState(0);
  const [interactTrigger, setInteractTrigger] = useState(0);
  useEffect(() => {
    if (focused) homeScroll.current?.scrollTo({ y: 0, animated: false });
    else {
      setImmersiveHudVisible(false);
      setImmersiveChatOpen(false);
    }
  }, [focused]);
  const { layout: roomLayout, artwork: localArtwork } = appearance;
  const [layoutMode, setLayoutMode] = useState<"closed" | "editor">("closed");
  const editingRoom = layoutMode === "editor" && !!scope && isActive && !switcherOpen && !focused;
  const layoutOpen = editingRoom;
  const [editorTab, setEditorTab] = useState<HomeEditorTab>("looks");
  const [editorArtSide, setEditorArtSide] = useState<WallArtSide>("left");
  const [draftDecor, setDraftDecor] = useState<RoomDecor>(ORIGINAL_DECOR);
  const [draftArtwork, setDraftArtwork] = useState<RoomArtworkDraft>({});
  const [holdingCompare, setHoldingCompare] = useState(false);
  const [compareTip, setCompareTip] = useState(false);
  const compareHoldTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const compareTipTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savingEditor, setSavingEditor] = useState(false);
  const [editorNotice, setEditorNotice] = useState("");
  const [pickingArtwork, setPickingArtwork] = useState(false);
  const [importSlot, setImportSlot] = useState<RoomManifestSlot>();
  const [importError, setImportError] = useState("");
  const importTemplate = importSlot ? roomSlotTemplate(importSlot) : undefined;
  const activePicker = useRef<object | undefined>(undefined);
  useEffect(() => {
    if (!editingRoom) {
      setPickingArtwork(false);
      setImportSlot(undefined);
    }
    return () => { activePicker.current = undefined; };
  }, [editingRoom]);

  useEffect(() => {
    onEditingChange?.(editingRoom);
    return () => onEditingChange?.(false);
  }, [editingRoom, onEditingChange]);

  const enterInlineEditor = (draft?: RoomAppearanceDraft) => {
    const base = roomLayout.value?.applied ?? ORIGINAL_DECOR;
    setDraftDecor(draft?.decor ?? base);
    setDraftArtwork(draft?.artwork ?? {});
    setEditorTab("looks");
    setHoldingCompare(false);
    setConfirmDiscard(false);
    setEditorNotice("");
    setLayoutMode("editor");
  };

  useEffect(() => {
    if (!isActive || switcherOpen || focused) {
      setLayoutMode("closed");
    }
  }, [focused, isActive, switcherOpen]);
  useEffect(() => {
    if (!pendingAppearance || !isActive || switcherOpen || focused || roomLayout.loading) return;
    enterInlineEditor(pendingAppearance);
    onAppearancePreviewOpened?.();
  }, [focused, pendingAppearance, isActive, switcherOpen, roomLayout.loading, onAppearancePreviewOpened]);

  const hasUnsavedEditorChanges = useMemo(() => {
    if (!editingRoom || !roomLayout.value) return false;
    const decorChanged = !sameDecor(draftDecor, roomLayout.value.applied);
    const winChanged = draftArtwork.slot_window !== undefined
      && (draftArtwork.slot_window ?? undefined) !== localArtwork.installedUris?.slot_window;
    const rugChanged = draftArtwork.slot_rug !== undefined
      && (draftArtwork.slot_rug ?? undefined) !== localArtwork.installedUris?.slot_rug;
    return decorChanged || winChanged || rugChanged;
  }, [draftArtwork.slot_rug, draftArtwork.slot_window, draftDecor, editingRoom, localArtwork.installedUris?.slot_rug, localArtwork.installedUris?.slot_window, roomLayout.value]);

  useEffect(() => {
    // On an iPhone Back is a drag from the left edge, and here that drags the furniture.
    if (!editingRoom || Platform.OS === "ios") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (savingEditor || pickingArtwork || roomLayout.saving) return true;
      if (hasUnsavedEditorChanges) setConfirmDiscard(true);
      else setLayoutMode("closed");
      return true;
    });
    return () => back.remove();
  }, [editingRoom, savingEditor, pickingArtwork, roomLayout.saving, hasUnsavedEditorChanges]);

  const resolvedEditingArtwork = useMemo(() => {
    const base = localArtwork.installedUris ?? {};
    if (!editingRoom || holdingCompare) return base;
    return previewRoomArtwork(base, draftArtwork);
  }, [draftArtwork, editingRoom, holdingCompare, localArtwork.installedUris]);

  async function importEditorArtwork(slot: RoomManifestSlot) {
    if (activePicker.current || pickingArtwork || savingEditor || roomLayout.saving || !editingRoom) return;
    const request = {};
    activePicker.current = request;
    setPickingArtwork(true);
    setEditorNotice("");
    setImportError("");
    try {
      const uri = await pickRoomArtwork(slot);
      if (!uri || activePicker.current !== request) return;
      setDraftArtwork(current => ({ ...current, [slot]: uri }));
      if (slot === "slot_rug") setDraftDecor(current => ({ ...current, rug: true }));
      setConfirmDiscard(false);
      setImportSlot(undefined);
    } catch (error) {
      if (activePicker.current === request) {
        setImportError(error instanceof RoomLocalPngError ? error.message : "无法读取这张图片，请重新导出后再试。");
      }
    } finally {
      if (activePicker.current === request) {
        activePicker.current = undefined;
        setPickingArtwork(false);
      }
    }
  }

  async function saveInlineEditor() {
    if (!roomLayout.value || savingEditor || pickingArtwork) return;
    setSavingEditor(true);
    setEditorNotice("");
    try {
      if (!await appearance.apply(draftDecor, draftArtwork)) {
        setEditorNotice("保存失败，原有布置仍保留。请重试。");
        return;
      }
      setLayoutMode("closed");
      setConfirmDiscard(false);
    } finally {
      setSavingEditor(false);
    }
  }
  const companionId = scope?.companionId;
  const ownerId = scope?.ownerId;
  const companion = companions.find(item => item.companionId === companionId);
  const [viewport, setViewport] = useState({ offset: 0, height: 0 });

  useEffect(() => {
    setMood(null);
    if (!moodEnabled || !isActive || !foreground || !companionId || !chatClient?.companionMood) return;
    let current = true;
    void chatClient.companionMood(companionId).then(result => {
      if (current) setMood(result.mood);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [chatClient, companionId, foreground, isActive, moodEnabled]);

  const [recap, setRecap] = useState<{ client: ChatClient; id: string; data: HomeChanges }>();
  const changes = recap && recap.client === chatClient && recap.id === companionId ? recap.data : undefined;
  useEffect(() => {
    if (!isActive || !foreground || !companionId || !chatClient?.homeChanges) {
      setRecap(undefined);
      return;
    }
    let current = true;
    void Promise.all([chatClient.homeChanges(companionId), ownerId ? diaryMarks({ ownerId, companionId }) : []]).then(([data, marks]) => {
      if (current) setRecap({ client: chatClient, id: companionId, data: withoutReadDiary(data, marks) });
    }).catch(() => { if (current) setRecap(undefined); });
    return () => { current = false; };
  }, [chatClient, companionId, foreground, isActive, homeRevision, ownerId]);
  const [recapId, setRecapId] = useState<string>();
  useEffect(() => {
    if (!isActive || switcherOpen || !foreground || recapId !== companionId) setRecapId(undefined);
  }, [isActive, switcherOpen, foreground, recapId, companionId]);
  const moodLabel = moodEnabled && mood
    ? (mood.strength === 1 ? "有点" : mood.strength === 3 ? "很" : "") + mood.mood : undefined;
  const updates = relationshipChanges(changes?.items ?? []);
  const actionable = updates.filter(item =>
    (item.kind !== "DIARY" || !!onOpenDiary) && (item.kind !== "MESSAGES" || !!onOpenChat)
  );
  const change = actionable[0];
  const weekly = !!(changes?.weeklyDue && chatClient?.homeWeek);
  const showSummary = weekly || actionable.length > 1;
  const showMood = !change && !weekly && !!moodLabel;
  const hasUpdates = showMood || !!(change && onHomeChange) || !!(showSummary && companionId && onHomeWeek && onHomeChange);

  const [roomAttempt, setRoomAttempt] = useState(0);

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
    if (compareHoldTimerRef.current) clearTimeout(compareHoldTimerRef.current);
    if (compareTipTimerRef.current) clearTimeout(compareTipTimerRef.current);
  }, []);

  return (
    <View ref={screenRef} collapsable={false} style={styles.root}>
      {focused ? (
        <View style={styles.root}>
          {roomLayout.loading ? <View style={styles.layoutLoading}>
            <DewdropLoader size="sm" accessibilityLabel="正在读取小家布置" />
          </View> : <PearlInteractiveRoom
            key={roomAttempt}
            onNightChange={onNightChange}
            companionName={companionName}
            isActive={isActive && (!layoutOpen || editingRoom)}
            immersive
            onImmersiveBackgroundTap={() => {
              if (immersiveChatOpen) setImmersiveChatOpen(false);
              else setImmersiveHudVisible(visible => !visible);
            }}
            captureTrigger={captureTrigger}
            nightTrigger={nightTrigger}
            interactTrigger={interactTrigger}
            artwork={resolvedEditingArtwork}
            decor={roomLayout.value?.applied}
            externalAction={externalAction}
            companionSpeech={roomPhoto.capturing || immersiveChatOpen ? null : formatRoomSpeechBubble(companionSpeech)}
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
            onCapture={scope ? (scene, immersiveCrop) => void roomPhoto.capture(scene, undefined, undefined, immersiveCrop) : undefined}
            capturing={roomPhoto.capturing}
            onRetryLoad={() => setRoomAttempt(attempt => attempt + 1)}
          />}
        </View>
      ) : (
      <ScrollView ref={homeScroll} scrollEnabled={!editingRoom || Platform.OS !== "android"} alwaysBounceVertical={!editingRoom}
        automaticallyAdjustKeyboardInsets={editingRoom} keyboardShouldPersistTaps="handled" style={styles.scroll}
        contentContainerStyle={[styles.content, webHeight !== undefined && { maxWidth: homeWidthIn(webHeight) }, editingRoom && styles.editingScrollContent]} showsVerticalScrollIndicator={false}>
        {editingRoom && (
          <View style={styles.editorHeader}>
            <CommunityButton label="取消" disabled={savingEditor || pickingArtwork || roomLayout.saving}
              onPress={() => {
                if (hasUnsavedEditorChanges) setConfirmDiscard(true);
                else setLayoutMode("closed");
              }} />
            <Text style={[styles.editorTitle, { color: ui.ink }]}>布置小家</Text>
            <CommunityButton label={savingEditor ? "保存中…" : "保存"} primary
              disabled={!hasUnsavedEditorChanges || savingEditor || pickingArtwork || roomLayout.saving || localArtwork.loading}
              onPress={() => void saveInlineEditor()} />
          </View>
        )}
        {editingRoom && !!editorNotice && <Text accessibilityRole="alert" style={{ color: ui.ink }}>{editorNotice}</Text>}
        {editingRoom && confirmDiscard && (
          <View style={[styles.discardBar, { backgroundColor: ui.readingSurface, borderColor: ui.line }]}>
            <Text style={{ color: ui.ink, fontSize: 13 }}>有未保存的改动，确定放弃吗？</Text>
            <View style={styles.discardActions}>
              <CommunityButton label="继续编辑" onPress={() => setConfirmDiscard(false)} />
              <CommunityButton label="放弃" onPress={() => { setConfirmDiscard(false); setLayoutMode("closed"); }} />
            </View>
          </View>
        )}
        {roomLayout.loading ? <View style={styles.layoutLoading}>
          <DewdropLoader size="sm" accessibilityLabel="正在读取小家布置" />
        </View> : <PearlInteractiveRoom
          key={roomAttempt}
          onNightChange={onNightChange}
          companionName={companionName}
          isActive={isActive && (!layoutOpen || editingRoom)}
          immersive={focused}
          editing={editingRoom}
          editingTab={editorTab}
          editingArtSide={editorArtSide}
          onSelectEditingSlot={slotId => {
            const mapped = editorTabForRoomSlot(slotId);
            if (!mapped) return;
            setEditorTab(mapped.tab);
            if (mapped.artSide) setEditorArtSide(mapped.artSide);
          }}
          overlayBottomRight={editingRoom ? (
            <View style={styles.compareWrap} pointerEvents="box-none">
              {compareTip && !holdingCompare && (
                <View style={[styles.compareTooltip, { backgroundColor: ui.readingSurface, borderColor: ui.line }]}>
                  <Text style={[styles.compareTipText, { color: ui.ink }]}>长按对比原样</Text>
                </View>
              )}
              <Pressable accessibilityRole="button" accessibilityLabel="长按对比原房间"
                onPressIn={() => {
                  if (compareHoldTimerRef.current) clearTimeout(compareHoldTimerRef.current);
                  compareHoldTimerRef.current = setTimeout(() => {
                    compareHoldTimerRef.current = undefined;
                    setCompareTip(false);
                    setHoldingCompare(true);
                  }, 180);
                }}
                onPressOut={() => {
                  if (compareHoldTimerRef.current) {
                    clearTimeout(compareHoldTimerRef.current);
                    compareHoldTimerRef.current = undefined;
                    setCompareTip(true);
                    if (compareTipTimerRef.current) clearTimeout(compareTipTimerRef.current);
                    compareTipTimerRef.current = setTimeout(() => setCompareTip(false), 1200);
                  }
                  setHoldingCompare(false);
                }}
                style={styles.compareIconBtn}>
                <LiquidGlassSurface glass borderRadius={18} style={StyleSheet.absoluteFill} />
                <Ionicons name="contrast-outline" size={18} color={holdingCompare ? ui.accent : ui.ink} />
              </Pressable>
            </View>
          ) : undefined}
          onImmersiveBackgroundTap={() => {
            if (immersiveChatOpen) setImmersiveChatOpen(false);
            else setImmersiveHudVisible(visible => !visible);
          }}
          captureTrigger={captureTrigger}
          nightTrigger={nightTrigger}
          interactTrigger={interactTrigger}
          artwork={resolvedEditingArtwork}
          decor={editingRoom ? (holdingCompare ? roomLayout.value?.applied : draftDecor) : roomLayout.value?.applied}
          externalAction={externalAction}
          companionSpeech={roomPhoto.capturing || immersiveChatOpen ? null : formatRoomSpeechBubble(companionSpeech)}
          diaryLifted={!!diaryFrame}
          topLeftAccessory={
            <PressableScale accessibilityRole="button" accessibilityLabel={companionName + "，切换家机"}
              variant="capsule" onPress={onSwitch}
              style={styles.switchProfile} contentStyle={styles.switchPill}>
              <LiquidGlassSurface glass borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
              <StableAvatar entityId={companionId ?? companionName} name={companionName}
                role="companion" uri={companion?.avatar} size={24} />
              <Text style={styles.switchText} numberOfLines={1}>{companionName}</Text>
              <Ionicons name="chevron-down" size={14} color={ui.secondaryIcon} />
            </PressableScale>
          }
          topRightAccessory={scope && !editingRoom ? (
            <>
              <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="布置小家"
                disabled={roomPhoto.capturing || roomPhoto.saving || !!roomPhoto.uri}
                onPress={() => enterInlineEditor()}
                style={styles.topIconWrap} contentStyle={styles.topIconWrap}>
                <LiquidGlassSurface glass>
                  <View style={styles.topIconInner}><Ionicons name="layers-outline" size={18} color={ui.ink} /></View>
                </LiquidGlassSurface>
              </PressableScale>
              {!!onFocusRoom && (
                <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="沉浸模式"
                  disabled={roomLayout.loading || roomPhoto.capturing || roomPhoto.saving || !!roomPhoto.uri}
                  onPress={onFocusRoom}
                  style={styles.topIconWrap} contentStyle={styles.topIconWrap}>
                  <LiquidGlassSurface glass>
                    <View style={styles.topIconInner}><Ionicons name="expand-outline" size={17} color={ui.ink} /></View>
                  </LiquidGlassSurface>
                </PressableScale>
              )}
            </>
          ) : undefined}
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
        onCapture={scope ? (scene, immersiveCrop) => void roomPhoto.capture(scene, undefined, undefined, immersiveCrop) : undefined}
        capturing={roomPhoto.capturing}
        onRetryLoad={() => setRoomAttempt(attempt => attempt + 1)}
      />}
        {scope && !focused && !editingRoom && <Animated.View style={{ opacity: chromeOpacity }}>
          <HomeRecordCards active={isActive && foreground} scope={scope} client={chatClient}
            capturing={roomPhoto.capturing || roomPhoto.saving} onDays={onOpenImportantDays} onDiary={onOpenDiary} onAlbum={onOpenAlbum} />
          {hasUpdates && <View style={styles.updates}>
          <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
          {showMood && <Text numberOfLines={1} style={styles.mood}>
            {companionName}的心情 · {moodLabel}
          </Text>}
          {change && onHomeChange && <PressableScale style={{ flex: 1 }} accessibilityRole="button" haptic="selection"
            onPress={() => {
              if (!showSummary && companionId && updates.length === 1) {
                void chatClient?.markHomeChangesSeen?.(companionId).catch(() => {});
              }
              onHomeChange(change);
            }} contentStyle={styles.change}>
            <Ionicons name={change.kind === "MESSAGES" ? "chatbubble-outline" : change.kind === "DIARY" ? "book-outline" : "heart-outline"}
              size={18} color={ui.accentInk} />
            <Text numberOfLines={2} style={styles.updateLabel}>{homeChangeLabel(change, companionName)}</Text>
            {!showSummary && <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />}
          </PressableScale>}
          {showSummary && companionId && onHomeWeek && onHomeChange && <PressableScale
            haptic="selection" accessibilityRole="button" onPress={() => setRecapId(companionId)}
            contentStyle={styles.change}>
            <Text style={{ color: ui.accentInk }}>{change ? "查看近况" : "上周小结"}</Text>
            <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
          </PressableScale>}
          </View>}
        </Animated.View>}
        {editingRoom && roomLayout.value && (
          <View style={styles.drawerWrap}>
            <RoomEditorDrawer
              tab={editorTab}
              onSelectTab={setEditorTab}
              artSide={editorArtSide}
              onSelectArtSide={setEditorArtSide}
              layout={roomLayout.value}
              draftDecor={draftDecor}
              draftArtwork={draftArtwork}
              installedUris={localArtwork.installedUris ?? {}}
              savedTrialUris={localArtwork.uris}
              onImportArtwork={localArtwork.supported ? slot => {
                setImportError("");
                setImportSlot(slot);
              } : undefined}
              importing={pickingArtwork}
              saving={roomLayout.saving || savingEditor || localArtwork.loading || pickingArtwork}
              onChangeDraft={(decor, artwork) => {
                if (savingEditor || pickingArtwork || roomLayout.saving) return;
                setDraftDecor(decor);
                setDraftArtwork(artwork);
                setConfirmDiscard(false);
              }}
              onSaveLookList={async (next: RoomLayout, _msg: string) => roomLayout.save(next)}
              onOpenPlaza={onOpenPlaza ? () => { setLayoutMode("closed"); onOpenPlaza(); } : undefined}
              bottomInset={immersiveInsets?.bottom ?? 0}
            />
          </View>
        )}
      </ScrollView>
      )}
      <TopGlassToast icon={roomPhoto.capturing ? "camera-outline" : roomPhoto.notice === "已存入相册。" ? "checkmark-circle-outline" : "alert-circle-outline"}
        message={roomPhoto.uri ? undefined : roomPhoto.capturing ? "正在取景…" : (roomPhoto.notice || undefined)} onHide={() => roomPhoto.setNotice("")} />
      {focused && !roomPhoto.capturing && !roomPhoto.saving && !roomPhoto.uri && !diaryFrame && <>
        <View style={[styles.immersiveExitWrap, { top: (immersiveInsets?.top ?? 12) + 8 }]} pointerEvents="box-none">
          <PressableScale accessibilityRole="button" accessibilityLabel="退出沉浸模式" variant="capsule"
            onPress={() => onExitRoomFocus?.()} style={styles.immersivePillOuter} contentStyle={styles.immersiveExitPill}>
            <LiquidGlassSurface glass borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-back" size={16} color={ui.ink} />
            <Text style={styles.immersiveHudText}>退出</Text>
          </PressableScale>
        </View>
        {/* In a browser the room never hears a single tap (its gesture waits for a pinch to end), so there the bar always stands. */}
        {(immersiveHudVisible || Platform.OS === "web") && !immersiveChatOpen && (
          <View style={[styles.immersiveBarWrap, { bottom: (immersiveInsets?.bottom ?? 12) + 14 }]} pointerEvents="box-none">
            <LiquidGlassSurface glass borderRadius={RADIUS.chip} style={styles.immersiveBarGlass}>
              <View style={styles.immersiveBarRow}>
                {scope && <PressableScale accessibilityRole="button" accessibilityLabel="拍一张小家照片"
                  onPress={() => setCaptureTrigger(value => value + 1)} contentStyle={styles.immersiveBarItem}>
                  <Ionicons name="camera-outline" size={17} color={ui.ink} />
                  <Text style={styles.immersiveHudText}>拍照</Text>
                </PressableScale>}
                <PressableScale accessibilityRole="button" accessibilityLabel="切换昼夜光线"
                  onPress={() => setNightTrigger(value => value + 1)} contentStyle={styles.immersiveBarItem}>
                  <Ionicons name="contrast-outline" size={17} color={ui.ink} />
                  <Text style={styles.immersiveHudText}>昼夜</Text>
                </PressableScale>
                <PressableScale accessibilityRole="button" accessibilityLabel="互动"
                  onPress={() => setInteractTrigger(value => value + 1)} contentStyle={styles.immersiveBarItem}>
                  <Ionicons name="heart-outline" size={17} color={ui.ink} />
                  <Text style={styles.immersiveHudText}>互动</Text>
                </PressableScale>
                {onOpenChat && <PressableScale accessibilityRole="button" accessibilityLabel="聊天"
                  onPress={() => {
                    if (chatClient && companionId) setImmersiveChatOpen(true);
                    else onOpenChat();
                  }} contentStyle={styles.immersiveBarItem}>
                  <Ionicons name="chatbubble-outline" size={17} color={ui.ink} />
                  <Text style={styles.immersiveHudText}>聊天</Text>
                </PressableScale>}
              </View>
            </LiquidGlassSurface>
          </View>
        )}
        <ImmersiveChatOverlay
          visible={immersiveChatOpen && !!chatClient && !!companionId}
          chatClient={chatClient}
          companionId={companionId}
          companionName={companionName}
          bottomInset={immersiveInsets?.bottom ?? 0}
          onClose={() => setImmersiveChatOpen(false)}
          onOpenFullChat={onOpenChat ? () => {
            setImmersiveChatOpen(false);
            onExitRoomFocus?.();
            onOpenChat();
          } : undefined}
        />
      </>}
      {editingRoom && importSlot && importTemplate && (
        <BottomSheet settled visible title={importSlot === "slot_window" ? "本机试放窗景" : "本机试放地毯"}
          onClose={() => { if (!pickingArtwork) setImportSlot(undefined); }}>
          <View style={{ gap: SPACING.gridGap }}>
            <Text style={{ color: ui.ink, fontWeight: "600" }}>
              {importTemplate.width} × {importTemplate.height} 像素 · 透明 PNG
            </Text>
            <Text style={{ color: ui.ink }}>
              使用静态 8 位 RGBA 图片，文件不超过 {MAX_SLOT_SKIN_BYTES / 1024 ** 2} MiB。按槽位模板制作并保留透明区域。
            </Text>
            <Text style={{ color: ui.ink }}>选图后回小家试放，点「保存」才会装配到当前家机。素材仅保存在本机。</Text>
            {!!importError && <Text accessibilityRole="alert" style={{ color: ui.ink }}>{importError}</Text>}
            <CommunityButton label={pickingArtwork ? "正在检查图片…" : "选择 PNG 并试放"} primary
              disabled={pickingArtwork} onPress={() => void importEditorArtwork(importSlot)} />
          </View>
        </BottomSheet>
      )}
      <BottomSheet settled visible={!!roomPhoto.uri && foreground && isActive && !switcherOpen}
        title={focused ? "沉浸取景预览" : "照片预览"} onClose={roomPhoto.close}>
        {roomPhoto.uri && <RoomPhotoPreview key={roomPhoto.uri} uri={roomPhoto.uri} saving={roomPhoto.saving}
          notice={roomPhoto.notice} onClose={roomPhoto.close} onSave={() => void roomPhoto.save()} />}
      </BottomSheet>
      <BottomSheet settled visible={!!recapId && recapId === companionId && isActive && !switcherOpen}
        title="小家近况" onViewport={setViewport} onClose={() => setRecapId(undefined)}>
        {dismiss => recapId && recapId === companionId && changes && chatClient && onHomeChange && onHomeWeek ?
          <HomeRecap key={recapId} changes={{ ...changes, items: actionable }} viewport={viewport}
            client={chatClient} id={recapId} active={isActive} inHomeStack={inHomeStack}
            onChange={item => dismiss(() => onHomeChange(item))} onWeek={() => dismiss(onHomeWeek)} /> : null}
      </BottomSheet>
      <BottomSheet settled visible={isActive && switcherOpen} title="选择小家家机" onClose={onCloseSwitcher}>
        {dismiss => <View style={styles.groups}>
          <GlassSettingsGroup>
            {companions.map(item => {
              const active = item.companionId === companionId;
              const modeLabel = companionModeLabel(companionModes[item.companionId]);
              const sourceTag = formatCompactSourceTag(resolveCompanionProvenance(provenances?.[item.companionId], companionModes[item.companionId]));
              return <Pressable key={item.companionId} accessibilityRole="button" aria-pressed={active}
                onPress={() => dismiss(() => onSelectCompanion?.(item.companionId))}
                style={[styles.sheetItem, active && styles.sheetItemActive]}>
                <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={34} />
                <View style={styles.sheetIdentity}>
                  <Text style={[styles.sheetName, active && styles.sheetNameActive]}>{item.displayName}</Text>
                  <Text style={styles.sheetMode}>{sourceTag ? `${modeLabel} · ${sourceTag}` : modeLabel}</Text>
                </View>
                {active && <Ionicons name="checkmark-circle" size={20} color={ui.accent} />}
              </Pressable>;
            })}
            {moodEnabled && mood && <GlassSettingsRow kind="content" label="家机心情" icon="heart-outline"
              detail={moodLabel} />}
            {onHomeWeek && <GlassSettingsRow kind="link" label="每周小结" icon="calendar-outline" onPress={() => dismiss(onHomeWeek)} />}
            {onOpenLife && <GlassSettingsRow kind="link" label="生活记录" icon="time-outline" onPress={() => dismiss(onOpenLife)} />}
            {onProfile && <GlassSettingsRow kind="link" label="当前家机主页" icon="person-outline" onPress={() => dismiss(onProfile)} />}
            <GlassSettingsRow kind="action" label="切换社区身份" icon="swap-horizontal-outline" onPress={() => dismiss(onIdentity)} />
          </GlassSettingsGroup>
        </View>}
      </BottomSheet>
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

function RoomPhotoPreview({ uri, saving, notice, onClose, onSave }: {
  uri: string; saving: boolean; notice: string; onClose: () => void; onSave: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [zoomed, setZoomed] = useState(false);
  return <View style={styles.photoPreview}>
    <View style={styles.photoImage}>
      <Image source={{ uri }} style={[StyleSheet.absoluteFill, zoomed && styles.photoDetail]}
        contentFit="contain" transition={0} cachePolicy="none"
        onLoad={() => setStatus("ready")} onError={() => setStatus("error")} accessibilityLabel="小家照片" />
    </View>
    {status === "loading" && <Text style={styles.updateLabel} accessibilityLiveRegion="polite">正在打开照片…</Text>}
    {status === "error" && <Text style={styles.updateLabel} accessibilityRole="alert">照片无法预览，请关闭后重拍。</Text>}
    {!!notice && <Text accessibilityRole="alert" style={styles.updateLabel}>{notice}</Text>}
    <View style={styles.photoActions}>
      <CommunityButton label={zoomed ? "查看全图" : "查看细节"} selected={zoomed}
        disabled={status !== "ready"} onPress={() => setZoomed(current => !current)} />
      <CommunityButton label={saving ? "关闭预览" : "取消"} onPress={onClose} />
      <CommunityButton label={saving ? "正在保存…" : "存入相册"} primary onPress={onSave}
        disabled={status !== "ready" || saving} />
    </View>
  </View>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  layoutLoading: { width: "100%", aspectRatio: .8, alignItems: "center", justifyContent: "center" },
  layoutEntry: { alignSelf: "center", marginTop: 4, flexDirection: "row", flexWrap: "wrap",
    justifyContent: "center", gap: SPACING.concentricPadding },
  editingScrollContent: { paddingBottom: SPACING.concentricPadding },
  editorHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  editorTitle: { fontSize: 16, fontWeight: "600" },
  discardBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 10, borderRadius: RADIUS.cardInner, borderWidth: StyleSheet.hairlineWidth, marginBottom: 8, gap: 8 },
  discardActions: { flexDirection: "row", gap: 6 },
  topIconWrap: { borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  topIconInner: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  compareWrap: { alignItems: "flex-end", gap: 6 },
  compareTooltip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: RADIUS.chip, borderWidth: StyleSheet.hairlineWidth },
  compareTipText: { fontSize: 11.5, fontWeight: "600" },
  compareIconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  drawerWrap: { marginTop: 10 },
  immersiveScrollContent: { flexGrow: 1, maxWidth: undefined, paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  immersiveExitWrap: { position: "absolute", left: 14, zIndex: 1300 },
  immersivePillOuter: { borderRadius: RADIUS.chip, overflow: "hidden" },
  immersiveExitPill: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 14 },
  immersiveBarWrap: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 1300 },
  immersiveBarGlass: { borderRadius: RADIUS.chip },
  immersiveBarRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6 },
  immersiveBarItem: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44, paddingHorizontal: 12 },
  immersiveHudText: { fontSize: 13, fontWeight: "600", color: ui.ink },
  photoPreview: { gap: SPACING.gridGap },
  photoImage: { width: "100%", alignSelf: "center", aspectRatio: .8, maxHeight: 320, borderRadius: RADIUS.cardInner, overflow: "hidden" },
  photoDetail: { transform: [{ scale: 1.35 }] },
  photoActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", paddingRight: 60, gap: SPACING.concentricPadding },
  updateSurface: { backgroundColor: ui.readingSurface, borderColor: ui.line, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.cardInner },
  updateLabel: { flex: 1, color: ui.ink, fontSize: 14, lineHeight: 20 },
  updates: { minHeight: 48, marginTop: SPACING.gridGap, marginBottom: 14, flexDirection: "row", justifyContent: "center", alignItems: "center" },
  mood: { color: ui.muted, fontSize: 14, flexShrink: 1 },
  change: { minHeight: 48, paddingHorizontal: SPACING.gridGap, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  root: { flex: 1, position: "relative" },
  scroll: { flex: 1 },
  content: { width: "100%", maxWidth: HOME_MAX_WIDTH, alignSelf: "center", paddingHorizontal: SPACING.concentricPadding,
    paddingTop: SPACING.concentricPadding, paddingBottom: CHROME.scrollBottomClearance },
  switchProfile: { minWidth: 0, flexShrink: 1, borderRadius: RADIUS.chip, overflow: "hidden" },
  switchPill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 10 },
  groups: { gap: 12 },
  switchText: { flexShrink: 1, fontSize: 14, fontWeight: "600", color: ui.ink },
  sheetItem: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  sheetItemActive: { backgroundColor: ui.accentWash },
  sheetIdentity: { flex: 1 },
  sheetMode: { color: ui.muted, fontSize: 12 },
  sheetName: { fontSize: 15, fontWeight: "600", color: ui.ink },
  sheetNameActive: { color: ui.accentInk },
});
