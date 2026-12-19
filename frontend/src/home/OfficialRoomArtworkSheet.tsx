import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import { BottomSheet } from "../components/BottomSheet";
import { CommunityButton } from "../community/components";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { DraftPreview } from "./RoomLayoutSheet";
import { ROOM_LOCAL_SLOTS } from "./roomLocalArtwork";
import { OFFICIAL_ROOM_ART, type OfficialRoomArtwork } from "./roomOfficialArtwork";
import { ORIGINAL_DECOR, type RoomDecor } from "./roomLayout";
import type { useRoomLocalArtwork } from "./useRoomLocalArtwork";

export function OfficialRoomArtworkSheet({ id, decor = ORIGINAL_DECOR, controller, onClose }: {
  id: OfficialRoomArtwork; decor?: RoomDecor;
  controller: ReturnType<typeof useRoomLocalArtwork>; onClose: () => void;
}) {
  const { ui } = useSkin();
  const [comparing, setComparing] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const running = useRef(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const { title, sources } = OFFICIAL_ROOM_ART[id];
  const assets: Partial<Record<(typeof ROOM_LOCAL_SLOTS)[number], number>> = sources;

  async function apply() {
    if (running.current || controller.loading || controller.busy || controller.readError) return;
    running.current = true;
    setPending(true);
    setMessage("");
    try {
      const files = [];
      for (const slot of ROOM_LOCAL_SLOTS) {
        const source = assets[slot];
        if (source === undefined) continue;
        const asset = await Asset.fromModule(source).downloadAsync();
        if (!asset.localUri) throw new Error("asset unavailable");
        files.push({ slot, bytes: await new File(asset.localUri).bytes() });
      }
      if (!live.current) return;
      const ok = await controller.installPack(files);
      if (live.current) {
        if (ok) onClose();
        else setMessage("应用失败，当前小家的布置仍保留。");
      }
    } catch {
      if (live.current) setMessage("素材读取失败，请稍后重试。");
    } finally {
      running.current = false;
      if (live.current) setPending(false);
    }
  }

  return <BottomSheet settled visible title={title} onClose={onClose}>
    <View style={styles.content}>
      <Text style={{ color: ui.muted }}>官方免费素材 · 应用后保存在当前小家</Text>
      <DraftPreview draft={decor} artwork={comparing ? controller.installedUris : { ...controller.installedUris, ...assets }} />
      {!!assets.slot_rug && !decor.rug && <Text style={{ color: ui.muted }}>
        当前布置隐藏了地毯，可在应用后通过「布置小家」打开。
      </Text>}
      <View style={styles.buttons}>
        <CommunityButton label={comparing ? "返回试放效果" : "对比当前布置"} disabled={pending}
          onPress={() => setComparing(value => !value)} />
        <CommunityButton label={pending ? "正在应用…" : "免费应用到小家"} primary
          disabled={pending || comparing || controller.loading || controller.busy || controller.readError}
          onPress={() => void apply()} />
      </View>
      {controller.readError && <Text accessibilityRole="alert" style={{ color: ui.ink }}>素材记录无法读取，请重新进入小家。</Text>}
      {!!message && <Text accessibilityLiveRegion="polite" style={{ color: ui.ink }}>{message}</Text>}
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  content: { gap: SPACING.gridGap },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.concentricPadding },
});
