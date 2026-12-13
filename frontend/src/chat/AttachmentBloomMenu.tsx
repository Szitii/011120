import { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { RADIUS } from "../theme/layoutTokens";
import { MOTION_SPRING, useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

export interface BloomActionItem {
  key: string;
  label: string;
  hint?: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  disabled?: boolean;
  onPress?: () => void;
}

/**
 * 底部 `+` 流体绽放菜单：
 * 各功能项以独立悬浮液态玻璃胶囊形态自按钮上方依次弹性绽放（staggered spring），
 * Reduce Motion 下直接显示。
 */
export function AttachmentBloomMenu({
  items,
  footnote,
}: {
  items: readonly BloomActionItem[];
  footnote?: string;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const native = Platform.OS !== "web";
  const anims = useRef(items.map(() => new Animated.Value(reducedMotion ? 1 : 0))).current;

  useEffect(() => {
    if (reducedMotion) {
      anims.forEach(a => a.setValue(1));
      return;
    }
    anims.forEach(a => a.setValue(0));
    const animations = anims.map((anim, index) =>
      Animated.sequence([
        Animated.delay(index * 45),
        Animated.spring(anim, { toValue: 1, ...MOTION_SPRING.snappy, useNativeDriver: native }),
      ]),
    );
    const parallel = Animated.parallel(animations);
    parallel.start();
    return () => parallel.stop();
  }, [anims, native, reducedMotion]);

  return (
    <View style={styles.container}>
      <View style={styles.pillRow}>
        {items.map((item, index) => {
          const anim = anims[index];
          const translateY = anim ? anim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) : 0;
          const scale = anim ? anim.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) : 1;
          const opacity = anim ?? 1;
          return (
            <Animated.View
              key={item.key}
              style={[styles.capsuleSlot, { opacity, transform: [{ translateY }, { scale }] }]}
            >
              <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={item.hint ? `${item.label}，${item.hint}` : item.label}
                accessibilityState={{ disabled: item.disabled }}
                disabled={item.disabled}
                onPress={item.onPress}
                style={[styles.capsuleWrap, item.disabled && styles.muted]}
                contentStyle={styles.capsuleInner}
              >
                <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                <Ionicons name={item.icon} size={17} color={ui.accentInk} />
                <Text style={[styles.label, { color: ui.ink }]}>{item.label}</Text>
                {item.hint ? <Text style={[styles.hint, { color: ui.muted }]}>{item.hint}</Text> : null}
              </PressableScale>
            </Animated.View>
          );
        })}
      </View>
      {footnote ? <Text style={[styles.footnote, { color: ui.muted }]}>{footnote}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
    paddingBottom: 2,
    backgroundColor: "transparent",
  },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    backgroundColor: "transparent",
  },
  capsuleSlot: {
    backgroundColor: "transparent",
  },
  capsuleWrap: {
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  capsuleInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  muted: {
    opacity: 0.55,
  },
  label: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  hint: {
    fontSize: 11,
  },
  footnote: {
    fontSize: 11,
    textAlign: "center",
  },
});
