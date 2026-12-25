import { opticalIcon } from "./optical-icon";
import React from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";

/**
 * 二级页面统一单行顶栏：
 * 左侧圆形水滴玻璃返回按钮 + 直接落在环境光渐变底布上的标题 + 右侧可选轻量操作胶囊。
 */
export function SubPageHeader({
  title,
  onBack,
  backLabel = "返回上一页",
  right,
  serifTitle = false,
  inset = true,
}: {
  title: string;
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  serifTitle?: boolean;
  /** `false` inside a page that has its margins already. */
  inset?: boolean;
}) {
  const { skin, ui, typography } = useSkin();
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 320;
  const ink = skin.id === "default" ? ui.ink : skin.colors.ink;
  const glassTint = skin.isDark ? "dark" : "light";

  return (
    <View style={[styles.row, !inset && styles.flush, compact && right != null && styles.stacked]}>
      <View style={[styles.leftGroup, compact && !!right && { flex: 0, minHeight: 44 }]}>
        {onBack && (
          <PressableScale
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            onPress={onBack}
            style={styles.backWrap}
            contentStyle={styles.backInner}
          >
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-back" size={19} style={opticalIcon("chevron-back", 19)} color={ink} />
          </PressableScale>
        )}
        <Text
          accessibilityRole="header"
          numberOfLines={compact ? 2 : 1}
          style={[serifTitle ? typography.magazineTitle : typography.display, styles.title, { color: ink }]}
        >
          {title}
        </Text>
      </View>
      {right ? <View style={styles.rightGroup}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    paddingHorizontal: CHROME.screenInset,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    backgroundColor: "transparent",
  },
  flush: { paddingHorizontal: 0 },
  stacked: { flexDirection: "column", alignItems: "stretch", gap: 4 },
  leftGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "transparent",
  },
  backWrap: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
  },
  backInner: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
  },
  title: {
    flexShrink: 1,
  },
  rightGroup: {
    justifyContent: "flex-end",
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "transparent",
  },
});
