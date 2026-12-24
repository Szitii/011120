import { isOfficialRoomSlot, OFFICIAL_ROOM_SLOTS, type OfficialRoomSlot } from "../room/roomPlacement";
import { christmasRoomAppearance, previewRoomArtwork, sameArtworkSource } from "./roomAppearanceDraft";
import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { setStringAsync } from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CommunityButton } from "../community/components";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { Pressable } from "../components/TouchTarget";
import { ROOM_SLOTS } from "../room/roomSlots";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { HOME_EDITOR_TABS, type HomeEditorTab, type WallArtSide } from "./roomEditor";
import {
  encodeRoomLookRecipe,
  MAX_ROOM_LOOK_NAME,
  MAX_ROOM_LOOKS,
  normalizeRoomLookName,
  ORIGINAL_DECOR,
  parseRoomLookRecipe,
  resolvedWallArtLeft,
  resolvedWallArtRight,
  sameDecor,
  saveRoomLook,
  SIMPLE_DECOR,
  type RoomDecor,
  type RoomLayout,
} from "./roomLayout";
import { christmasRoomSkins, OFFICIAL_ROOM_ART, type OfficialRoomArtwork } from "./roomOfficialArtwork";

import type { LocalArtworkUris, RoomArtworkDraft, RoomArtworkSelection } from "./roomLocalArtwork";
import type { RoomManifestSlot } from "./roomManifest";

function slotSource(id: string): number | undefined {
  return ROOM_SLOTS.find(item => item.id === id)?.source;
}

function VisualCard({
  title,
  author,
  active,
  image,
  emptyIcon,
  onPress,
}: {
  title: string;
  author: string;
  active?: boolean;
  image?: string | number;
  emptyIcon?: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
}) {
  const { ui } = useSkin();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} disabled={!onPress}
      style={[styles.card, { backgroundColor: ui.readingSurface, borderColor: active ? ui.accent : ui.line },
        active && { borderWidth: 1.5 }]}>
      <View style={styles.thumbBox}>
        {image !== undefined ? (
          <Image source={typeof image === "number" ? image : { uri: image }} style={styles.thumb}
            contentFit="contain" transition={0} cachePolicy="memory-disk" />
        ) : (
          <Ionicons name={emptyIcon ?? "albums-outline"} size={24} color={ui.muted} />
        )}
        {active && (
          <View style={[styles.inUseBadge, { backgroundColor: ui.accent }]}>
            <Text style={[styles.inUseText, { color: ui.onDark }]}>使用中</Text>
          </View>
        )}
      </View>
      <Text numberOfLines={1} style={[styles.cardTitle, { color: ui.ink }]}>{title}</Text>
      <Text numberOfLines={1} style={[styles.cardAuthor, { color: ui.muted }]}>{author}</Text>
    </Pressable>
  );
}

export function RoomEditorDrawer({
  tab,
  onSelectTab,
  artSide,
  onSelectArtSide,
  layout,
  draftDecor,
  draftArtwork,
  installedArtwork,
  savedTrialUris,
  onImportArtwork,
  importing,
  saving,
  onChangeDraft,
  onSaveLookList,
  onOpenPlaza,
  bottomInset = 0,
}: {
  tab: HomeEditorTab;
  onSelectTab: (tab: HomeEditorTab) => void;
  artSide: WallArtSide;
  onSelectArtSide: (side: WallArtSide) => void;
  layout: RoomLayout;
  draftDecor: RoomDecor;
  draftArtwork: RoomArtworkDraft;
  installedArtwork: RoomArtworkSelection;
  savedTrialUris?: LocalArtworkUris;
  onImportArtwork?: (slot: RoomManifestSlot) => void;
  importing: boolean;
  saving: boolean;
  onChangeDraft: (decor: RoomDecor, artwork: RoomArtworkDraft) => void;
  onSaveLookList: (next: RoomLayout, message: string) => Promise<boolean>;
  onOpenPlaza?: () => void;
  bottomInset?: number;
}) {
  const { ui } = useSkin();
  const [lookName, setLookName] = useState<string>();
  const [shareInput, setShareInput] = useState<string>();
  const [feedback, setFeedback] = useState("");
  const [presetMask, setPresetMask] = useState<{ window: boolean; rug: boolean }>({ window: true, rug: true });
  const looks = layout.looks ?? [];
  const normalizedName = lookName === undefined ? undefined : normalizeRoomLookName(lookName);
  const duplicateName = !!normalizedName && looks.some(item => item.name === normalizedName);
  const parsedShare = shareInput === undefined ? undefined : parseRoomLookRecipe(shareInput);

  const effectiveArtwork = previewRoomArtwork(installedArtwork, draftArtwork);
  const effectiveWindow = effectiveArtwork.slot_window;
  const effectiveRug = effectiveArtwork.slot_rug;
  const localWindow = typeof effectiveWindow === "string" ? effectiveWindow : undefined;
  const localRug = typeof effectiveRug === "string" ? effectiveRug : undefined;
  const christmasSkins = christmasRoomSkins();
  const christmas = christmasRoomAppearance(draftDecor, christmasSkins);
  const originalArtwork: RoomArtworkDraft = {};
  for (const slot of OFFICIAL_ROOM_SLOTS) originalArtwork[slot] = null;

  function christmasCards(slot: OfficialRoomSlot) {
    return christmasSkins.filter(skin => skin.slot === slot).map(skin => (
      <VisualCard key={skin.id} title={skin.title} author="官方" image={skin.source}
        active={sameArtworkSource(effectiveArtwork[slot], { officialId: skin.id })
          && (slot !== "slot_rug" || draftDecor.rug)
          && (slot !== "slot_art_left" || resolvedWallArtLeft(draftDecor))}
        onPress={() => onChangeDraft({
          ...draftDecor,
          ...(slot === "slot_rug" ? { rug: true } : {}),
          ...(slot === "slot_art_left" ? {
            wallArt: true, wallArtLeft: true, wallArtRight: resolvedWallArtRight(draftDecor),
          } : {}),
        }, { ...draftArtwork, [slot]: { officialId: skin.id } })} />
    ));
  }

  const savedWindow = savedTrialUris?.slot_window;
  const savedRug = savedTrialUris?.slot_rug;
  const leftOn = resolvedWallArtLeft(draftDecor);
  const rightOn = resolvedWallArtRight(draftDecor);

  function applyOfficialPreset(id: OfficialRoomArtwork, mask = presetMask) {
    const sample = OFFICIAL_ROOM_ART[id];
    const nextArtwork: RoomArtworkDraft = { ...draftArtwork };
    if ("slot_window" in sample.sources && mask.window) nextArtwork.slot_window = sample.sources.slot_window;
    if ("slot_rug" in sample.sources && mask.rug) nextArtwork.slot_rug = sample.sources.slot_rug;
    onChangeDraft({ ...draftDecor, rug: true }, nextArtwork);
    setFeedback(`已预览「${sample.title}」搭配。`);
  }

  async function saveNewLook() {
    if (!normalizedName) return;
    const next = saveRoomLook(layout, normalizedName, draftDecor);
    if (!next) return;
    if (await onSaveLookList(next, `已存为新搭配「${normalizedName}」。`)) {
      setLookName(undefined);
    }
  }

  async function shareCurrentLook() {
    try {
      const activeLook = looks.find(item => sameDecor(item.decor, draftDecor));
      await setStringAsync(encodeRoomLookRecipe(activeLook?.name ?? "我的小家搭配", draftDecor));
      setFeedback("已复制同款搭配口令，可发给朋友试用。");
    } catch {
      setFeedback("复制失败，请稍后重试。");
    }
  }

  function applySharedLook() {
    if (!parsedShare) return;
    onChangeDraft(parsedShare.decor, draftArtwork);
    setShareInput(undefined);
    setFeedback(`已预览同款「${parsedShare.name}」，点击右上角保存生效。`);
  }

  const renderPlaceholder = (text: string, clickable?: () => void) => (
    <VisualCard title={text} author={clickable ? "创作广场" : "敬请期待"}
      emptyIcon={clickable ? "compass-outline" : "time-outline"} onPress={clickable} />
  );

  let body: ReactNode = null;
  if (tab === "looks") {
    const isMorningPreview = effectiveWindow === OFFICIAL_ROOM_ART.morning.sources.slot_window
      || effectiveRug === OFFICIAL_ROOM_ART.morning.sources.slot_rug;
    body = (
      <View style={styles.section}>
        {isMorningPreview && (
          <View style={styles.inlineRow}>
            <Text style={[styles.hint, { color: ui.muted }]}>保留套件单件：</Text>
            <CommunityButton label={presetMask.window ? "✓ 窗户" : "○ 窗户"} selected={presetMask.window}
              onPress={() => {
                const nextMask = { ...presetMask, window: !presetMask.window };
                setPresetMask(nextMask);
                applyOfficialPreset("morning", nextMask);
              }} />
            <CommunityButton label={presetMask.rug ? "✓ 地毯" : "○ 地毯"} selected={presetMask.rug}
              onPress={() => {
                const nextMask = { ...presetMask, rug: !presetMask.rug };
                setPresetMask(nextMask);
                applyOfficialPreset("morning", nextMask);
              }} />
          </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
          <VisualCard title="原有搭配" author="官方" image={slotSource("slot_window")}
            active={sameDecor(draftDecor, ORIGINAL_DECOR) && !Object.keys(effectiveArtwork).length}
            onPress={() => onChangeDraft(ORIGINAL_DECOR, originalArtwork)} />
          <VisualCard title="简约搭配" author="官方" image={slotSource("slot_sofa")}
            active={sameDecor(draftDecor, SIMPLE_DECOR) && !Object.keys(effectiveArtwork).length}
            onPress={() => onChangeDraft(SIMPLE_DECOR, originalArtwork)} />
          <VisualCard title={OFFICIAL_ROOM_ART.moon.title} author="官方"
            image={OFFICIAL_ROOM_ART.moon.sources.slot_window}
            active={effectiveWindow === OFFICIAL_ROOM_ART.moon.sources.slot_window}
            onPress={() => applyOfficialPreset("moon", { window: true, rug: false })} />
          <VisualCard title={OFFICIAL_ROOM_ART.morning.title} author="官方"
            image={OFFICIAL_ROOM_ART.morning.sources.slot_window}
            active={isMorningPreview}
            onPress={() => applyOfficialPreset("morning")} />
          {christmas && <VisualCard title="圣诞小屋" author="官方"
            image={christmasSkins.find(skin => skin.slot === "slot_plant")?.source}
            onPress={() => onChangeDraft(christmas.decor, { ...draftArtwork, ...christmas.artwork })} />}
          {looks.map(look => (
            <VisualCard key={look.name} title={look.name} author="我的搭配" image={slotSource("slot_window")}
              active={sameDecor(draftDecor, look.decor)}
              onPress={() => onChangeDraft(look.decor, draftArtwork)} />
          ))}
        </ScrollView>
        <View style={styles.inlineRow}>
          {lookName === undefined && looks.length < MAX_ROOM_LOOKS && (
            <CommunityButton label="存为新搭配" disabled={saving}
              onPress={() => { setShareInput(undefined); setLookName(""); }} />
          )}
          <CommunityButton label="分享同款" disabled={saving} onPress={() => void shareCurrentLook()} />
          <CommunityButton label="使用同款" disabled={saving}
            onPress={() => { setLookName(undefined); setShareInput(""); }} />
        </View>
        {lookName !== undefined && (
          <View style={styles.inlineBox}>
            <WellTextInput value={lookName} onChangeText={setLookName} editable={!saving}
              accessibilityLabel="新搭配名称" placeholder={`输入搭配名称（最多 ${MAX_ROOM_LOOK_NAME} 字）`} maxLength={MAX_ROOM_LOOK_NAME * 2} />
            {duplicateName && <Text style={{ color: ui.danger, fontSize: 12 }}>已存在同名搭配，请换个名字。</Text>}
            <View style={styles.inlineRow}>
              <CommunityButton label="取消" disabled={saving} onPress={() => setLookName(undefined)} />
              <CommunityButton label="确认保存" primary disabled={!normalizedName || duplicateName || saving}
                onPress={() => void saveNewLook()} />
            </View>
          </View>
        )}
        {shareInput !== undefined && (
          <View style={styles.inlineBox}>
            <WellTextInput value={shareInput} onChangeText={setShareInput} editable={!saving}
              accessibilityLabel="粘贴同款搭配" placeholder="粘贴好友分享的同款搭配内容" />
            {!!shareInput.trim() && !parsedShare && <Text style={{ color: ui.danger, fontSize: 12 }}>同款内容无效，请核对后重试。</Text>}
            <View style={styles.inlineRow}>
              <CommunityButton label="取消" disabled={saving} onPress={() => setShareInput(undefined)} />
              <CommunityButton label="预览同款" primary disabled={!parsedShare || saving}
                onPress={applySharedLook} />
            </View>
          </View>
        )}
      </View>
    );
  } else if (tab === "window") {
    body = (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
        <VisualCard title="经典暖阳窗" author="官方" image={slotSource("slot_window")} active={!effectiveWindow}
          onPress={() => onChangeDraft(draftDecor, { ...draftArtwork, slot_window: null })} />
        <VisualCard title="月光窗景" author="官方" image={OFFICIAL_ROOM_ART.moon.sources.slot_window}
          active={effectiveWindow === OFFICIAL_ROOM_ART.moon.sources.slot_window}
          onPress={() => onChangeDraft(draftDecor, { ...draftArtwork, slot_window: OFFICIAL_ROOM_ART.moon.sources.slot_window })} />
        <VisualCard title="晨雾晴窗" author="官方" image={OFFICIAL_ROOM_ART.morning.sources.slot_window}
          active={effectiveWindow === OFFICIAL_ROOM_ART.morning.sources.slot_window}
          onPress={() => onChangeDraft(draftDecor, { ...draftArtwork, slot_window: OFFICIAL_ROOM_ART.morning.sources.slot_window })} />
        {localWindow && (
          <VisualCard title="本机窗景" author="本机" image={localWindow}
            active={effectiveWindow === localWindow}
            onPress={() => onChangeDraft(draftDecor, { ...draftArtwork, slot_window: localWindow })} />
        )}
        {savedWindow && savedWindow !== localWindow && <VisualCard title="上次导入" author="本机" image={savedWindow}
          active={effectiveWindow === savedWindow} onPress={() => onChangeDraft(draftDecor, { ...draftArtwork, slot_window: savedWindow })} />}
        {christmasCards("slot_window")}
        {onImportArtwork && <VisualCard title={importing ? "正在检查…" : "本机试放"} author="查看窗景规格"
          emptyIcon="folder-open-outline" onPress={saving ? undefined : () => onImportArtwork("slot_window")} />}
        {renderPlaceholder("去广场发现更多 →", onOpenPlaza)}
      </ScrollView>
    );
  } else if (tab === "rug") {
    body = (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
        <VisualCard title="暂不摆放" author="空置槽位" emptyIcon="remove-circle-outline" active={!draftDecor.rug}
          onPress={() => onChangeDraft({ ...draftDecor, rug: false }, draftArtwork)} />
        <VisualCard title="云朵绒毯" author="官方" image={slotSource("slot_rug")}
          active={draftDecor.rug && !effectiveRug}
          onPress={() => onChangeDraft({ ...draftDecor, rug: true }, { ...draftArtwork, slot_rug: null })} />
        <VisualCard title="晨雾编织毯" author="官方" image={OFFICIAL_ROOM_ART.morning.sources.slot_rug}
          active={draftDecor.rug && effectiveRug === OFFICIAL_ROOM_ART.morning.sources.slot_rug}
          onPress={() => onChangeDraft({ ...draftDecor, rug: true }, { ...draftArtwork, slot_rug: OFFICIAL_ROOM_ART.morning.sources.slot_rug })} />
        {localRug && (
          <VisualCard title="本机地毯" author="本机" image={localRug}
            active={draftDecor.rug && effectiveRug === localRug}
            onPress={() => onChangeDraft({ ...draftDecor, rug: true }, { ...draftArtwork, slot_rug: localRug })} />
        )}
        {savedRug && savedRug !== localRug && <VisualCard title="上次导入" author="本机" image={savedRug}
          active={draftDecor.rug && effectiveRug === savedRug}
          onPress={() => onChangeDraft({ ...draftDecor, rug: true }, { ...draftArtwork, slot_rug: savedRug })} />}
        {christmasCards("slot_rug")}
        {onImportArtwork && <VisualCard title={importing ? "正在检查…" : "本机试放"} author="查看地毯规格"
          emptyIcon="folder-open-outline" onPress={saving ? undefined : () => onImportArtwork("slot_rug")} />}
        {renderPlaceholder("去广场发现更多 →", onOpenPlaza)}
      </ScrollView>
    );
  } else if (tab === "art") {
    const activeOnSide = artSide === "left" ? leftOn : rightOn;
    const setSide = (visible: boolean, restoreStock = false) => {
      const nextLeft = artSide === "left" ? visible : leftOn;
      const nextRight = artSide === "right" ? visible : rightOn;
      onChangeDraft({
        ...draftDecor,
        wallArt: nextLeft || nextRight,
        wallArtLeft: nextLeft,
        wallArtRight: nextRight,
      }, restoreStock && artSide === "left" ? { ...draftArtwork, slot_art_left: null } : draftArtwork);
    };
    body = (
      <View style={styles.section}>
        <View style={styles.inlineRow}>
          <CommunityButton label="左墙" selected={artSide === "left"} onPress={() => onSelectArtSide("left")} />
          <CommunityButton label="右墙" selected={artSide === "right"} onPress={() => onSelectArtSide("right")} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
          <VisualCard title="暂不摆放" author="空置槽位" emptyIcon="remove-circle-outline" active={!activeOnSide}
            onPress={() => setSide(false)} />
          <VisualCard title={artSide === "left" ? "山岚挂画" : "极简方画"} author="官方"
            image={slotSource(artSide === "left" ? "slot_art_left" : "slot_art_right")} active={activeOnSide && (artSide === "right" || !effectiveArtwork.slot_art_left)}
            onPress={() => setSide(true, true)} />
          {artSide === "left" && christmasCards("slot_art_left")}
          {renderPlaceholder("去广场发现更多 →", onOpenPlaza)}
        </ScrollView>
      </View>
    );
  } else {
    const meta = tab === "lamp" ? { title: "暖纸落地灯", slot: "slot_lamp" }
      : tab === "plant" ? { title: "琴叶榕绿植", slot: "slot_plant" }
      : tab === "sofa" ? { title: "米白布艺沙发", slot: "slot_sofa" }
      : tab === "table" ? { title: "极简玻璃茶几", slot: "slot_table" }
      : tab === "cabinet" ? { title: "黑胶唱片边柜", slot: "slot_cabinet" }
      : tab === "mirror" ? { title: "全身落地镜", slot: "slot_mirror" }
      : { title: "格纹原木床", slot: "slot_bed" };
    body = (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
        <VisualCard title={meta.title} author="官方" image={slotSource(meta.slot)}
          active={!isOfficialRoomSlot(meta.slot) || !effectiveArtwork[meta.slot]}
          onPress={isOfficialRoomSlot(meta.slot) ? () => onChangeDraft(draftDecor, { ...draftArtwork, [meta.slot]: null }) : undefined} />
        {isOfficialRoomSlot(meta.slot) && christmasCards(meta.slot)}
        {renderPlaceholder("新样式筹备中")}
      </ScrollView>
    );
  }

  return (
    <LiquidGlassSurface glass borderRadius={RADIUS.cardInner} style={styles.drawer}>
      <View style={[styles.drawerInner, { height: 266 + bottomInset }]}>
        <View style={styles.tabsWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
            {HOME_EDITOR_TABS.map(item => {
              const selected = item.id === tab;
              return (
                <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected }}
                  onPress={() => onSelectTab(item.id)}
                  style={[styles.tabPill, selected && { backgroundColor: ui.accentWash }]}>
                  <Text style={[styles.tabText, { color: selected ? ui.accentInk : ui.muted }]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View pointerEvents="none" style={[styles.tabFade, { backgroundColor: ui.readingSurface, opacity: 0.72 }]} />
        </View>
        <ScrollView style={styles.bodyScroll} contentContainerStyle={[styles.bodyContent, { paddingBottom: bottomInset + 24 }]}
          showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {body}
          {!!feedback && <Text accessibilityLiveRegion="polite" style={[styles.feedback, { color: ui.ink }]}>{feedback}</Text>}
        </ScrollView>
      </View>
    </LiquidGlassSurface>
  );
}

const styles = StyleSheet.create({
  drawer: { overflow: "hidden" },
  drawerInner: { paddingTop: 8, paddingHorizontal: 12, gap: 6 },
  tabsWrap: { position: "relative" },
  tabs: { flexDirection: "row", alignItems: "center", gap: 4, paddingBottom: 2, paddingRight: 20 },
  tabFade: { position: "absolute", right: 0, top: 0, bottom: 2, width: 16, borderTopRightRadius: RADIUS.chip, borderBottomRightRadius: RADIUS.chip },
  tabPill: { minHeight: 34, paddingHorizontal: 9, borderRadius: RADIUS.chip, justifyContent: "center" },
  tabText: { fontSize: 12.5, fontWeight: "600" },
  bodyScroll: { flex: 1, minHeight: 0 },
  bodyContent: { alignItems: "stretch" },
  section: { gap: 8 },
  cards: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 2 },
  card: { width: 96, height: 118, alignSelf: "flex-start", borderRadius: RADIUS.cardInner, borderWidth: StyleSheet.hairlineWidth, padding: 7, gap: 3 },
  thumbBox: { width: "100%", height: 58, alignItems: "center", justifyContent: "center", position: "relative" },
  thumb: { width: "100%", height: "100%" },
  inUseBadge: { position: "absolute", right: 0, top: 0, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 6 },
  inUseText: { fontSize: 10, fontWeight: "600" },
  cardTitle: { fontSize: 12, fontWeight: "600" },
  cardAuthor: { fontSize: 11 },
  inlineRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  inlineBox: { gap: 8 },
  hint: { fontSize: 12 },
  feedback: { fontSize: 12, marginTop: 6 },
});
