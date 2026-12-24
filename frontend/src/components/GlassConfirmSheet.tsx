import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { BottomSheet } from "./BottomSheet";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { DewdropLoader } from "./DewdropLoader";

/**
 * 统一液态玻璃二次确认弹窗：
 * - 基于 BottomSheet（顶部 Grabber 下拉 + 右上角圆形 ×）
 * - 底部双胶囊按钮（左：取消，右：确认；危险操作使用极低饱和灰红安全警示）
 */
export function GlassConfirmSheet({
  visible,
  title,
  message,
  children,
  confirmLabel = "确认",
  cancelLabel = "取消",
  discardLabel,
  danger = false,
  busy = false,
  onConfirm,
  onDiscard,
  onClose,
  onDismiss,
  onShow,
}: {
  visible: boolean;
  title: string;
  message: string;
  /** A choice that belongs to the question, under the message. */
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  discardLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onDiscard?: () => void;
  onClose: () => void;
  onDismiss?: () => void;
  onShow?: () => void;
}) {
  const { skin, ui } = useSkin();
  const silverRim = skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.86)";
  const dangerTint = skin.isDark ? "rgba(196, 108, 120, 0.22)" : "rgba(176, 86, 98, 0.12)";
  const dangerRim = skin.isDark ? "rgba(232, 148, 158, 0.36)" : "rgba(176, 86, 98, 0.30)";
  const dangerInk = skin.isDark ? "#E6A5AE" : "#9E4F5B";

  return (
    <BottomSheet
      glass
      visible={visible}
      onDismiss={onDismiss}
      onShow={onShow}
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      actions={
        <View style={styles.footerRow}>
          <PressableScale
            variant="capsule"
            haptic="selection"
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={cancelLabel}
            onPress={onClose}
            style={[styles.pill, { borderColor: silverRim }]}
            contentStyle={styles.pillInner}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Text style={[styles.label, { color: ui.ink }]}>{cancelLabel}</Text>
          </PressableScale>

          {discardLabel && onDiscard && (
            <PressableScale
              variant="capsule"
              haptic="impactLight"
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={discardLabel}
              onPress={onDiscard}
              style={[
                styles.pill,
                {
                  borderColor: dangerRim,
                  backgroundColor: dangerTint,
                },
              ]}
              contentStyle={styles.pillInner}
            >
              <Text style={[styles.label, { color: dangerInk }]}>{discardLabel}</Text>
            </PressableScale>
          )}

          <PressableScale
            variant="capsule"
            haptic="impactLight"
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={confirmLabel}
            onPress={onConfirm}
            style={[
              styles.pill,
              {
                borderColor: danger ? dangerRim : silverRim,
                backgroundColor: danger ? dangerTint : ui.primaryFill,
              },
            ]}
            contentStyle={styles.pillInner}
          >
            {!danger && (
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            )}
            {busy ? (
              <DewdropLoader size="sm" />
            ) : (
              <Text style={[styles.label, { color: danger ? dangerInk : ui.primaryInk }]}>
                {confirmLabel}
              </Text>
            )}
          </PressableScale>
        </View>
      }
    >
      <Text style={[styles.message, { color: ui.muted }]}>{message}</Text>
      {children}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  message: {
    fontSize: 14,
    lineHeight: 21,
    paddingBottom: 8,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  pill: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  pillInner: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  label: {
    fontSize: 14.5,
    fontWeight: "600",
  },
});
