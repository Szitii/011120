import type { TextStyle } from "react-native";

/**
 * Companion World — Typography Hierarchy Tokens
 * 5 档字号阶梯（display / title / body / caption / micro），接入 SkinProvider 的 1× / 1.15× / 1.3× 缩放。
 * 衬线体仅限定用于日记日期与轻杂志感标题。
 */

export const SERIF_FONT_FAMILY = "Georgia";

export const TYPOGRAPHY = {
  display: {
    fontSize: 26,
    lineHeight: 34,
    fontWeight: "700",
    letterSpacing: -0.4,
  },
  title: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: "400",
  },
  caption: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  micro: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "600",
  },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof TYPOGRAPHY;

/** 仅限日记日期与轻杂志感标题使用衬线体 */
export const EDITORIAL_TYPOGRAPHY = {
  diaryDate: {
    ...TYPOGRAPHY.caption,
    fontFamily: SERIF_FONT_FAMILY,
    letterSpacing: 0.4,
  },
  diaryBody: { ...TYPOGRAPHY.body, fontSize: 16, lineHeight: 30 },
  magazineTitle: {
    ...TYPOGRAPHY.display,
    fontFamily: SERIF_FONT_FAMILY,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
} as const satisfies Record<string, TextStyle>;

export function scaleTextStyle<T extends TextStyle>(style: T, scale: number): T {
  if (scale === 1 || typeof style.fontSize !== "number") return style;
  return {
    ...style,
    fontSize: style.fontSize * scale,
    ...(typeof style.lineHeight === "number" ? { lineHeight: style.lineHeight * scale } : {}),
  };
}
