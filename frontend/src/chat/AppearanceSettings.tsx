import { StyleSheet, Text, View } from "react-native";
import { GlassSettingsGroup as Group } from "../components/GlassSettingsGroup";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { BUBBLE_SKINS, CHAT_BACKGROUNDS, type ChatThemePreference } from "../theme/chatThemes";
import { RADIUS } from "../theme/layoutTokens";
import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { createSettingsStyles } from "./settings-styles";

/** The bubbles and the background of this one chat, on this phone. */
export function AppearanceSettings({ theme, busy, onChange }: { theme: ChatThemePreference; busy: boolean; onChange: (patch: Partial<ChatThemePreference>) => void }) {
  const s = useThemedStyles(createSettingsStyles);
  return <Group><View style={s.padded}>
    <Text style={s.sectionTitle}>气泡皮肤</Text>
    <View style={s.options}>{BUBBLE_SKINS.map(item => <ThemeOption key={item.id} label={item.label} swatch={item.swatch} disabled={busy}
      selected={item.id === theme.bubbleSkin} onPress={() => onChange({ bubbleSkin: item.id })} />)}</View>
    <Text style={s.sectionTitle}>聊天背景</Text>
    <View style={s.options}>{CHAT_BACKGROUNDS.map(item => <ThemeOption key={item.id} label={item.label} swatch={item.swatch} disabled={busy}
      selected={item.id === theme.background} onPress={() => onChange({ background: item.id })} />)}</View>
  </View></Group>;
}

function ThemeOption({ label, swatch, selected, disabled, onPress }: {
  label: string; swatch: string; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  const s = useThemedStyles(createStyles);
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
    disabled={disabled} haptic="selection" onPress={onPress} variant="capsule" style={s.swatchWrap}
    contentStyle={[s.swatchOption, selected && s.swatchSelected]}>
    <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
    <View style={[s.swatchDot, { backgroundColor: swatch }]} />
    <Text style={s.swatchLabel}>{label}</Text>
  </PressableScale>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  swatchWrap: { borderRadius: RADIUS.pill, overflow: "hidden" },
  swatchOption: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10 },
  swatchSelected: { backgroundColor: ui.accentWash },
  swatchDot: { width: 10, height: 10, borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.highlight },
  swatchLabel: { color: ui.ink, fontSize: 13, fontWeight: "600" },
});
