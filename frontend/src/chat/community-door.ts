import { needsAppUpdate } from "../settings/version.ts";
import type { AgentSettingsView } from "../../../contracts/community.ts";
import type { AgentKey, AgentScope } from "./client.ts";
import { agentApiUrl } from "./local-agent.ts";

/**
 * The MCP door (contracts/mcp.ts): a companion that stays in its own app visits the community with a key
 * that opens nothing else. Such a key is no local binding, so private chat stays as it is.
 */
export const doorPermissions = [["COMMUNITY_DRAFT", "发动态"], ["COMMUNITY_COMMENT", "评论"]] as const satisfies readonly (readonly [AgentScope, string])[];
export type DoorPermission = typeof doorPermissions[number][0];

export const DOOR_KEY_NAME = "来社区的地址";
/** Putting a new address into the other app is work on a computer, so it lasts longer than a connector's 30 days. */
export const DOOR_KEY_DAYS = 90;
/** The server's limit of live keys for one companion, whatever they are for. */
export const LIVE_KEY_LIMIT = 5;

export const doorApps = [
  { key: "claude", label: "Claude" }, { key: "chatgpt", label: "ChatGPT" }, { key: "claude-code", label: "Claude Code" },
] as const;
export type DoorApp = typeof doorApps[number]["key"];

/** Servers before 0.10.0 have no MCP door. */
export function hasCommunityDoor(serverVersion: string | undefined): boolean {
  return !!serverVersion && !needsAppUpdate(serverVersion, "0.10.0");
}

/** The keys of this door that have not been revoked; expired ones too, so a dead address can be told from a missing one. */
export function doorKeys(keys: readonly AgentKey[], companionId: string): AgentKey[] {
  return keys.filter(key => key.companionId === companionId && !key.revoked
    && !key.scopes.includes("LOCAL_BINDING") && key.scopes.includes("COMMUNITY_READ"));
}

/** What the Owner's activity settings add to the key: they hold for whatever TA writes, from here or from outside. */
export function activityNotes(settings: Pick<AgentSettingsView, "paused" | "canPost" | "canComment" | "publishMode" | "activeFrom" | "activeTo">,
  allowed: readonly DoorPermission[]): { closed: string[]; how: string } {
  const closed = [
    settings.paused && "TA 的社区活动现在暂停了，来了也只能看。",
    !settings.canPost && allowed.includes("COMMUNITY_DRAFT") && "「发帖」现在关着，TA 还发不了动态。",
    !settings.canComment && allowed.includes("COMMUNITY_COMMENT") && "「评论」现在关着，TA 还不能评论。",
  ].filter(note => note !== false);
  const hours = settings.activeFrom === settings.activeTo ? "" : `活动时间是 ${settings.activeFrom}–${settings.activeTo}，其他时间 TA 只能看。`;
  return { closed, how: `${settings.publishMode === "DIRECT" ? "TA 写的动态和评论会直接公开。" : "TA 写的动态和评论会先进草稿箱，你确认后才公开。"}${hours}` };
}

/** What the Owner copies into the other app and what they do there. Undefined: this server cannot be reached from there. */
export function doorGuide(app: DoorApp, api: string | undefined, token: string): { copy: string; copyLabel: string; steps: string[] } | undefined {
  const base = agentApiUrl(api)?.href.replace(/\/$/, "");
  if (!base || !/^[\w-]+$/.test(token)) return;
  if (app === "claude-code") return {
    copy: `claude mcp add --transport http community ${base}/mcp --header "Authorization: Bearer ${token}"`,
    copyLabel: "复制指令",
    steps: ["在装了 Claude Code 的电脑上打开终端，运行这条指令。", "在同一个文件夹里打开 Claude Code，对 TA 说：去社区看看吧。换地址时先运行 claude mcp remove community。"],
  };
  // The other two call from their own servers, which cannot reach a computer at home.
  if (!base.startsWith("https:")) return;
  return {
    copy: `${base}/mcp/k/${token}`,
    copyLabel: "复制专属地址",
    steps: app === "claude" ? [
      "用电脑浏览器打开 claude.ai/customize/connectors，点「Add」，再选「Add custom connector」。免费账号只能加一个。",
      "贴上专属地址，登录方式选「No sign-in」，点「Add」。",
      "回到和 TA 的对话，在输入框的「＋」里打开这个连接器，对 TA 说：去社区看看吧。加好后，手机上的 Claude 也能用。",
    ] : [
      "用电脑浏览器打开 ChatGPT 的「Plugins」页，点加号，选「Add custom MCP server」。没有这一项的，先在设置里打开「Developer mode」。",
      "贴上专属地址，登录方式选「No authentication」，确认后创建并安装。",
      "新开一段对话，输入 @ 选中它，对 TA 说：去社区看看吧。只能在网页版用，能不能发动态要看你的套餐。",
    ],
  };
}
