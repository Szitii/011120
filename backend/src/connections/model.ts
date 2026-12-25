/**
 * An Owner's own model key (BYOK) or own agent (EXTERNAL): what they may enter, the call itself
 * (through the SSRF guard, guard.ts), and trying it out. Who speaks through one: chat/connected.ts.
 */
import { readCompletion, refusesContent, type ModelResult } from "./completion.ts";
import { stripModelInternalMarkup } from "../base/internal-output.ts";
import { ConnectionFailed } from "./failure.ts";
import type { ConnectionFailure, ConnectionInput, ConnectionTest } from "../../../contracts/chat.ts";
import { BlockedAddressError, checkUrl, createPostJson, type PostJson, type PostResult } from "./guard.ts";
import type { SecretBox } from "./secret-box.ts";

/** The providers the app offers; their API base is fixed here, not taken from the app. */
export const PROVIDERS: Readonly<Record<string, string>> = {
  deepseek: "https://api.deepseek.com/v1",
  qwen: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  kimi: "https://api.moonshot.cn/v1",
  doubao: "https://ark.cn-beijing.volces.com/api/v3",
  glm: "https://open.bigmodel.cn/api/paas/v4",
  minimax: "https://api.minimaxi.com/v1",
};

/**
 * What each company is told so that its model answers without thinking first. A chat reply does not need it, and the
 * thinking is paid for and counts against the answer's limit: a model that thinks by default (DeepSeek, Doubao) spent
 * the whole limit on it and said nothing. Kimi's models cannot stop, only think less (see complete).
 */
const UNTHINKING: Readonly<Record<string, object>> = {
  deepseek: { thinking: { type: "disabled" } }, doubao: { thinking: { type: "disabled" } }, glm: { thinking: { type: "disabled" } },
  minimax: { thinking: { type: "disabled" } }, qwen: { enable_thinking: false }, kimi: { reasoning_effort: "low" },
};

/**
 * How to reach a Companion's model. `secret` is the key or token: in plain text after
 * checkConnection, sealed when stored (what connection_secret returns).
 */
export interface Connection {
  kind: "BYOK" | "EXTERNAL";
  provider: string | null;
  baseUrl: string;
  model: string | null;
  name: string | null;
  secret: string;
}

export const REPLY_TOKENS = 2_000;

/** For a model that thinks all the same: room for the thinking and the answer. Not the first choice, since a model with a small context has no room for so many. */
const THINKING_TOKENS = 8_000;
/**
 * What an answer may hold, with the thinking in it and without: more than any of the limits above lets a model write.
 * The other side is whatever the Owner typed in, and reading half a megabyte of its text for all the marks a reply
 * may carry keeps everybody else waiting for seconds.
 */
const MAX_RAW_CHARS = 64_000;
const MAX_ANSWER_CHARS = 24_000;
const TEST_TIMEOUT_MS = 15_000;
const CALL_TIMEOUT_MS = 90_000;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
/** A key or token: 8 to 512 printable characters, no spaces. */
const SECRET = /^[\x21-\x7e]{8,512}$/;

/** The endpoint a connection posts to: BYOK adds /chat/completions to the API base; EXTERNAL is the endpoint itself. */
function endpoint(connection: { kind: string; baseUrl: string }): URL {
  const url = checkUrl(connection.kind === "BYOK" ? `${connection.baseUrl.replace(/\/$/, "")}/chat/completions` : connection.baseUrl);
  if (typeof url === "string") throw new BlockedAddressError();
  return url;
}

/** Checks what the app sent; the reason when it cannot be used. */
export function checkConnection(input: ConnectionInput): Connection | "INVALID_INPUT" | "INVALID_URL" | "BLOCKED_ADDRESS" {
  if (input.consent !== true) return "INVALID_INPUT";
  if (input.kind === "BYOK") {
    const custom = input.provider === "custom";
    const base = custom ? input.baseUrl : PROVIDERS[input.provider];
    if (base === undefined || typeof base !== "string" || !MODEL.test(input.model) || !SECRET.test(input.apiKey)) return "INVALID_INPUT";
    const url = checkUrl(base);
    if (typeof url === "string") return url;
    const baseUrl = url.href.replace(/\/$/, "");
    return { kind: "BYOK", provider: input.provider, baseUrl, model: input.model, name: null, secret: input.apiKey };
  }
  const name = input.name.trim();
  if (Array.from(name).length < 1 || Array.from(name).length > 40 || !(input.bearerToken === "" || SECRET.test(input.bearerToken))
    || !(input.model === undefined || input.model === null || MODEL.test(input.model))) return "INVALID_INPUT";
  const url = checkUrl(input.endpoint);
  if (typeof url === "string") return url;
  return { kind: "EXTERNAL", provider: null, baseUrl: url.href, model: input.model ?? null, name, secret: input.bearerToken };
}

export type Message = { role: string; content: string };

/**
 * One /chat/completions call; `secret` in plain text (empty: no Authorization header). A 400 may be about how the
 * request is put and not about what is in it, so it is put another way, once: to a company of ours without the
 * words about thinking, which an older model may not know; to an address of the Owner's own with OpenAI's newer name
 * for the limit, which its models insist on (they think, so with room for that).
 */
async function ask(post: PostJson, connection: Connection, secret: string, messages: Message[], maxTokens: number, signal: AbortSignal, timeoutMs: number) {
  const send = (more: object) => post(endpoint(connection), secret ? { authorization: `Bearer ${secret}` } : {},
    { ...(connection.model ? { model: connection.model } : {}), messages, ...more, stream: false }, { signal, timeoutMs });
  const unthinking = connection.kind === "BYOK" ? UNTHINKING[connection.provider ?? ""] : undefined;
  const answer = await send({ max_tokens: maxTokens, ...unthinking });
  if (answer.status !== 400 || refusal(answer)) return answer;
  return unthinking !== undefined ? send({ max_tokens: Math.min(maxTokens, REPLY_TOKENS) })
    : connection.provider === "custom" ? send({ max_completion_tokens: THINKING_TOKENS }) : answer;
}

/** The company will not take what was said (completion.ts). */
const refusal = ({ status, body }: PostResult): boolean => refusesContent(status, JSON.stringify(body ?? "").slice(0, 500));

/** What an HTTP error from the Owner's provider or agent means for the Owner. */
const failureOf = (status: number): ConnectionFailure => status === 401 || status === 403 ? "AUTH_FAILED" : status === 402 ? "NO_BALANCE"
  : status === 429 ? "RATE_LIMITED" : status === 404 ? "NOT_FOUND" : status >= 500 ? "UNREACHABLE" : "ERROR";

/**
 * One call through the Owner's key or agent, its answer without the thinking some models put into it (it would be
 * kept as a memory of the Owner, and a diary with it is no diary). An answer that is all thinking and then
 * cut off is asked for once more with room for both. No usable answer: ConnectionFailed, with the reason the Owner is told.
 */
export async function complete(post: PostJson, connection: Connection, secret: string, messages: Message[], maxTokens: number,
  signal: AbortSignal): Promise<ModelResult> {
  const once = async (limit: number): Promise<ModelResult> => {
    const answer = await ask(post, connection, secret, messages, limit, signal, CALL_TIMEOUT_MS).catch((error: unknown) => {
      throw new ConnectionFailed(error instanceof BlockedAddressError ? "BLOCKED_ADDRESS" : "UNREACHABLE");
    });
    if (refusal(answer)) return { text: "", inputTokens: 0, outputTokens: 0, refused: true, cutOff: false };
    if (answer.status < 200 || answer.status > 299) throw new ConnectionFailed(failureOf(answer.status), answer.status);
    if (answer.body === undefined) throw new ConnectionFailed("BAD_ANSWER");
    const result = readCompletion(answer.body);
    const text = result.text.length > MAX_RAW_CHARS ? result.text : stripModelInternalMarkup(result.text).text;
    if (text.length > MAX_ANSWER_CHARS) throw new ConnectionFailed("BAD_ANSWER");
    return { ...result, text };
  };
  // Kimi's models think whatever they are told, and get the room from the start.
  if (connection.provider === "kimi") return once(THINKING_TOKENS);
  const result = await once(maxTokens);
  return result.cutOff && result.text === "" && connection.kind === "BYOK" ? once(THINKING_TOKENS) : result;
}

/** How a test went; `httpStatus` is what the other side answered with, when it answered at all. */
export interface ConnectionCheck { result: ConnectionTest; httpStatus?: number }

/** One tiny call, so only a connection that works is saved. */
export async function testConnection(connection: Connection, post: PostJson = createPostJson()): Promise<ConnectionCheck> {
  try {
    const answer = await ask(post, connection, connection.secret, [{ role: "user", content: "你好" }], 16,
      AbortSignal.timeout(TEST_TIMEOUT_MS), TEST_TIMEOUT_MS);
    const httpStatus = answer.status;
    if (httpStatus === 401 || httpStatus === 403) return { result: "AUTH_FAILED", httpStatus };
    if (httpStatus === 404) return { result: "NOT_FOUND", httpStatus };
    if (httpStatus < 200 || httpStatus > 299) return { result: "ERROR", httpStatus };
    const reply = readCompletion(answer.body);
    return { result: reply.text.trim() || reply.cutOff ? "CONNECTED" : "BAD_ANSWER", httpStatus };
  } catch (error) {
    return { result: error instanceof BlockedAddressError ? "BLOCKED_ADDRESS" : "UNREACHABLE" };
  }
}

/**
 * What the connection routes need: the secret box, the test call, and a limit of 10 tests per
 * Owner per 10 minutes, so the test cannot be used to make this server call addresses in bulk.
 */
export class Connections {
  readonly box: SecretBox;
  readonly #test: (connection: Connection) => Promise<ConnectionCheck>;
  readonly #tests = new Map<string, number[]>();
  readonly #now: () => number;

  constructor(box: SecretBox, test: (connection: Connection) => Promise<ConnectionCheck> = c => testConnection(c), now = Date.now) {
    this.box = box;
    this.#test = test;
    this.#now = now;
  }

  /** False when the Owner tested too often; otherwise counts this test. */
  allow(ownerId: string): boolean {
    const now = this.#now();
    const recent = (this.#tests.get(ownerId) ?? []).filter(at => at > now - 600_000);
    if (recent.length >= 10) { this.#tests.set(ownerId, recent); return false; }
    recent.push(now);
    this.#tests.set(ownerId, recent);
    return true;
  }

  test(connection: Connection): Promise<ConnectionCheck> { return this.#test(connection); }
}
