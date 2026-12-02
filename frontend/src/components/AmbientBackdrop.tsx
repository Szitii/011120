import { StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSkin } from "../theme/SkinProvider";
import { AMBIENT_STOPS, type AmbientColors } from "../theme/skinTokens";

export function AmbientBackdrop({ colors }: { colors?: AmbientColors }) {
  const { ui } = useSkin();
  return (
    <LinearGradient pointerEvents="none" colors={colors ?? ui.background} locations={AMBIENT_STOPS}
      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
  );
}
