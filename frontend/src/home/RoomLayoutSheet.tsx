import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CommunityButton } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { PressableScale } from "../components/PressableScale";
import { BED_QUILT_OVERLAY, BOY_SPRITES, GIRL_SPRITES, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT } from "../room/roomSlots";
import { SPAWN } from "../room/geometry";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { applyRoomDecor, hideRoomSlot, MAX_ROOM_LOOK_NAME, MAX_ROOM_LOOKS, normalizeRoomLookName,
  ORIGINAL_DECOR, restoreRoomDecor, sameDecor, saveRoomLook, SIMPLE_DECOR, type RoomDecor, type RoomLayout } from "./roomLayout";
import type { useRoomLayout } from "./useRoomLayout";

const POSTURE_SIZE = .175;

function DraftPreview({ draft, comparing, canCompare, onToggleCompare }: {
  draft: RoomDecor; comparing: boolean; canCompare: boolean; onToggleCompare: () => void;
}) {
  const { ui } = useSkin();
  return (
    <View style={styles.preview} accessible accessibilityLabel="小家静态布置预览">
      <Image source={ROOM_BASE_IMAGE} style={StyleSheet.absoluteFill} contentFit="contain" transition={0} />
      {ROOM_SLOTS.map(slot => {
        if (hideRoomSlot(slot.id, draft)) return null;
        const depth = slot.layer === "floor_base" ? 2 : slot.layer === "wall_back" ? 6 : Math.round(slot.sortY * 1000);
        return <Image key={slot.id} source={slot.source} transition={0} contentFit="contain" style={{
          position: "absolute", left: `${slot.left * 100}%`, top: `${slot.top * 100}%`,
          width: `${slot.width * 100}%`, height: `${slot.height * 100}%`, zIndex: depth,
        }} />;
      })}
      {([[SPAWN.companion, BOY_SPRITES.idle], [SPAWN.user, GIRL_SPRITES.idle]] as const).map(([point, source]) =>
        <Image key={source} source={source} contentFit="contain" transition={0} style={{
          position: "absolute", left: `${(point.nx - POSTURE_SIZE / 2) * 100}%`,
          top: `${(point.ny - POSTURE_SIZE * .973) * 100}%`,
          width: `${POSTURE_SIZE * 100}%`, height: `${POSTURE_SIZE * 100}%`, zIndex: 461,
        }} />)}
      {([[SOFA_FRONT, "slot_sofa", 680], [BED_QUILT_OVERLAY, "slot_bed", 531]] as const).map(([source, id, zIndex]) => {
        const slot = ROOM_SLOTS.find(item => item.id === id);
        if (!slot) return null;
        return <Image key={id} source={source} contentFit="contain" transition={0} style={{
          position: "absolute", left: `${slot.left * 100}%`, top: `${slot.top * 100}%`,
          width: `${slot.width * 100}%`, height: `${slot.height * 100}%`, zIndex,
        }} />;
      })}
      {comparing && <View style={[styles.compareBadge, { backgroundColor: ui.readingSurface }]} pointerEvents="none">
        <Text style={[styles.compareBadgeText, { color: ui.ink }]}>当前房间</Text>
      </View>}
      {canCompare && <PressableScale accessibilityRole="button"
        accessibilityLabel={comparing ? "返回试用效果" : "对比当前房间"}
        variant="capsule" onPress={onToggleCompare}
        style={styles.compareOverlay} contentStyle={styles.comparePill}>
        <LiquidGlassSurface glass borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
        <Ionicons name={comparing ? "swap-horizontal-outline" : "eye-outline"} size={14} color={ui.ink} />
        <Text style={[styles.comparePillText, { color: ui.ink }]}>{comparing ? "返回试用" : "对比原房间"}</Text>
      </PressableScale>}
    </View>
  );
}

function LayoutEditor({ layout, saving, save, previewSimple }: {
  layout: RoomLayout; saving: boolean; save: (value: RoomLayout) => Promise<boolean>; previewSimple: boolean;
}) {
  const { ui } = useSkin();
  const [draft, setDraft] = useState(previewSimple ? SIMPLE_DECOR : layout.draft);
  const [message, setMessage] = useState("");
  const [comparing, setComparing] = useState(false);
  const [lookName, setLookName] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const looks = layout.looks ?? [];
  const name = lookName === undefined ? undefined : normalizeRoomLookName(lookName);
  const duplicateName = !!name && looks.some(look => look.name === name);
  const isApplied = sameDecor(draft, layout.applied);
  function choose(next: RoomDecor) {
    setDraft(next);
    setComparing(false);
    setMessage("");
  }
  async function commit(next: RoomLayout, success: string) {
    setMessage("");
    if (await save(next)) {
      setDraft(next.draft);
      setComparing(false);
      setMessage(success);
    }
  }

  async function keepLook() {
    if (!name) return;
    const next = saveRoomLook(layout, name, draft);
    if (!next) return;
    if (await save(next)) {
      setLookName(undefined);
      setMessage("已保存到我的搭配。");
    }
  }

  async function removeLook() {
    if (!removing) return;
    if (await save({ ...layout, looks: looks.filter(look => look.name !== removing) })) {
      setRemoving(undefined);
      setMessage("已移除这套搭配。");
    }
  }

  return <View style={styles.content}>
    <DraftPreview draft={comparing ? layout.applied : draft} comparing={comparing}
      canCompare={!isApplied} onToggleCompare={() => setComparing(value => !value)} />
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.lookStrip}>
      <CommunityButton label="原有搭配" selected={!comparing && sameDecor(draft, ORIGINAL_DECOR)} disabled={saving}
        onPress={() => choose(ORIGINAL_DECOR)} />
      <CommunityButton label="简约 · 免费" selected={!comparing && sameDecor(draft, SIMPLE_DECOR)} disabled={saving}
        onPress={() => choose(SIMPLE_DECOR)} />
      {looks.map(look => <View key={look.name} style={styles.savedLookItem}>
        <CommunityButton label={look.name} accessibilityLabel={`预览${look.name}`}
          selected={!comparing && sameDecor(draft, look.decor)} disabled={saving} onPress={() => choose(look.decor)} />
        <CommunityButton label="×" accessibilityLabel={`移除${look.name}`} disabled={saving}
          onPress={() => { setRemoving(look.name); setMessage(""); }} />
      </View>)}
      {lookName === undefined && looks.length < MAX_ROOM_LOOKS && (
        <CommunityButton label="＋ 另存搭配" disabled={saving} onPress={() => { setComparing(false); setLookName(""); }} />
      )}
    </ScrollView>
    <View style={styles.buttons}>
      <CommunityButton label={draft.rug ? "✓ 地毯" : "○ 地毯"} accessibilityLabel="显示地毯"
        selected={draft.rug} disabled={saving} onPress={() => choose({ ...draft, rug: !draft.rug })} />
      <CommunityButton label={draft.wallArt ? "✓ 挂画" : "○ 挂画"} accessibilityLabel="显示挂画"
        selected={draft.wallArt} disabled={saving} onPress={() => choose({ ...draft, wallArt: !draft.wallArt })} />
    </View>
    {removing !== undefined && <View style={styles.confirmBox}>
      <Text style={{ color: ui.ink }}>移除「{removing}」搭配？</Text>
      <View style={styles.buttons}>
        <CommunityButton label="取消" disabled={saving} onPress={() => setRemoving(undefined)} />
        <CommunityButton label="确认移除" disabled={saving} onPress={() => void removeLook()} />
      </View>
    </View>}
    {lookName !== undefined && <View style={styles.confirmBox}>
      <WellTextInput value={lookName} onChangeText={setLookName} editable={!saving}
        accessibilityLabel="搭配名称" placeholder={`搭配名称（最多 ${MAX_ROOM_LOOK_NAME} 字）`} maxLength={MAX_ROOM_LOOK_NAME * 2} />
      {duplicateName && <Text accessibilityRole="alert" style={{ color: ui.ink }}>已存在同名搭配，请换个名字。</Text>}
      <View style={styles.buttons}>
        <CommunityButton label="取消" disabled={saving} onPress={() => setLookName(undefined)} />
        <CommunityButton label="保存搭配" primary disabled={!name || duplicateName || saving}
          onPress={() => void keepLook()} />
      </View>
    </View>}
    {looks.length >= MAX_ROOM_LOOKS && lookName === undefined && (
      <Text style={{ color: ui.muted, fontSize: 12 }}>已保存 {MAX_ROOM_LOOKS} 套搭配，移除一套后可继续另存。</Text>
    )}
    <View style={styles.footerActions}>
      {layout.previous && <CommunityButton label="撤销上次" disabled={saving}
        onPress={() => void commit(restoreRoomDecor(layout), "已恢复上一套布置。")} />}
      <View style={styles.primaryAction}>
        <CommunityButton label={saving ? "正在应用…" : isApplied ? "已应用到小家" : "应用到小家"} primary
          disabled={isApplied || saving}
          onPress={() => void commit(applyRoomDecor(layout, draft), "已应用到当前小家。")} />
      </View>
    </View>
    {!!message && <Text accessibilityLiveRegion="polite" style={{ color: ui.ink }}>{message}</Text>}
  </View>;
}

export function RoomLayoutSheet({ controller, previewSimple, onClose }: {
  controller: ReturnType<typeof useRoomLayout>; previewSimple: boolean; onClose: () => void;
}) {
  const { ui } = useSkin();
  return <BottomSheet settled visible avoidKeyboard title="布置小家" onClose={onClose}>
    <View style={styles.content}>
      {controller.loading && <DewdropLoader size="sm" accessibilityLabel="正在读取布置" />}
      {controller.value && <LayoutEditor layout={controller.value} saving={controller.saving} save={controller.save} previewSimple={previewSimple} />}
      {controller.error === "read" && <>
        <Text accessibilityRole="alert" style={{ color: ui.ink }}>无法读取布置，原有记录仍保留。</Text>
        <CommunityButton label="重新读取" onPress={controller.retry} />
      </>}
      {controller.error === "write" && <Text accessibilityRole="alert" style={{ color: ui.ink }}>保存失败，小家的布置未改变，可以重试。</Text>}
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  content: { gap: SPACING.concentricPadding },
  preview: { width: "100%", maxWidth: 228, alignSelf: "center", aspectRatio: .8, borderRadius: RADIUS.cardInner, overflow: "hidden" },
  compareBadge: { position: "absolute", left: 8, top: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: RADIUS.chip, zIndex: 900 },
  compareBadgeText: { fontSize: 11, fontWeight: "600" },
  compareOverlay: { position: "absolute", right: 6, bottom: 6, borderRadius: RADIUS.chip, overflow: "hidden", zIndex: 900 },
  comparePill: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 10 },
  comparePillText: { fontSize: 12, fontWeight: "600" },
  lookStrip: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 },
  savedLookItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.concentricPadding },
  confirmBox: { gap: 8 },
  footerActions: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding, paddingTop: 2 },
  primaryAction: { flex: 1 },
});
