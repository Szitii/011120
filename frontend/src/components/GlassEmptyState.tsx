import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { DewdropLoader } from "./DewdropLoader";
import { opticalCapsulePadding } from "./OpticalCapsule";
import { hapticImpactLight } from "../utils/haptics";

/**
 * 全站统一空态与异常态组件：
 * - 极轻磨砂玻璃圆形徽章（0.5px 银白高光描边 + 极简线性图标）
 * - 克制短文案
 * - 可选行动玻璃胶囊按钮（支持 retrying 状态切换为迷你 DewdropLoader）
 */
export function GlassEmptyState({
  icon = "sparkles-outline",
  title,
  subtitle,
  actionLabel,
  actionIcon,
  onAction,
  retrying = false,
  secondaryActionLabel,
  onSecondaryAction,
  compact = false,
  style,
}: {
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  subtitle?: string;
  actionLabel?: string;
  actionIcon?: React.ComponentProps<typeof Ionicons>["name"] | null;
  onAction?: () => void;
  retrying?: boolean;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { skin, ui } = useSkin();
  const silverRim = skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.86)";
  const badgeIcon = icon === "sparkles-outline" ? "water-outline" : icon;

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact, style]}>
      <View style={[styles.badge, { borderColor: silverRim }]}>
        <LiquidGlassSurface glass variant="capsule" borderRadius={24} style={StyleSheet.absoluteFill} />
        <Ionicons name={badgeIcon} size={21} color={ui.accentInk} />
      </View>

      <Text style={[styles.title, { color: ui.ink }]}>{title}</Text>
      {subtitle ? <Text style={[styles.subtitle, { color: ui.muted }]}>{subtitle}</Text> : null}

      {(actionLabel && onAction) || (secondaryActionLabel && onSecondaryAction) ? (
        <View style={styles.actionsRow}>
          {actionLabel && onAction ? (
            <PressableScale
              variant="capsule"
              haptic="none"
              disabled={retrying}
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
              onPress={() => {
                hapticImpactLight();
                onAction();
              }}
              style={[styles.actionPill, { borderColor: silverRim }]}
              contentStyle={[styles.actionPillInner, opticalCapsulePadding(actionIcon === null ? "balanced" : "leadingIcon", 16)]}
            >
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              {retrying ? (
                <DewdropLoader size="sm" />
              ) : (
                <>
                  {actionIcon !== null && (
                    <Ionicons name={actionIcon ?? "refresh-outline"} size={14} color={ui.accentInk} />
                  )}
                  <Text style={[styles.actionText, { color: ui.ink }]}>{actionLabel}</Text>
                </>
              )}
            </PressableScale>
          ) : null}

          {secondaryActionLabel && onSecondaryAction ? (
            <PressableScale
              variant="capsule"
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel={secondaryActionLabel}
              onPress={onSecondaryAction}
              style={[styles.actionPill, { borderColor: silverRim }]}
              contentStyle={[styles.actionPillInner, { paddingHorizontal: 16 }]}
            >
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Text style={[styles.actionText, { color: ui.muted }]}>{secondaryActionLabel}</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 34,
    paddingHorizontal: 22,
    gap: 10,
  },
  wrapCompact: {
    paddingVertical: 22,
  },
  badge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 0.5,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    marginBottom: 2,
  },
  title: {
    fontSize: 14.5,
    fontWeight: "600",
    textAlign: "center",
    lineHeight: 21,
  },
  subtitle: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
    maxWidth: 280,
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 4,
  },
  actionPill: {
    minHeight: 40,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  actionPillInner: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  actionText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
});
