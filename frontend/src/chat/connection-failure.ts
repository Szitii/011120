import type { ChatMessage, ConnectionFailure } from "../../../contracts/chat.ts";

const reasons: Record<ConnectionFailure, string> = {
  AUTH_FAILED: "你的 Key 或令牌已失效，或没有权限。请到「接入方式」更换凭证。",
  NO_BALANCE: "你的模型账户余额不足，充值后再试。",
  RATE_LIMITED: "你的服务已限流或额度已用完，请稍后再试。",
  NOT_FOUND: "找不到配置的模型或地址，请到「接入方式」检查。模型名可能已被服务商下线，换一个再试。",
  UNREACHABLE: "你的模型服务暂时连不上，请稍后再试。",
  BAD_ANSWER: "你的服务返回了无法识别的回复，请检查是否兼容 OpenAI Chat Completions 格式。",
  BLOCKED_ADDRESS: "当前服务地址无法使用，请到「接入方式」更换地址。",
  ERROR: "你的模型服务拒绝了这次请求。用自己的 Key 时，多半是模型名已被服务商下线，请到「接入方式」重新填一次，换个模型名。",
  AGENT_OFFLINE: "你的本地 Agent 不在线，没有收到这条消息。启动连接器后可以重试。",
  AGENT_KEY_EXPIRED: "本地 Agent 的连接密钥已到期。请到「接入方式」重新生成密钥，再重试。也可以断开连接，重新发一次，由平台回复。",
};

export function connectionFailureMessage(
  { status, failure, connectionFailure }: Pick<ChatMessage, "status" | "failure" | "connectionFailure">,
): string | undefined {
  if (status !== "FAILED" || failure !== "ERROR" || !connectionFailure || !Object.hasOwn(reasons, connectionFailure)) return;
  return reasons[connectionFailure];
}
