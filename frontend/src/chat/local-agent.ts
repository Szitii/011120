import type { AgentKey } from "./client.ts";
import { needsAppUpdate } from "../state/version.ts";

export const AGENT_HEARTBEAT_MAX_AGE = 100_000;
const HEARTBEAT_CLOCK_SKEW = 10_000;

export function canClaimAndReply(scopes: readonly string[]): boolean {
  return scopes.includes("CHAT_RECEIVE") && scopes.includes("CHAT_REPLY");
}

type LocalAgentStatus = "unbound" | "expired" | "missing-permissions" | "waiting" | "online" | "offline";

export function getLocalAgentStatus(binding: AgentKey | undefined, now: number): LocalAgentStatus {
  if (!binding || binding.revoked) return "unbound";
  if (!binding.active || Date.parse(binding.expiresAt) <= now) return "expired";
  if (!canClaimAndReply(binding.scopes)) return "missing-permissions";
  const readyAt = Date.parse(binding.lastChatReadyAt ?? "");
  if (!Number.isFinite(readyAt)) return "waiting";
  const age = now - readyAt;
  return age >= -HEARTBEAT_CLOCK_SKEW && age < AGENT_HEARTBEAT_MAX_AGE ? "online" : "offline";
}

const DAY = 86_400_000;
const EXPIRY_NOTICE_DAYS = 7;

/** Whole days a live key still has, once a week or less is left; 0 on its last day. */
export function keyDaysLeft(key: Pick<AgentKey, "active" | "revoked" | "expiresAt">, now: number): number | undefined {
  const left = Date.parse(key.expiresAt) - now;
  if (!key.active || key.revoked || !(left > 0) || left > EXPIRY_NOTICE_DAYS * DAY) return;
  return Math.floor(left / DAY);
}

export function keyDaysLabel(days: number): string {
  return days === 0 ? "密钥一天内到期" : `密钥 ${days} 天后到期`;
}

/** The API's address when an agent can call it from outside the app; safe to put in quotes in a shell command. */
export function agentApiUrl(address: string | undefined): URL | undefined {
  if (!address) return;
  try {
    const url = new URL(address.trim());
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])$/i.test(url.hostname)
      || url.username || url.password || url.search || url.hash
      || !(url.protocol === "https:" || (url.protocol === "http:" && loopback))) return;
    return url;
  } catch {
    return;
  }
}

/** Servers from 0.10.0 on hand out the connector as a package. False too while the version is not known. */
export function handsOutConnector(serverVersion: string | undefined): serverVersion is string {
  return !!serverVersion && /^\d+(\.\d+)*$/.test(serverVersion) && !needsAppUpdate(serverVersion, "0.10.0");
}

/** What to run on the computer; undefined for an address it cannot use, and while the server's version is not known: it is part of the command. */
export function localAgentCommand(address: string | undefined, type: "openclaw" | "custom", serverVersion: string | undefined): string | undefined {
  const url = agentApiUrl(address);
  // The connector calls absolute /v0 paths. Use its origin as a single shell argument.
  const args = type === "openclaw" ? "main" : "--command ./agent-reply";
  if (!url || !handsOutConnector(serverVersion)) return;
  // npx fetches one address only once, so the version is in it; npm 12 takes no package from an address unless told to.
  // Double quotes, which the Windows command prompt knows too.
  return `npx --yes --allow-remote=all "${url.origin}/connector-${serverVersion}.tgz" "${url.origin}" ${args}`;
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

export const LOCAL_AGENT_REPLY_TIMEOUT_MS = 60_000;
export const LOCAL_AGENT_OFFLINE_NOTICE = "本地 Agent 未连接，启动连接器后即可回复";
export const LOCAL_AGENT_TIMEOUT_NOTICE = "等候本地 Agent 回复超时，请确认连接器正在运行。";

export function localAgentReplyState(
  local: Exclude<ReturnType<typeof getLocalAgentStatus>, "unbound"> | undefined,
  sentAt: string | undefined,
  waiting: boolean,
  now: number,
) {
  if (!local) return "normal";
  if (local !== "online") return "offline";
  if (!waiting || !sentAt) return "idle";
  const sent = Date.parse(sentAt);
  if (!Number.isFinite(sent)) return "waiting";
  return now - sent >= LOCAL_AGENT_REPLY_TIMEOUT_MS ? "timed-out" : "waiting";
}
