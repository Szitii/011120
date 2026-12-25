import { opticalIcon } from "./optical-icon";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { PressableScale } from "./PressableScale";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";

/**
 * 按钮内嵌液态柔光进度条：
 * 点击异步操作（如导出数据、清除缓存）后，柔光自左向右注入，
 * 完成后平滑切换勾选图标并触发轻震反馈，取代生硬弹窗 loading。
 */
export function LiquidProgressButton({
  icon,
  label,
  busyLabel,
  doneLabel = "已完成",
  busy,
  done = false,
  disabled = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  busyLabel: string;
  doneLabel?: string;
  busy: boolean;
  done?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const [showDone, setShowDone] = useState(false);
  const wasBusy = useRef(false);

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (busy) {
      wasBusy.current = true;
      setShowDone(false);
      progress.setValue(0.06);
      if (!reducedMotion) {
        Animated.timing(progress, {
          toValue: 0.86,
          duration: 1100,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: native,
        }).start();
      } else {
        progress.setValue(0.6);
      }
      return;
    }
    if (wasBusy.current && done) {
      wasBusy.current = false;
      setShowDone(true);
      hapticImpactLight();
      Animated.timing(progress, {
        toValue: 1,
        duration: reducedMotion ? 80 : 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }).start();
      const timer = setTimeout(() => {
        setShowDone(false);
        progress.setValue(0);
      }, 1500);
      return () => clearTimeout(timer);
    }
    wasBusy.current = false;
    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      useNativeDriver: native,
    }).start();
  }, [busy, done, progress, reducedMotion]);

  return (
    <PressableScale
      haptic="selection"
      accessibilityRole="button"
      accessibilityLabel={busy ? busyLabel : showDone ? doneLabel : label}
      disabled={disabled || busy}
      onPress={onPress}
      style={styles.wrap}
      contentStyle={[styles.row, { backgroundColor: ui.white }]}
    >
      <Animated.View pointerEvents="none" style={[styles.fillTrack, { transform: [{ scaleX: progress }] }]}>
        <LinearGradient
          colors={[ui.accentWash, ui.accentWash, "rgba(255,255,255,0.22)"]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <View style={styles.left}>
        <View style={styles.iconWrap}>
          <Ionicons
            name={showDone ? "checkmark-circle" : icon}
            size={18}
            color={ui.secondaryIcon}
          />
        </View>
        <Text style={[styles.label, { color: ui.ink }]}>
          {busy ? busyLabel : showDone ? doneLabel : label}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={15} style={opticalIcon("chevron-forward", 15)} color={ui.secondaryIcon} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: RADIUS.cardOuter,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  row: {
    minHeight: 48,
    paddingHorizontal: SPACING.gridGap,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    position: "relative",
    overflow: "hidden",
  },
  fillTrack: {
    position: "absolute",
    left: 0,
    right: 0,
    transformOrigin: "left center",
    top: 0,
    bottom: 0,
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.concentricPadding,
  },
  iconWrap: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
  },
});
