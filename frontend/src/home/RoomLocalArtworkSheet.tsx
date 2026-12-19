import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { CommunityButton } from "../community/components";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { DraftPreview } from "./RoomLayoutSheet";
import { checkRoomLocalPng, RoomLocalPngError, ROOM_LOCAL_SLOTS } from "./roomLocalArtwork";
import { ORIGINAL_DECOR, type RoomDecor } from "./roomLayout";
import { MAX_SLOT_SKIN_BYTES, type RoomManifestSlot } from "./roomManifest";
import type { useRoomLocalArtwork } from "./useRoomLocalArtwork";

const LABELS = { slot_window: "窗景", slot_rug: "地毯" };
type Candidate = { uri: string; bytes: Uint8Array };

export function RoomLocalArtworkSheet({ controller, decor = ORIGINAL_DECOR, onClose }: {
  controller: ReturnType<typeof useRoomLocalArtwork>; decor?: RoomDecor; onClose: () => void;
}) {
  const { ui } = useSkin();
  const [slot, setSlot] = useState<RoomManifestSlot>("slot_window");
  const [candidate, setCandidate] = useState<Candidate>();
  const [picking, setPicking] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [message, setMessage] = useState("");
  const pickingNow = useRef(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const busy = controller.busy || picking;

  async function pick() {
    if (pickingNow.current || controller.busy) return;
    pickingNow.current = true;
    setPicking(true);
    setMessage("");
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ["image/png", "application/octet-stream"],
        multiple: false, copyToCacheDirectory: true });
      if (result.canceled || !live.current) return;
      const asset = result.assets[0];
      const file = new File(asset.uri);
      if ((asset.size ?? 0) > MAX_SLOT_SKIN_BYTES || !file.size || file.size > MAX_SLOT_SKIN_BYTES)
        throw new RoomLocalPngError("请选择不超过 2 MiB 的 PNG 文件。");
      const bytes = await file.bytes();
      checkRoomLocalPng(slot, bytes);
      const verified = await Image.loadAsync({ uri: file.uri });
      verified.release();
      if (live.current) {
        setComparing(false);
        setCandidate({ uri: file.uri, bytes });
      }
    } catch (error) {
      if (live.current) setMessage(error instanceof RoomLocalPngError ? error.message : "无法读取这张图片，请重新导出后再试。");
    } finally {
      pickingNow.current = false;
      if (live.current) setPicking(false);
    }
  }

  async function update(action: Parameters<typeof controller.change>[1], success: string) {
    const ok = await controller.change(slot, action);
    if (!live.current) return;
    if (ok) {
      setCandidate(undefined);
      setComparing(false);
    }
    setMessage(ok ? success : "保存失败，原有布置仍保留。");
  }

  const currentArtwork = controller.installedUris;
  const draftUri = candidate?.uri ?? controller.uris?.[slot];
  const preview = draftUri ? { ...currentArtwork, [slot]: draftUri } : currentArtwork;
  const canApply = !!candidate || (!!draftUri && draftUri !== currentArtwork?.[slot]);

  return <BottomSheet settled visible title="素材试放" onClose={onClose}>
    <View style={styles.content}>
      <Text style={{ color: ui.muted }}>素材保存在当前设备，应用后仅改变当前家机的小家。</Text>
      {controller.loading ? <DewdropLoader size="sm" accessibilityLabel="正在读取试放记录" /> :
        <DraftPreview draft={{ ...decor, rug: true }}
          artwork={comparing ? currentArtwork : preview} />}
      <View style={styles.buttons}>
        {ROOM_LOCAL_SLOTS.map(item => <CommunityButton key={item} label={LABELS[item]} selected={item === slot}
          disabled={busy} onPress={() => { setSlot(item); setCandidate(undefined); setComparing(false); setMessage(""); }} />)}
      </View>
      <Text style={{ color: ui.muted }}>{slot === "slot_window" ? "440 × 274" : "460 × 346"} · 透明 PNG</Text>
      {slot === "slot_rug" && !decor.rug && <Text style={{ color: ui.muted }}>
        当前布置隐藏了地毯。应用素材后可在「布置小家」打开地毯。
      </Text>}
      <View style={styles.buttons}>
        {canApply && <CommunityButton
          label={comparing ? "返回试放效果" : "对比当前布置"} disabled={busy}
          onPress={() => setComparing(value => !value)} />}
        <CommunityButton label={picking ? "正在读取…" : "选择 PNG"} disabled={busy || controller.loading || controller.readError}
          onPress={() => void pick()} />
        {!!controller.index?.[slot] && <CommunityButton label="移除试放记录" disabled={busy}
          onPress={() => void update({ kind: "remove-draft" }, "已移除试放记录。")} />}
        {!!candidate && <CommunityButton label="保存试放" disabled={busy}
          onPress={() => void update({ kind: "save", bytes: candidate.bytes }, "已保存试放记录。")} />}
        {canApply && <CommunityButton label="应用到小家" primary disabled={busy || comparing}
          onPress={() => void update(candidate ? { kind: "install", bytes: candidate.bytes } : { kind: "apply-saved" },
            "已应用到当前小家。")} />}
        {!!controller.installed?.[slot] && <CommunityButton label="恢复内置素材" disabled={busy}
          onPress={() => void update({ kind: "restore" }, "已恢复内置素材。")} />}
      </View>
      {controller.readError && <Text accessibilityRole="alert" style={{ color: ui.ink }}>素材记录无法读取，当前使用内置素材。</Text>}
      {!!message && <Text accessibilityLiveRegion="polite" style={{ color: ui.ink }}>{message}</Text>}
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  content: { gap: SPACING.gridGap },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.concentricPadding },
});
