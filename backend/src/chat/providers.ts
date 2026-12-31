/**
 * Calls one catalog model with a system text and one user text, and reports the reply and usage.
 * Two ways in: the official Claude SDK, and the OpenAI-style /chat/completions format that most
 * other providers (OpenAI, DeepSeek, Qwen, Kimi, GLM, OpenRouter) accept.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { setTimeout as delay } from "node:timers/promises";
import type { CallPurpose, CatalogModel, ChatCatalog, Sampling } from "./models.ts";
import type { Picture } from "./port.ts";
import type { ToolSpec } from "../tools/box.ts";
import { type ToolCall, type ModelResult, refusesContent, storable, count, readCompletion } from "../connections/completion.ts";

export interface ModelRequest {
  readonly system: string;
  readonly user: string;
  readonly maxTokens: number;
  readonly signal: AbortSignal;
  /**
   * Let the model search the web for this answer, if it is a model that can (CatalogModel.options.webTools).
   * `without`: the same prompt minus the lines that say it can search, sent in its place when the
   * provider will not take the tool, so the model is never told of a web it does not have.
   */
  readonly web?: { readonly without: { readonly system: string; readonly user: string } };
  /** Pictures to go with the user text, in order, for a model that takes them (CatalogModel.options.vision). */
  readonly images?: readonly Picture[];
  /**
   * Functions the model may call instead of answering (CatalogModel.options.tools), and what was
   * called and returned so far in this answer. `answerNow`: the tools stay declared, so the
   * exchange still reads, but the model must answer in words. While tools are declared the
   * provider's own web search is not (DeepSeek takes one kind or the other).
   */
  readonly tools?: readonly ToolSpec[];
  readonly exchange?: readonly ToolRound[];
  readonly answerNow?: boolean;
  /** What the call is for, which picks the model's sampling (CatalogModel.sampling); left out: other. */
  readonly purpose?: CallPurpose;
}

/** The catalog's sampling for this call, as request fields; {} when none is set (the provider's defaults). */
const samplingOf = (model: CatalogModel, request: ModelRequest): Sampling => model.sampling?.[request.purpose ?? "other"] ?? {};

/** The calls of one model answer and what each returned, in the same order. */
export interface ToolRound { readonly calls: readonly ToolCall[]; readonly results: readonly string[] }

/**
 * A provider answered a call with an HTTP error. `refused`: it would not take the text for what it says
 * (DeepSeek: 400 "Content Exists Risk"), which is no fault of the request. `retryAfterMs`: how long it
 * asked to be left alone.
 */
export class ProviderError extends Error {
  readonly status: number;
  readonly refused: boolean;
  readonly retryAfterMs: number | undefined;
  constructor(provider: string, status: number, { refused = false, retryAfterMs }: { refused?: boolean; retryAfterMs?: number | undefined } = {}) {
    super(`${provider} answered HTTP ${status}`);
    this.name = "ProviderError";
    this.status = status;
    this.refused = refused;
    this.retryAfterMs = retryAfterMs;
  }
}

export type CallModel = (model: CatalogModel, request: ModelRequest) => Promise<ModelResult>;

/** The part of the Claude SDK this file uses; tests pass a stand-in. */
export type ClaudeClient = Pick<Anthropic, "beta">;

async function callClaude(client: ClaudeClient, model: CatalogModel, request: ModelRequest): Promise<ModelResult> {
  const options = model.options ?? {};
  const { temperature } = samplingOf(model, request);
  const message = await client.beta.messages.create({
    model: model.model,
    max_tokens: request.maxTokens,
    // No prompt caching: the system text is far below the smallest prefix Claude caches.
    system: request.system,
    messages: [{ role: "user", content: request.images?.length ? [{ type: "text" as const, text: request.user },
      ...request.images.map(image => ({ type: "image" as const, source: { type: "base64" as const, media_type: image.mime, data: image.base64 } }))]
      : request.user }],
    // Only a temperature (the catalog takes nothing else for Claude), and only when one is set.
    ...(temperature === undefined ? {} : { temperature }),
    ...(options.effort ? { output_config: { effort: options.effort } } : {}),
    ...(options.thinking === "disabled" ? { thinking: { type: "disabled" } } : {}),
    ...(options.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
  }, { signal: request.signal });
  const usage = message.usage;
  return {
    text: storable(message.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("")),
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    refused: message.stop_reason === "refusal",
    cutOff: message.stop_reason === "max_tokens",
  };
}

/**
 * DeepSeek's own web search, declared as a tool: the model decides whether to search, and DeepSeek
 * runs the search (api-docs.deepseek.com/guides/web_tools). Its other tool, reading links, is left
 * out: it would open every link in the conversation again with every reply.
 */
const DEEPSEEK_WEB_TOOLS = [{ type: "deepseek_web_search" }];

/** What was called and returned so far, as chat messages: the model's calls, then one answer per call. */
const exchanged = (rounds: readonly ToolRound[]): unknown[] => rounds.flatMap(round => [
  { role: "assistant", content: null, tool_calls: round.calls.map(call => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } })) },
  ...round.calls.map((call, i) => ({ role: "tool", tool_call_id: call.id, content: round.results[i] ?? "" })),
]);

/** The user text, or the text with the pictures after it (as data: URLs, so nothing has to be reachable from outside). */
const userContent = (text: string, images: readonly Picture[] | undefined): unknown => !images?.length ? text
  : [{ type: "text", text }, ...images.map(image => ({ type: "image_url", image_url: { url: `data:${image.mime};base64,${image.base64}` } }))];

async function callOpenAiCompatible(fetcher: typeof fetch, baseUrl: string, apiKey: string, model: CatalogModel,
  request: ModelRequest): Promise<ModelResult> {
  const functions = request.tools?.length ? request.tools : undefined;
  const web = functions === undefined && request.web !== undefined && model.options?.webTools === "deepseek";
  const post = (tools: boolean) => fetcher(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: model.model,
      messages: [{ role: "system", content: (web && !tools ? request.web!.without : request).system },
        { role: "user", content: userContent((web && !tools ? request.web!.without : request).user, request.images) },
        ...(functions === undefined ? [] : exchanged(request.exchange ?? []))],
      [model.options?.maxTokensParam ?? "max_tokens"]: request.maxTokens,
      // DeepSeek thinks by default; a chat reply does not need it (slower, and the thinking is paid output).
      ...(model.options?.thinking === "disabled" ? { thinking: { type: "disabled" } } : {}),
      ...samplingOf(model, request),
      ...(tools ? { tools: DEEPSEEK_WEB_TOOLS } : {}),
      ...(functions === undefined ? {} : { tools: functions.map(tool => ({ type: "function", function: tool })),
        ...(request.answerNow ? { tool_choice: "none" } : {}) }),
    }),
    signal: request.signal,
  });
  const failed = async (response: Response): Promise<ProviderError> => {
    const seconds = Number(response.headers.get("retry-after") ?? Number.NaN);
    // The start of the answer is read for its kind only: it may repeat what was said, and is never logged.
    const refused = refusesContent(response.status, (await response.text().catch(() => "")).slice(0, 500));
    return new ProviderError(model.provider, response.status, { refused, ...(seconds >= 0 ? { retryAfterMs: seconds * 1_000 } : {}) });
  };
  let response = await post(web);
  let untold = false;
  if (web && response.status === 400) {
    const error = await failed(response);
    if (error.refused) throw error;
    // The provider would not take the tool (it changed, or this model lost it): the Owner still gets an
    // answer, made without the web, and the result says so.
    untold = true;
    response = await post(false);
  }
  if (!response.ok) throw await failed(response);
  const result = readCompletion(await response.json());
  return web ? { ...result, web: untold ? "REFUSED" : result.web ?? 0 } : result;
}

/** The HTTP status a failed call ended with, from our own error or the Claude SDK's; undefined when there was no answer at all. */
export const statusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
};
/** The key itself was turned away (unknown, no money left, not allowed): it will be again a moment later. */
const keyTurnedAway = (status: number | undefined): boolean => status === 401 || status === 402 || status === 403;
/**
 * Whether the same call may succeed with the provider's other key: when this key was turned away or
 * held back (429), or the provider failed or could not be reached. Not for a request the provider
 * calls wrong (400, 404): the other key would send the same request.
 */
const worthAnotherKey = (status: number | undefined): boolean => status === undefined || keyTurnedAway(status) || status === 429 || status >= 500;
/** How long a key that was turned away is tried last instead of first. */
const BENCH_MS = 5 * 60_000;
/** The connection was never made, so nothing was asked and nothing is billed. One that broke later may have been. */
const NEVER_ASKED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);
/**
 * The code Node gives a call that got no answer; undefined for any other error. fetch hides it in the cause, the Claude
 * SDK another cause or two further in: the innermost says what happened.
 */
export const networkCode = (error: unknown): string | undefined => {
  let found: string | undefined;
  for (let at = error as { code?: unknown; cause?: unknown } | null | undefined, depth = 0; at != null && depth < 5; at = at.cause as typeof at, depth += 1) {
    if (typeof at.code === "string" && /^[A-Z][A-Z0-9_]{2,40}$/.test(at.code)) found = at.code;
  }
  return found;
};
/** Whether a call failed before the provider heard of it. */
export const neverAsked = (error: unknown): boolean => statusOf(error) === undefined && NEVER_ASKED.has(networkCode(error) ?? "");
const MOMENT_MS = 800;
/** A provider that asks to be left alone for longer than this is not asked again within the call. */
const LONGEST_WAIT_MS = 5_000;
/** How long to wait before the same call is made once more, or undefined when that would not help. */
const againIn = (error: unknown): number | undefined => {
  const status = statusOf(error);
  if (status === undefined ? !neverAsked(error) : status !== 429 && status < 500) return undefined;
  const asked = error instanceof ProviderError ? error.retryAfterMs ?? MOMENT_MS : MOMENT_MS;
  return asked > LONGEST_WAIT_MS ? undefined : Math.max(asked, MOMENT_MS);
};

/**
 * One caller for the whole catalog. Claude clients are made once per key.
 *
 * A provider with a backup key: a call the first key cannot make is made again with the backup,
 * and the result says so (`backupKey`). A key the provider turned away is tried last for the next
 * five minutes, so replies do not each wait for the same refusal first.
 *
 * With no other key left, a provider that is busy (429), failed (5xx) or could not be reached is asked
 * once more after a moment: one hiccup must not cost the Owner the reply. (The Claude SDK does that itself, also
 * for an answer that broke off half-way, which may be billed twice.)
 */
export function createModelCaller(catalog: ChatCatalog, deps: {
  readonly fetch?: typeof fetch;
  readonly claude?: (apiKey: string) => ClaudeClient | Promise<ClaudeClient>;
  readonly now?: () => number;
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
} = {}): CallModel {
  const fetcher = deps.fetch ?? fetch;
  // Loaded with the first call: it takes some 25 MB, and the catalog may have no Claude model at all.
  const makeClaude = deps.claude ?? (async (apiKey: string) => new (await import("@anthropic-ai/sdk")).default({ apiKey, maxRetries: 1 }));
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number, signal: AbortSignal) => delay(ms, undefined, { signal }));
  const clients = new Map<string, ClaudeClient>();
  const benched = new Map<string, number>();
  const callWith = async (apiKey: string, model: CatalogModel, request: ModelRequest): Promise<ModelResult> => {
    const provider = catalog.provider(model);
    if (provider.kind === "openai-compatible") return callOpenAiCompatible(fetcher, provider.baseUrl!, apiKey, model, request);
    let client = clients.get(apiKey);
    if (client === undefined) {
      client = await makeClaude(apiKey);
      clients.set(apiKey, client);
    }
    return callClaude(client, model, request);
  };
  return async (model, request) => {
    const keys = catalog.apiKeys(model);
    if (keys.length === 0) throw new Error(`no API key for ${model.provider}`);
    const resting = (key: string) => (benched.get(key) ?? 0) > now();
    const order = keys.filter(key => !resting(key)).concat(keys.filter(resting));
    for (const key of order.slice(0, -1)) {
      try {
        const result = await callWith(key, model, request);
        return key === keys[0] ? result : { ...result, backupKey: true };
      } catch (error) {
        const status = statusOf(error);
        // Out of time, or a request no key can make: this is the answer.
        if (request.signal.aborted || !worthAnotherKey(status)) throw error;
        if (keyTurnedAway(status)) benched.set(key, now() + BENCH_MS);
      }
    }
    const last = order.at(-1)!;
    const result = await callWith(last, model, request).catch(async (error: unknown) => {
      const ms = catalog.provider(model).kind === "openai-compatible" && !request.signal.aborted ? againIn(error) : undefined;
      if (ms === undefined || !await wait(ms, request.signal).then(() => true, () => false)) throw error;
      return callWith(last, model, request);
    });
    return last === keys[0] ? result : { ...result, backupKey: true };
  };
}
