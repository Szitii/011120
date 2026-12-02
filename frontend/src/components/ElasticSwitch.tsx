import { Animated, Pressable, StyleSheet, View } from "react-native";
import { RADIUS } from "../theme/layoutTokens";
import { useElasticMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";

const TRACK_WIDTH = 44;
const TRACK_HEIGHT = 26;
const EDGE_INSET = 3;
const THUMB_SIZE = TRACK_HEIGHT - EDGE_INSET * 2;

export function ElasticSwitch({ value, onValueChange, disabled = false, accessibilityLabel }: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel: string;
}) {
  const { ui } = useSkin();
  const { position, stretch } = useElasticMotion(value ? 1 : 0, "snappy");
  const opacity = position.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: "clamp" });
  const translateX = position.interpolate({
    inputRange: [0, 1],
    outputRange: [0, TRACK_WIDTH - THUMB_SIZE - EDGE_INSET * 2],
    extrapolate: "clamp",
  });

  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }} disabled={disabled}
      onPress={() => {
        hapticImpactLight();
        onValueChange(!value);
      }}
      style={[styles.hitArea, disabled && styles.disabled]}>
      <View pointerEvents="none" style={[styles.track, { backgroundColor: ui.line }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: ui.accent, opacity }]} />
        <Animated.View style={[styles.thumb, {
          backgroundColor: ui.onDark, transform: [{ translateX }, { scaleX: stretch }],
        }]}>
          <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: ui.onAccent, opacity }]} />
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hitArea: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center", flexShrink: 0 },
  disabled: { opacity: 0.5 },
  track: { width: TRACK_WIDTH, height: TRACK_HEIGHT, borderRadius: RADIUS.chip, overflow: "hidden" },
  thumb: {
    position: "absolute", top: EDGE_INSET, left: EDGE_INSET, width: THUMB_SIZE, height: THUMB_SIZE,
    borderRadius: RADIUS.chip, overflow: "hidden",
  },
});
