export type CapsuleIconPlacement = "leadingIcon" | "trailingChevron" | "balanced";

/**
 * 非对称光学内边距补偿：
 * - 左侧图标 + 文字：paddingLeft 收紧 3px，补偿图标留白使视觉重心居中
 * - 文字 + 右侧箭头：paddingRight 收紧 3px
 */
export function opticalCapsulePadding(
  placement: CapsuleIconPlacement = "balanced",
  baseHorizontal = 14,
): { paddingLeft: number; paddingRight: number } {
  if (placement === "leadingIcon") {
    return { paddingLeft: Math.max(4, baseHorizontal - 3), paddingRight: baseHorizontal };
  }
  if (placement === "trailingChevron") {
    return { paddingLeft: baseHorizontal, paddingRight: Math.max(4, baseHorizontal - 3) };
  }
  return { paddingLeft: baseHorizontal, paddingRight: baseHorizontal };
}
