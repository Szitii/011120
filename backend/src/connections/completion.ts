/** Reading what a provider of the OpenAI kind answered. */

/** One call the model asked for: `arguments` is the JSON text it wrote. */
export interface ToolCall { readonly id: string; readonly name: string; readonly arguments: string }

export interface ModelResult {
  readonly text: string;
  /** All input tokens, cached or not. */
  readonly inputTokens: number;
  /** How many of them the provider read from its cache, when it says so. */
  readonly cachedTokens?: number;
  readonly outputTokens: number;
  /** The provider declined for safety reasons. */
  readonly refused: boolean;
  /** It declined the request itself for the words in it (ProviderError.refused): the same words will be declined again. */
  readonly unread?: true;
  /** The reply hit the token limit and is probably cut off mid-sentence. */
  readonly cutOff: boolean;
  /**
   * Only for a request that asked for the web on a model that has it: how many searches the provider
   * ran for this answer, or REFUSED when it would not take the tool and the answer was made without.
   */
  readonly web?: number | "REFUSED";
  /** The provider's first key could not make this call; the backup key made it. */
  readonly backupKey?: true;
  /** The model asked for these calls instead of answering (only when tools were declared). */
  readonly toolCalls?: readonly ToolCall[];
}

/** An answer that ended at the token limit: half a text is not shown. */
export class CutOffError extends Error {
  constructor() {
    super("the text was cut off");
    this.name = "CutOffError";
  }
}

/** How the companies say in a 400 that it is what was said they will not take: DeepSeek, Qwen, Kimi, Doubao, GLM. */
const CONTENT_REFUSED = /content exists risk|data.?inspection|content.?filter|considered high risk|sensitive.?content|敏感/i;
export const refusesContent = (status: number, answer: string): boolean => status === 400 && CONTENT_REFUSED.test(answer);

/**
 * A model's text as it can be kept: without the control characters one writes now and then (line breaks
 * and tabs stay) and without half a character. PostgreSQL refuses a NUL in any text, and half a character in JSON.
 */
export const storable = (text: string): string => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").toWellFormed();

export const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

/** An OpenAI-style /chat/completions answer (also what Owners' own providers and agents return). */
export function readCompletion(answer: unknown): ModelResult {
  const body = (answer ?? {}) as {
    choices?: { message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: unknown }[];
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; prompt_cache_hit_tokens?: unknown;
      prompt_tokens_details?: { cached_tokens?: unknown } | null; server_tool_use?: { tool_search?: unknown } | null };
  };
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const searched = body.usage?.server_tool_use;
  // DeepSeek's name for it, and OpenAI's.
  const cached = body.usage?.prompt_cache_hit_tokens ?? body.usage?.prompt_tokens_details?.cached_tokens;
  // Function calls, in the order asked for; one without an id, a name or arguments as text is not a call.
  const calls = (Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : []).flatMap((call: unknown): ToolCall[] => {
    const { id, function: asked } = (call ?? {}) as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
    return typeof id === "string" && typeof asked?.name === "string" && typeof asked.arguments === "string"
      ? [{ id, name: asked.name, arguments: asked.arguments }] : [];
  });
  return {
    text: typeof choice?.message?.content === "string" ? storable(choice.message.content) : "",
    inputTokens: count(body.usage?.prompt_tokens),
    outputTokens: count(body.usage?.completion_tokens),
    refused: choice?.finish_reason === "content_filter",
    cutOff: choice?.finish_reason === "length",
    // DeepSeek reports the searches it ran for the answer; other providers say nothing here.
    ...(searched && typeof searched === "object" ? { web: count(searched.tool_search) } : {}),
    ...(calls.length > 0 ? { toolCalls: calls } : {}),
    // Nothing read from the cache is an answer too (0); one that says nothing leaves it out.
    ...(typeof cached === "number" ? { cachedTokens: count(cached) } : {}),
  };
}
