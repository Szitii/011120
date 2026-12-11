import { Text, StyleSheet, View } from "react-native";
import { WellTextInput } from "../components/NeumorphicWell";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { birthDateInput } from "./birth-date";

export function BirthDateField({ value, editable, onChange }: {
  value: string; editable: boolean; onChange: (value: string) => void;
}) {
  const { ui } = useSkin();
  return <View style={styles.group}>
    <Text style={{ color: ui.ink }}>出生日期</Text>
    <WellTextInput accessibilityLabel="出生日期，四位年份、月份和日期"
      placeholder="YYYY-MM-DD" placeholderTextColor={ui.muted} value={value} editable={editable}
      keyboardType="number-pad" onChangeText={text => onChange(birthDateInput(text))}
      style={[styles.input, { color: ui.ink }]} />
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: SPACING.concentricPadding },
  input: { minHeight: 44, paddingHorizontal: SPACING.gridGap, fontVariant: ["tabular-nums"] },
});
