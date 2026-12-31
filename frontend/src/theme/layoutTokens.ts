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

/** 网页版：窗口到了 `from` 这么宽（平板、电脑），界面居中成 `width` 宽的一列；public/index.html 里写着同样两个数 */
export const WEB_FRAME = { from: 600, width: 430 } as const;

/**
 * 网页版的小家：窗口矮时房间缩小，下面的按钮不被底栏盖住。`aroundRoom` 是房间以外占的高度（顶部一行、下面两行按钮、底栏），
 * `aroundRoomAndChat` 只算到「聊天」那一行。房间窄过 `nameRoom`，顶上家机的名字就显示不出来，所以只为了露出「聊天」才更窄，最窄到 `minRoom`
 */
export const WEB_HOME = { aroundRoom: 256, aroundRoomAndChat: 192, nameRoom: 308, minRoom: 240 } as const;


export const SOFT_SURFACE_SHADOW = {
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 1,
} as const;
