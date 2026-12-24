import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Modal } from "./AppModal";
import { Pressable } from "./TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";

export interface GlassPopoverItem {
  key: string;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export function GlassPopover({
  visible,
  onClose,
  items,
  anchorStyle,
}: {
  visible: boolean;
  onClose: () => void;
  items: readonly GlassPopoverItem[];
  anchorStyle?: StyleProp<ViewStyle>;
}) {
  const { ui, typography } = useSkin();
  const reducedMotion = useReducedMotion();
  const [rendered, setRendered] = useState(visible);
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    if (visible) {
      setRendered(true);
      progress.setValue(0);
      animateWithMotion(progress, 1, "snappy", reducedMotion).start();
    } else if (rendered) {
      animateWithMotion(progress, 0, "snappy", true).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
  }, [visible, rendered, progress, reducedMotion]);

  if (!rendered) return null;

  const scale = reducedMotion ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] });
  const translateY = reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] });

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={onClose}>
      <View style={styles.overlay} accessibilityViewIsModal>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        <Animated.View
          style={[
            styles.anchorDefault,
            anchorStyle,
            { opacity: progress, transform: [{ translateY }, { scale }] },
          ]}
        >
          <LiquidGlassSurface glass variant="popover" borderRadius={RADIUS.cardInner} style={styles.card}>
            {items.map((item, idx) => {
              const color = item.destructive ? ui.danger : ui.ink;
              return (
                <PressableScale
                  key={item.key}
                  haptic="selection"
                  disabled={item.disabled}
                  accessibilityRole="menuitem"
                  accessibilityLabel={item.label}
                  onPress={() => {
                    onClose();
                    item.onPress();
                  }}
                  style={[
                    styles.item,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
                    item.disabled && styles.disabled,
                  ]}
                  contentStyle={styles.itemInner}
                >
                  {item.icon ? <Ionicons name={item.icon} size={18} color={color} /> : null}
                  <Text style={[typography.body, styles.label, { color }]} numberOfLines={1}>
                    {item.label}
                  </Text>
                </PressableScale>
              );
            })}
          </LiquidGlassSurface>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  anchorDefault: {
    position: "absolute",
    top: 64,
    right: 16,
    minWidth: 184,
    maxWidth: 260,
  },
  card: {
    paddingVertical: 4,
  },
  item: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  itemInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  label: {
    fontWeight: "500",
    flexShrink: 1,
  },
  disabled: {
    opacity: 0.4,
  },
});
