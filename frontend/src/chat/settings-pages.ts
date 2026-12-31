/** The pages under 聊天设置, with their titles. */
export const SETTINGS_PAGES = {
  appearance: "气泡皮肤与聊天背景",
  title: "你的称呼",
  persona: "人设与示例对话",
  proactive: "主动找你",
  usage: "自动活动与用量",
  credits: "积分明细",
  memory: "记忆管理",
  world: "世界书",
  skills: "技能",
  reminders: "提醒事项",
  voice: "家机声音",
  advanced: "高级设置",
  connection: "家机连接方式",
  rules: "正则替换",
  secret: "私密暗号",
  agent: "Agent 接入与权限",
} as const;
export type SettingsPage = keyof typeof SETTINGS_PAGES;

/**
 * Where Back leads from a page: another page, "list" for the list of them, or "out". `opened`: the page the whole
 * thing was opened for, which leads out and not to a list nobody has seen.
 */
export function backFrom(page: SettingsPage | undefined, opened: SettingsPage | undefined): SettingsPage | "list" | "out" {
  if (page === "credits") return "usage";
  if ((page === "connection" && opened !== "connection") || page === "rules" || page === "secret" || page === "agent") return "advanced";
  return page && !opened ? "list" : "out";
}
