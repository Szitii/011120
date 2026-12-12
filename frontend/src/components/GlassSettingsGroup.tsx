import { opticalIcon } from "./optical-icon";
import { Children, type ComponentProps, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "./TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";

export function GlassSettingsGroup({ title, children }: { title?: string; children: ReactNode }) {
  const s = useThemedStyles(createStyles);
  const rows = Children.toArray(children);
  if (!rows.length) return null;
  return <View style={s.group}>
    {!!title && <Text accessibilityRole="header" style={s.heading}>{title}</Text>}
    <View style={s.surface}>
      <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
      {rows.map((row, index) => <View key={(row && typeof row === "object" && "key" in row ? row.key : null) ?? index}
        style={index > 0 && s.divider}>{row}</View>)}
    </View>
  </View>;
}

export function GlassSettingsRow({ label, icon, detail, subtitle, onPress, danger, selected, disabled, children }: {
  label: string;
  icon?: ComponentProps<typeof Ionicons>["name"];
  detail?: string;
  subtitle?: string;
  onPress?: () => void;
  danger?: boolean;
  selected?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const copy = <>
    {icon && <Ionicons size={18} name={icon} color={danger ? ui.danger : ui.secondaryIcon} />}
    <View style={s.copy}>
      <Text numberOfLines={1} style={[s.label, danger && s.danger]}>{label}</Text>
      {!!subtitle && <Text numberOfLines={1} style={s.subtitle}>{subtitle}</Text>}
    </View>
    {!!detail && <Text numberOfLines={1} style={s.detail}>{detail}</Text>}
    {selected ? <Ionicons size={17} name="checkmark" color={ui.accentInk} />
      : onPress && selected === undefined && !danger && <Ionicons size={15} name="chevron-forward" style={opticalIcon("chevron-forward", 15)} color={ui.secondaryIcon} />}
    {children}
  </>;
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled}
      style={({ pressed }) => [s.row, selected && s.selected, pressed && s.pressed]} onPress={onPress}>{copy}</Pressable>
    : <View style={s.row}>{copy}</View>;
}

export function GlassHeaderAction({ label, icon, onPress, disabled }: {
  label: string;
  icon?: ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
  disabled?: boolean;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} haptic="selection"
    onPress={onPress} disabled={disabled} style={[s.headerAction, disabled && s.pressed]} contentStyle={s.headerContent}>
    <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
    {icon ? <Ionicons name={icon} size={20} color={ui.accentInk} /> : <Text style={s.actionText}>{label}</Text>}
  </PressableScale>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  group: { gap: SPACING.concentricPadding },
  heading: { fontSize: 12, color: ui.muted, fontWeight: "600", marginHorizontal: SPACING.concentricPadding },
  surface: { borderRadius: RADIUS.cardInner, overflow: "hidden" },
  divider: { borderTopWidth: 0.5, borderColor: ui.line },
  row: { minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: SPACING.gridGap, gap: SPACING.concentricPadding },
  copy: { flex: 1, gap: 4, paddingVertical: SPACING.concentricPadding },
  label: { color: ui.ink, fontSize: 14, fontWeight: "600" },
  danger: { color: ui.danger },
  subtitle: { color: ui.muted, fontSize: 12 },
  detail: { color: ui.muted, fontSize: 12, maxWidth: "42%", flexShrink: 1 },
  selected: { backgroundColor: ui.accentWash },
  pressed: { opacity: 0.72 },
  headerAction: { minWidth: 44, height: 44, borderRadius: RADIUS.pill },
  headerContent: { flex: 1, paddingHorizontal: SPACING.gridGap, justifyContent: "center", alignItems: "center" },
  actionText: { color: ui.accentInk, fontSize: 13, fontWeight: "600" },
});
