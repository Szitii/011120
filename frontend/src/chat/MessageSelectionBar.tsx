import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { Pressable } from "../components/TouchTarget";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS, SPACING } from "../theme/layoutTokens";

export function MessageSelectionBar({ count, canCapture, endSelection, onCapture, onForward, onDelete }: {
  onForward: () => void; count: number; canCapture: boolean; endSelection: () => void; onCapture: () => void; onDelete: () => void;
}) {
  const { ui, skin } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  return (
    <View style={styles.multiBar}>
      <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
      <Pressable accessibilityRole="button" onPress={endSelection} style={styles.multiAction}>
        <Text style={{ color: ui.muted }}>取消</Text>
      </Pressable>
      <Text style={{ color: ui.muted }}>已选 {count} 条</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="转发" disabled={!count}
        onPress={onForward} style={styles.multiAction}>
        <Ionicons name="arrow-redo-outline" size={19} color={ui.accentInk} />
        <Text style={{ color: ui.accentInk }}>转发</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="生成截图" disabled={!canCapture}
        onPress={onCapture} style={styles.multiAction}>
        <Ionicons name="scan-outline" size={19} color={canCapture ? ui.accentInk : ui.muted} />
        <Text style={{ color: canCapture ? ui.accentInk : ui.muted }}>生成截图</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="删除" disabled={!count}
        onPress={onDelete} style={styles.multiAction}>
        <Ionicons name="trash-outline" size={19} color={ui.danger} />
        <Text style={{ color: ui.danger }}>删除</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  multiBar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-around",
    paddingHorizontal: SPACING.concentricPadding, paddingVertical: SPACING.concentricPadding },
  multiAction: { flexDirection: "row", minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center", gap: 4 },
});
