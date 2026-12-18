import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { CommunityButton } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { WellTextInput } from "../components/NeumorphicWell";
import { BED_QUILT_OVERLAY, BOY_SPRITES, GIRL_SPRITES, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT } from "../room/roomSlots";
import { SPAWN } from "../room/geometry";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { applyRoomDecor, hideRoomSlot, MAX_ROOM_LOOK_NAME, MAX_ROOM_LOOKS, normalizeRoomLookName,
  ORIGINAL_DECOR, restoreRoomDecor, sameDecor, saveRoomLook, SIMPLE_DECOR, type RoomDecor, type RoomLayout } from "./roomLayout";
import type { useRoomLayout } from "./useRoomLayout";

const POSTURE_SIZE = .175;

function DraftPreview({ draft }: { draft: RoomDecor }) {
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
    <DraftPreview draft={comparing ? layout.applied : draft} />
    {!isApplied && <View style={styles.buttons}>
      <CommunityButton label="试用效果" selected={!comparing} onPress={() => setComparing(false)} />
      <CommunityButton label="当前房间" selected={comparing} onPress={() => setComparing(true)} />
    </View>}
    <View style={styles.buttons}>
      <CommunityButton label="原有搭配" selected={sameDecor(draft, ORIGINAL_DECOR)} disabled={saving}
        onPress={() => choose(ORIGINAL_DECOR)} />
      <CommunityButton label="简约搭配 · 免费" selected={sameDecor(draft, SIMPLE_DECOR)} disabled={saving}
        onPress={() => choose(SIMPLE_DECOR)} />
    </View>
    <View style={styles.buttons}>
      <CommunityButton label="地毯" accessibilityLabel="显示地毯" selected={draft.rug} disabled={saving}
        onPress={() => choose({ ...draft, rug: !draft.rug })} />
      <CommunityButton label="挂画" accessibilityLabel="显示挂画" selected={draft.wallArt} disabled={saving}
        onPress={() => choose({ ...draft, wallArt: !draft.wallArt })} />
    </View>
    <View style={styles.buttons}>
      <CommunityButton label="保存草稿" disabled={sameDecor(draft, layout.draft) || saving}
        onPress={() => void commit({ ...layout, draft }, "草稿已保存在本机。")} />
      <CommunityButton label={saving ? "正在保存…" : "应用到小家"} primary disabled={isApplied || comparing || saving}
        onPress={() => void commit(applyRoomDecor(layout, draft), "已应用到当前小家。")} />
      {layout.previous && <CommunityButton label="撤销上次应用" disabled={saving}
        onPress={() => void commit(restoreRoomDecor(layout), "已恢复上一套布置。")} />}
    </View>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: ui.ink }]}>我的搭配</Text>
      {looks.map(look => <View key={look.name} style={styles.buttons}>
        <CommunityButton label={look.name} accessibilityLabel={`预览${look.name}`}
          selected={!comparing && sameDecor(draft, look.decor)} disabled={saving} onPress={() => choose(look.decor)} />
        <CommunityButton label="移除" accessibilityLabel={`移除${look.name}`} disabled={saving}
          onPress={() => { setRemoving(look.name); setMessage(""); }} />
      </View>)}
      {removing !== undefined && <View style={styles.content}>
        <Text style={{ color: ui.ink }}>移除「{removing}」搭配？</Text>
        <View style={styles.buttons}>
          <CommunityButton label="取消" disabled={saving} onPress={() => setRemoving(undefined)} />
          <CommunityButton label="确认移除" disabled={saving} onPress={() => void removeLook()} />
        </View>
      </View>}
      {lookName === undefined ? (
        looks.length < MAX_ROOM_LOOKS ? <View style={styles.buttons}>
          <CommunityButton label="另存为搭配" disabled={saving || comparing} onPress={() => setLookName("")} />
        </View> : <Text style={{ color: ui.muted }}>已保存 {MAX_ROOM_LOOKS} 套。移除一套后可继续保存。</Text>
      ) : <>
        <WellTextInput value={lookName} onChangeText={setLookName} editable={!saving}
          accessibilityLabel="搭配名称" placeholder="搭配名称" maxLength={MAX_ROOM_LOOK_NAME * 2} />
        {duplicateName && <Text accessibilityRole="alert" style={{ color: ui.ink }}>已存在同名搭配，请换个名字。</Text>}
        <Text style={{ color: ui.muted }}>最多 {MAX_ROOM_LOOK_NAME} 个字。</Text>
        <View style={styles.buttons}>
          <CommunityButton label="取消另存" disabled={saving} onPress={() => setLookName(undefined)} />
          <CommunityButton label="保存搭配" disabled={!name || duplicateName || comparing || saving}
            onPress={() => void keepLook()} />
        </View>
      </>}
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
  sectionTitle: { fontWeight: "600", fontSize: 16 },
  content: { gap: SPACING.gridGap },
  preview: { width: "100%", maxWidth: 288, alignSelf: "center", aspectRatio: .8, borderRadius: RADIUS.cardInner, overflow: "hidden" },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.concentricPadding },
});
