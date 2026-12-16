import { forwardRef, type ComponentRef, type ReactNode } from "react";
import { StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { GLASS_MATERIAL } from "../theme/skinTokens";
import { useKeyboardSafeFormFocus } from "./KeyboardSafeFormView";
import { useSkin } from "../theme/SkinProvider";

const INNER_SHADOW_HEIGHT = 5;
const LOWER_EDGE_HEIGHT = 1;

export function NeumorphicWell({ children, style, borderRadius = RADIUS.control }: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
}) {
  const { skin } = useSkin();
  const material = GLASS_MATERIAL.well[skin.isDark ? "dark" : "light"];

  return (
    <View pointerEvents={children ? "auto" : "none"} style={style}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.inset, { borderRadius, backgroundColor: material.fill }]}>
        <LinearGradient colors={material.shadow} style={styles.innerShadow} />
        <LinearGradient colors={material.edge} style={styles.lowerEdge} />
      </View>
      {children}
    </View>
  );
}

export const WellTextInput = forwardRef<ComponentRef<typeof TextInput>, TextInputProps & {
  containerStyle?: StyleProp<ViewStyle>;
  borderRadius?: number;
}>(function WellTextInput({ containerStyle, borderRadius, style, onFocus, ...props }, ref) {
  const { ui } = useSkin();
  const reveal = useKeyboardSafeFormFocus();
  return (
    <NeumorphicWell style={containerStyle} borderRadius={borderRadius}>
      <TextInput ref={ref} placeholderTextColor={ui.placeholder} {...props} onFocus={event => { onFocus?.(event); reveal?.(); }} style={[styles.field, { color: ui.ink }, style, styles.input]} />
    </NeumorphicWell>
  );
});

const styles = StyleSheet.create({
  inset: { overflow: "hidden" },
  innerShadow: { position: "absolute", top: 0, left: 0, right: 0, height: INNER_SHADOW_HEIGHT },
  lowerEdge: { position: "absolute", bottom: 0, left: 0, right: 0, height: LOWER_EDGE_HEIGHT },
  field: { minHeight: 44, paddingHorizontal: SPACING.gridGap },
  input: { backgroundColor: "transparent", borderWidth: 0 },
});
