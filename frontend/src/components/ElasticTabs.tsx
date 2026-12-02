import { useState, type ReactNode } from "react";
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";
import { useElasticMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

/** The children are equal-width tabs. Their selection remains owned by the caller. */
export function ElasticTabs({ index, count, gap = 0, children, style }: {
  index: number;
  count: number;
  gap?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { skin, ui } = useSkin();
  const [width, setWidth] = useState(0);
  const { position, stretch } = useElasticMotion(index, "smooth");
  const cellWidth = (width - gap * (count - 1)) / count;
  const last = Math.max(1, count - 1);
  const translateX = position.interpolate({
    inputRange: [0, last], outputRange: [0, last * (cellWidth + gap)], extrapolate: "clamp",
  });

  return (
    <View accessibilityRole="tablist" onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={[styles.row, { gap }, style]}>
      {cellWidth > 0 && count > 1 && (
        <Animated.View pointerEvents="none" style={[styles.indicator, {
          width: cellWidth,
          backgroundColor: skin.glass.activePillFill,
          shadowColor: ui.shadow,
          transform: [{ translateX }, { scaleX: stretch }],
        }]} />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row" },
  indicator: {
    ...SOFT_SURFACE_SHADOW,
    elevation: 0,
    position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: RADIUS.chip,
  },
});
