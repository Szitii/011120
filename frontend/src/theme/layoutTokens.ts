/**
 * Companion World — Fixed Structural Layout Tokens
 * 换肤时保持不变的骨架规范，严格遵循同心圆角阶梯 (R_outer = R_inner + padding)。
 */

export const RADIUS = {
  /** 外层主卡片圆角 */
  cardOuter: 24,
  /** 内嵌媒体/子卡片圆角 (cardOuter - 8px padding = 16) */
  cardInner: 16,
  /** 按钮、输入框、弹出项等控件圆角 */
  control: 12,
  /** 微小徽标、缩略图圆角 */
  micro: 8,
  /** 胶囊、标签、悬浮 Tab 圆角 */
  chip: 999,
  /** 兼容现有业务引用 */
  bubble: 20,
  bubbleTail: 6,
  pill: 999,
  roomFrame: 24,
} as const;

export const SPACING = {
  /** 全站水平安全边距 */
  screenInset: 16,
  /** 双列网格间距 */
  gridGap: 12,
  /** 区块垂直间距 */
  sectionGap: 20,
  /** 外卡片到内卡片的标准内边距 (24 - 16 = 8) */
  concentricPadding: 8,
} as const;

export const CHROME = {
  screenInset: SPACING.screenInset,
  gridGap: SPACING.gridGap,
  sectionGap: SPACING.sectionGap,
  floatingDockBottom: 12,
  scrollBottomClearance: 96,
} as const;


export const SOFT_SURFACE_SHADOW = {
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 1,
} as const;
