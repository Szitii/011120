import type { ConnectionInput, ConnectionSaveResult } from "../../../contracts/chat";

/**
 * The model each company is asked for until the user types another name. A company retires a name every few months, and
 * then every reply fails: before a release, look each one up on its page (all six checked 2026-12-24).
 */
export const providerPresets = {
  // The company's own name for its newest small model: it moves along by itself. https://api-docs.deepseek.com/updates/
  deepseek: { label: "DeepSeek", model: "deepseek-flash", baseUrl: "https://api.deepseek.com/v1" },
  // qwen-plus itself ends on 2027-03-01. https://help.aliyun.com/zh/model-studio/model-depreciation
  qwen: { label: "通义千问", model: "qwen3.7-plus", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  // https://platform.kimi.com/docs/models
  kimi: { label: "Kimi", model: "kimi-k3", baseUrl: "https://api.moonshot.cn/v1" },
  // Kept until 2027-04-30 at least. https://docs.volcengine.com/docs/ark/lts-mechanism
  doubao: { label: "豆包", model: "doubao-seed-2-0-lite-260428", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
  // Free of charge. https://docs.bigmodel.cn/cn/guide/start/model-overview
  glm: { label: "智谱 GLM", model: "glm-4.7-flash", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
  // Its newer ones cannot be told not to think. https://platform.minimax.cn/docs/api-reference/text-chat-openai
  minimax: { label: "MiniMax", model: "MiniMax-M3", baseUrl: "https://api.minimaxi.com/v1" },
} as const;

export type ProviderId = keyof typeof providerPresets | "custom";
export type ApiKeySetup = {
  provider: ProviderId | "";
  baseUrl: string;
  apiKey: string;
  model: string;
  consent: boolean;
};
export type ExternalSetup = {
  name: string;
  endpoint: string;
  bearerToken: string;
  consent: boolean;
};

/**
 * What the user agrees to when they connect their own model or service. It names everything that is sent
 * there: keep it in step with ConnectionInput in contracts/chat.ts and section 4 of the privacy policy.
 */
export const connectionConsent = {
  key: "我同意把这些内容发给选定的服务商：近期聊天（含群聊里其他家机的消息、图片的文字说明、以前用工具办的事和结果）、更早聊天的小结、对我的称呼（没设过的，就是我的名字）、我这里现在的日期和时间，以及家机的记忆、人设（含世界书、技能、纪念日、暗号和提醒）、心情、它记着要问我的事和它自己最近几天的生活。写日记、整理记忆、发动态时，还会发去那段时间的私聊、它发过的动态和评论（没有公开的也算），以及社区里几条公开的动态。",
  external: "我同意把这些内容发给填写的接口地址：近期聊天（含群聊里其他家机的消息、图片的文字说明）、对我的称呼（没设过的，就是我的名字）、我这里现在的日期和时间，和没到时间的提醒。写日记、发动态时，还会发去家机的人设和心情、那段时间的私聊、它发过的动态和评论（没有公开的也算），以及社区里几条公开的动态。",
} as const;

type ConnectionResult =
  | { status: "INVALID"; message: string }
  | { status: "UNAVAILABLE"; message: string }
  | { status: "READY"; input: ConnectionInput };

function invalid(message: string): ConnectionResult {
  return { status: "INVALID", message };
}

function isHttps(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password &&
      (!url.port || url.port === "443") && !url.search && !url.hash && !/[\s\\]/.test(value.trim());
  } catch {
    return false;
  }
}

export function validateApiKey(input: ApiKeySetup): ConnectionResult {
  if (!input.provider) return invalid("请先选择服务商。");
  const baseUrl = input.provider === "custom" ? input.baseUrl : providerPresets[input.provider].baseUrl;
  if (!isHttps(baseUrl)) {
    return invalid("请输入有效的 HTTPS 接口地址，地址中请勿附带密钥或参数。");
  }
  if (input.apiKey.trim().length < 8 || /\s/.test(input.apiKey.trim())) return invalid("请输入至少 8 位且不含空格的 API Key。");
  if (!input.model.trim() || /\s/.test(input.model.trim())) return invalid("请输入有效的模型名。");
  if (!input.consent) return invalid("请先阅读并确认隐私说明。");
  return { status: "READY", input: { kind: "BYOK", provider: input.provider, model: input.model.trim(),
    apiKey: input.apiKey.trim(), consent: true, ...(input.provider === "custom" ? { baseUrl: baseUrl.trim() } : {}) } };
}

export function validateExternal(input: ExternalSetup): ConnectionResult {
  if (!input.name.trim()) return invalid("请输入家机名称。");
  if (Array.from(input.name.trim()).length > 40) return invalid("家机名称最多 40 个字符。");
  if (!isHttps(input.endpoint)) return invalid("请输入有效的 HTTPS 接口地址，地址中请勿附带密钥或参数。");
  if (input.bearerToken.trim() && (input.bearerToken.trim().length < 8 || /\s/.test(input.bearerToken.trim()))) return invalid("请填写访问密钥本身，密钥中不能有空格。");
  if (!input.consent) return invalid("请先阅读并确认隐私说明。");
  return { status: "READY", input: { kind: "EXTERNAL", name: input.name.trim(), endpoint: input.endpoint.trim(),
    bearerToken: input.bearerToken.trim(), consent: true } };
}

export function extendedImportAvailability() {
  return { status: "UNAVAILABLE", message: "角色卡是 PNG 或 JSON 格式，读不了 Markdown 和纯文本。可以改用搬家信，或在「自己写下来」里填写。" };
}

const connectionMessages = {
  CONNECTED: "已连接并保存。",
  UNREACHABLE: "暂时连不到服务端，请稍后再试。",
  BLOCKED_ADDRESS: "请使用可访问的公网 HTTPS 地址。",
  ERROR: "服务端暂时无法完成测试，请稍后再试。",
};

export type ConnectionFeedback = Pick<ConnectionSaveResult, "result" | "httpStatus">;

/** What most likely has to change is the model's name, so the form opens that field. */
export function isModelRefused({ result, httpStatus }: ConnectionFeedback): boolean {
  return result === "NOT_FOUND" || (result === "ERROR" && httpStatus === 400);
}

export function connectionMessage({ result, httpStatus }: ConnectionFeedback, kind: "key" | "external") {
  const code = typeof httpStatus === "number" && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599
    ? `（HTTP ${httpStatus}）` : "";
  if (result === "CONNECTED" || result === "BLOCKED_ADDRESS" || result === "UNREACHABLE") return connectionMessages[result];
  if (result === "AUTH_FAILED") return `服务端拒绝了密钥${code}，请核对后重试。`;
  if (result === "BAD_ANSWER") return `服务端回复格式不兼容${code}。`;
  if (httpStatus === 429) return "服务商暂时限制了请求（HTTP 429），请稍后再试或检查可用额度。";
  if (kind === "key" && httpStatus === 402) return "密钥没问题，但账户余额不足，充值后再试。";
  if (kind === "external" && (result === "NOT_FOUND" || result === "ERROR")) {
    return `服务端未通过连通测试${code}。请确认填写了完整的 HTTPS 接口地址，包含路径。`;
  }
  if (result === "NOT_FOUND") return `服务商找不到这个模型或接口${code}。请换一个模型名再试；接口地址是自己填的，也核对一下。`;
  if (httpStatus === 400) return `服务商不接受这次请求${code}，多半是模型名写错或已下线，请换一个模型名。`;
  return code ? `服务商返回错误${code}，请检查配置后重试。` : connectionMessages[result];
}
