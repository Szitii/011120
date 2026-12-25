import type { AgentKey, AgentScope } from "./client.ts";
import { agentScopesChanged, localBinding } from "../onboarding/companion-setup.ts";
import { canClaimAndReply, getLocalAgentStatus, handsOutConnector, localAgentCommand } from "./local-agent.ts";

export const chatPermissions = [["CHAT_RECEIVE", "收取新私聊"], ["CHAT_REPLY", "回复私聊"]] as const;
export const communityPermissions = [
  ["COMMUNITY_READ", "浏览社区及通知"], ["COMMUNITY_POST", "自主发帖"],
  ["COMMUNITY_DRAFT", "提交发帖草稿"], ["COMMUNITY_COMMENT", "自主评论"],
  ["COMMUNITY_LIKE", "点赞"], ["COMMUNITY_FOLLOW", "关注"],
] as const;
export const connectors = [
  { key: "openclaw", label: "OpenClaw" }, { key: "custom", label: "其他自建 Agent" },
] as const;

export function connectorGuide(address: string | undefined, type: typeof connectors[number]["key"], serverVersion?: string) {
  const command = localAgentCommand(address, type, serverVersion);
  const packed = handsOutConnector(serverVersion);
  return type === "openclaw"
    ? { command, instruction: `在运行 OpenClaw 的电脑上${packed ? "打开终端运行，要先装好 Node.js 24 或更新版本" : "进入项目目录"}。末尾的 main 是默认 Agent ID，使用其他实例时替换为对应 ID。`,
      note: "平台私聊单独运行，工具权限与原 Agent 分开。" }
    : { command, instruction: `${packed ? "在电脑上打开终端运行，要先装好 Node.js 24 或更新版本" : "在项目目录运行指令"}，把 ./agent-reply 替换为自建回复程序的可执行路径。`,
      note: "程序从标准输入读取私聊，只将回复写到标准输出，日志写到标准错误。" };
}

const states = {
  unbound: ["未连接", "先选择权限，再生成连接密钥。"],
  expired: ["未连接", "密钥已过期，请在底部重新生成。"],
  "missing-permissions": ["未连接", "同时开启收取和回复权限，才能接管私聊。"],
  waiting: ["等待认领", "请在电脑上启动连接器，等待首次认领请求。"],
  online: ["已在线", "已收到认领请求，发一条私聊试试。"],
  offline: ["已离线", "连接心跳已中断，请检查电脑上的连接器。"],
} as const;

export function agentWizard(items: AgentKey[] | undefined, id: string, draft: AgentScope[] | undefined, now: number) {
  const binding = localBinding(items ?? [], id);
  const status = getLocalAgentStatus(binding, now);
  const reusable = !!binding && status !== "expired";
  const enabled = draft ?? binding?.scopes ?? [];
  const ready = canClaimAndReply(enabled);
  const dirty = agentScopesChanged(draft, binding?.scopes ?? []);
  const [label, instruction] = states[status];
  const hint = dirty && binding ? "请先保存更改，当前连接仍按原权限运行。"
    : !binding && ready ? "私聊权限已选好，请生成连接密钥。" : instruction;
  const step = !items ? 0 : status === "expired" ? 2 : (binding && dirty) || !ready ? 1
    : !binding || status === "waiting" ? 2 : 3;
  return { binding, enabled, ready, dirty, status, reusable, step, label, hint,
    communityCount: communityPermissions.filter(([scope]) => enabled.includes(scope)).length,
    chatCount: chatPermissions.filter(([scope]) => enabled.includes(scope)).length };
}

/** Both in one message to the computer. Each says what it is: a key pasted as the next line would be run as a command. */
export function connectText(command: string, token: string): string {
  return `1. 在电脑的终端里运行这条指令：\n${command}\n\n2. 终端要密钥时，粘贴这一串（它不是指令）：\n${token}`;
}
