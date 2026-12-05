import { Platform } from "react-native";
import * as Haptics from "expo-haptics";

/**
 * Companion World — Unified Taptic Engine / Haptics Feedback
 * 接入 expo-haptics：
 * - selection：切换 Tab / 身份 / 筛选 / 书架滑动（轻刻度）
 * - impactLight：点赞 / 开关 / 提交确认（轻撞击）
 * - soft：抽屉吸顶 / 大图与边缘回弹（柔和吸附）
 * Web 端安全空实现，真机受限状态静默降级不抛异常。
 */

/** 切换 Tab、身份、筛选标签与书架滑动 */
export function hapticSelection(): void {
  if (Platform.OS === "web") return;
  void Haptics.selectionAsync().catch(() => undefined);
}

/** 点赞、开关、提交确认 */
export function hapticImpactLight(): void {
  if (Platform.OS === "web") return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
}

/** 长按消息气泡与操作菜单触发 */
export function hapticImpactMedium(): void {
  if (Platform.OS === "web") return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
}

/** 抽屉吸顶、大图回弹与手势取消 */
export function hapticSoft(): void {
  if (Platform.OS === "web") return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => undefined);
}

export const haptics = {
  selection: hapticSelection,
  impactLight: hapticImpactLight,
  impactMedium: hapticImpactMedium,
  soft: hapticSoft,
} as const;
