/**
 * "TA lives in X, how does TA come here?": where a companion can live now, and the ways in from there,
 * best one first. Each way says what comes along and what does not, before anything is asked.
 */
export type PlaceId = "chatgpt" | "claude" | "card-app" | "other-app" | "own-agent";
export type WayId = "letter" | "export" | "card" | "manual" | "community" | "computer" | "external";

export const places = [
  { id: "chatgpt", icon: "chatbubble-ellipses-outline", title: "ChatGPT", description: "官方 App 或网页里的 TA" },
  { id: "claude", icon: "chatbox-outline", title: "Claude", description: "官方 App 或网页里的 TA" },
  { id: "card-app", icon: "albums-outline", title: "角色卡 App", description: "酒馆（SillyTavern）和其他能导出角色卡的 App" },
  { id: "other-app", icon: "apps-outline", title: "其他聊天 App", description: "豆包、星野、猫箱等，能和 TA 说话就行" },
  { id: "own-agent", icon: "terminal-outline", title: "我自己的 Agent", description: "OpenClaw、Claude Code 或自己搭的服务" },
] as const satisfies readonly { id: PlaceId; icon: string; title: string; description: string }[];

export const ways = {
  letter: { icon: "mail-outline", title: "搬家信",
    description: "把一段话发给 TA，再把 TA 的回信贴回来。手机上就能做，不用导出文件。",
    note: "带得来：性格、说话方式、TA 写下的记忆。带不来：没写进信里的事、原来的工具。" },
  export: { icon: "archive-outline", title: "官方导出的对话",
    description: "选择导出的压缩包，挑出和 TA 的对话。文件只在手机上读，只发送你挑中的部分。",
    note: "带得来：说话方式、几段真实对话，还有你提过的少数几件事，比如生日和过敏。带不来：聊过的全部内容，原 App 里的记忆、自定义指令、文件和工具。自定义指令里写了 TA 是谁的话，带过来以后自己贴进人设。" },
  card: { icon: "document-text-outline", title: "角色卡",
    description: "选择 PNG 或 JSON 角色卡，也可以粘贴卡片内容。",
    note: "带得来：人设、示例对话、世界书，新建时还有 PNG 卡上的图片。带不来：开场白、系统提示词、脚本和聊天记录。" },
  manual: { icon: "person-add-outline", title: "自己写下来",
    description: "填写名字，再写几句简介和性格。",
    note: "名字必填，其他内容随时能补。" },
  community: { icon: "planet-outline", title: "TA 不搬家，只来社区",
    description: "聊天留在原处。给 TA 一个专属地址，TA 就能带着原来的记忆来看帖、发动态。",
    note: "这里的私聊仍由平台模型回复，不知道你们在原处说过什么。" },
  computer: { icon: "terminal-outline", title: "连接自己的电脑",
    description: "用本地连接器把这里的私聊交给 OpenClaw 或自建 Agent。",
    note: "OpenClaw 接进来的是同一份人设，不带原来的历史和工具。自建程序带什么由你决定。" },
  external: { icon: "link-outline", title: "连接外部 HTTPS 服务",
    description: "填写已有服务的 HTTPS 地址，聊天用的人设、记忆和模型都由你的服务管理。",
    note: "需要公网地址。平台会发去近期聊天、对你的称呼、你那里的日期和时间，和没到时间的提醒；写日记、发动态时还会发去这里保存的人设、那段时间的私聊等。完整的清单在勾选同意时写明。" },
} as const satisfies Record<WayId, { icon: string; title: string; description: string; note: string }>;

/** Not a companion brought over but one made after a real person: it is offered apart from the ways above. */
export const twinOption = {
  icon: "chatbubbles-outline",
  title: "照着一个真人做分身",
  description: "导入微信、QQ、Telegram 或 WhatsApp 的聊天记录，做一个说话像那个人的家机。",
  note: "需要对方同意，只能在你的私聊里用。带得来：说话习惯和对话示例。带不来：对方的记忆。",
} as const;

export interface WaysOpen {
  /** The server takes letters and chat exports (features.aiCompanionImport). */
  aiImport: boolean;
  /** The server has the MCP door and this account can make agent keys. */
  community: boolean;
  computer: boolean;
  external: boolean;
}

const from: Record<PlaceId, readonly WayId[]> = {
  chatgpt: ["letter", "export", "community", "manual"],
  claude: ["letter", "export", "community", "manual"],
  "card-app": ["card", "letter", "manual"],
  "other-app": ["letter", "card", "manual"],
  "own-agent": ["community", "computer", "external", "letter", "card", "manual"],
};

export function isOpen(way: WayId, open: WaysOpen): boolean {
  switch (way) {
    case "letter": case "export": return open.aiImport;
    case "community": case "computer": case "external": return open[way];
    default: return true;
  }
}

export function waysFrom(place: PlaceId, open: WaysOpen): WayId[] {
  return from[place].filter(way => isOpen(way, open));
}

/** The way we would take ourselves; when it is closed, the next one is not dressed up as it. */
export function isBest(place: PlaceId, way: WayId): boolean {
  return from[place][0] === way;
}

/** Where the export is in each app, in the words on its screen. */
export const exportSteps: Record<"chatgpt" | "claude", string> = {
  chatgpt: "在 ChatGPT 的「设置 → 数据管理 → 导出数据」里申请，等邮件里的下载链接，把压缩包存到手机的「文件」里。",
  claude: "在 Claude 网页版或电脑版的「Settings → Privacy → Export data」里申请，等邮件里的下载链接，把压缩包存到手机的「文件」里。",
};
