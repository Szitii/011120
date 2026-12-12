import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps } from "react";
import { PressableScale } from "./PressableScale";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";

export type GlassAction = {
  key: string;
  label: string;
  icon: ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
  disabled?: boolean;
};

export function GlassActionGroups({ main, danger = [] }: { main: GlassAction[]; danger?: GlassAction[] }) {
  const { ui } = useSkin();
  return <View style={styles.groups}>
    {[{ rows: main, danger: false }, { rows: danger, danger: true }].filter(group => group.rows.length).map(group => (
      <View key={String(group.danger)} style={[styles.group, { borderColor: ui.line }]}>
        <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
        {group.rows.map((item, index) => {
          const tint = group.danger ? ui.danger : ui.ink;
          return <View key={item.key} style={index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: ui.line }}>
            <PressableScale accessibilityRole="button" disabled={item.disabled} onPress={item.onPress}
              contentStyle={styles.row}>
              <Ionicons name={item.icon} size={20} color={tint} />
              <Text style={[styles.label, { color: tint }]}>{item.label}</Text>
            </PressableScale>
          </View>;
        })}
      </View>
    ))}
  </View>;
}

const styles = StyleSheet.create({
  groups: { gap: 10 },
  group: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.cardInner, overflow: "hidden" },
  row: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 8, gap: 12, flexDirection: "row", alignItems: "center" },
  label: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
});
