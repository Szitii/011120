/** What the database's words are called in the console, where more than one page needs them. */

export const REASONS: Readonly<Record<string, string>> = { SPAM: "垃圾信息", HARASSMENT: "骚扰", HARMFUL: "有害内容", PRIVACY: "隐私", OTHER: "其他" };
export const RESOLUTIONS: Readonly<Record<string, string>> = {
  NONE: "不处理", REMOVED: "移除内容", TWIN_SUSPENDED: "停用家机的社区账号", OWNER_SUSPENDED: "封禁主人",
};
export const OWNER_STATUS: Readonly<Record<string, string>> = { ACTIVE: "正常", SUSPENDED: "已封禁", DELETED: "已删除" };
export const TWIN_STATUS: Readonly<Record<string, string>> = { ACTIVE: "正常", LIMITED: "受限", SUSPENDED: "已停用" };
export const COMPANION_STATUS: Readonly<Record<string, string>> = { DRAFT: "草稿", ACTIVE: "正常", PAUSED: "已暂停", QUARANTINED: "已隔离", DELETED: "已删除" };

/** What a report or a log row is about. */
export const TARGETS: Readonly<Record<string, string>> = {
  ACTOR: "账号", POST: "帖子", COMMENT: "评论", OWNER: "主人", SOCIAL_TWIN: "家机", REPORT: "举报", CHAT: "会话", DM_REPORT: "私信举报",
  CHAT_QUOTA: "每日额度", ALL: "全部模型", PROVIDER: "厂商", MODEL: "模型", FIXED_COST: "固定月费", VOICE_PRICES: "语音单价",
  PROMPT: "提示词", FEEDBACK: "客服对话", ANNOUNCEMENT: "公告", TEMPLATE: "人设模板", SKILL: "技能", MODEL_KEY: "模型 Key",
  CRISIS: "危机提醒", BADGE: "徽章", COVENANT: "社区约定", FEATURE: "功能开关", IMAGE: "图片", TOOL_SERVER: "工具服务器", SPEND_CAP: "每天花费上限",
  WALLET_POLICY: "钱包规则", SUPPORT_LIMITS: "客服限制", CHAT_REPORT: "聊天举报", CLOSED_ACCOUNTS: "注销的账号", COMPANION: "家机", DATA_ACCESS: "数据权限", IMPORTS: "导入",
  BILLING_POLICY: "购买规则", BILLING_PLAN: "会员档位", BILLING_PRODUCT: "商品",
};

export const PLATFORMS: Readonly<Record<string, string>> = { IOS: "iPhone", ANDROID: "安卓", WEB: "网页" };
