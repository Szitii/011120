import type { AgentKey } from "./client.ts";

export const AGENT_HEARTBEAT_MAX_AGE = 100_000;
const HEARTBEAT_CLOCK_SKEW = 10_000;

export function canClaimAndReply(scopes: readonly string[]): boolean {
  return scopes.includes("CHAT_RECEIVE") && scopes.includes("CHAT_REPLY");
}

export function getLocalAgentStatus(binding: AgentKey | undefined, now: number) {
  if (!binding || binding.revoked) return "unbound";
  if (!binding.active || Date.parse(binding.expiresAt) <= now) return "expired";
  if (!canClaimAndReply(binding.scopes)) return "missing-permissions";
  const readyAt = Date.parse(binding.lastChatReadyAt ?? "");
  if (!Number.isFinite(readyAt)) return "waiting";
  const age = now - readyAt;
  return age >= -HEARTBEAT_CLOCK_SKEW && age < AGENT_HEARTBEAT_MAX_AGE ? "online" : "offline";
}

export function localAgentCommand(address: string | undefined, type: "openclaw" | "custom"): string | undefined {
  if (!address) return;
  try {
    const url = new URL(address.trim());
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])$/i.test(url.hostname)
      || url.username || url.password || url.search || url.hash
      || !(url.protocol === "https:" || (url.protocol === "http:" && loopback))) return;
    // The connector calls absolute /v0 paths. Use its origin as a single shell argument.
    const args = type === "openclaw" ? "main" : "--command ./agent-reply";
    return `node connectors/openclaw/connect.mjs '${url.origin}' ${args}`;
  } catch {
    return;
  }
}

export function localAgentErrorMessage(status: number, code: string): string | undefined {
  if (code === "CHAT_POLL_BUSY") return "已有连接器在认领消息，请只保留一个实例。";
  if (code === "CHAT_CLAIM_STALE") return "这条私聊的认领已失效，请等待下一条消息。";
  if (code === "AGENT_KEY_SCOPE") return "连接密钥缺少收取或回复私聊的权限。";
  if (status === 401) return "授权已失效，请重新登录设置页；连接器失效时请重新生成密钥。";
  if (status === 403) return "当前账号无法管理这位家机的连接。";
  if (status === 404) return "未找到这项绑定，请刷新连接状态。";
  if (status === 409) return "连接已变更或有私聊正在回复，请刷新后重试。";
}
