/**
 * The platform's model catalog: which models the Owner can pick, how to reach them, what they cost.
 *
 * It is a config file (backend/config/chat-models.json, or the path in CHAT_MODELS_FILE), so the
 * platform adds or removes a model without changing code. API keys never go in the file: each
 * provider names its key. A key comes from what the operators set in the admin console (kept
 * sealed in the database, see model-keys.ts) or else from the environment variable of that name,
 * and a model without a key is not usable. The database's kill switches are checked separately,
 * before every call.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface ProviderConfig {
  /** anthropic: the official Claude SDK. openai-compatible: the /chat/completions format most providers offer. */
  readonly kind: "anthropic" | "openai-compatible";
  /** openai-compatible only, e.g. https://api.deepseek.com/v1 */
  readonly baseUrl?: string;
  readonly apiKeyEnv: string;
  /**
   * A second key for the same provider, best from another account (a second key of one account
   * runs out of money together with the first). A call the first key cannot make is made with it.
   */
  readonly backupApiKeyEnv?: string;
}

/**
 * How freely a model picks its words, in the provider's own names. Left out: the provider's default.
 * temperature 0 to 2 (anthropic: 0 to 1); the rest openai-compatible only: top_p above 0 up to 1,
 * the penalties -2 to 2.
 */
export interface Sampling {
  readonly temperature?: number;
  readonly top_p?: number;
  readonly frequency_penalty?: number;
  readonly presence_penalty?: number;
}

/**
 * What a call is for. reply: the Companion speaking to the Owner (a chat reply, writing first, a
 * reminder). other: everything else (should it speak, memories, diary, posts, picture descriptions).
 */
export type CallPurpose = "reply" | "other";

export interface CatalogModel {
  /** What the Owner's setting stores. */
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  /** The provider's own model name. */
  readonly model: string;
  readonly tier: "ECONOMY" | "STANDARD" | "PREMIUM";
  /** USD per million tokens. */
  readonly inputPerMTok: number;
  /** For input the provider read from its cache, when it charges less for that; left out: the same. */
  readonly cachedInputPerMTok?: number;
  readonly outputPerMTok: number;
  readonly enabled: boolean;
  readonly options?: {
    /** anthropic: output_config.effort. */
    readonly effort?: "low" | "medium" | "high";
    /** Turn thinking off (only models that allow it): anthropic, and DeepSeek's OpenAI-format `thinking` field. */
    readonly thinking?: "disabled";
    /** anthropic: server-side fallback when a request is declined. */
    readonly fallbacks?: boolean;
    /** openai-compatible: some newer models want max_completion_tokens. */
    readonly maxTokensParam?: "max_tokens" | "max_completion_tokens";
    /**
     * The model can search the web by itself when a request declares the provider's own tool for it.
     * "deepseek": the server tool `deepseek_web_search` of DeepSeek's chat API (searching runs on
     * DeepSeek's side and is not billed; what it reads is billed as input tokens).
     */
    readonly webTools?: "deepseek";
    /** The model takes pictures in a request (JPEG, PNG, WebP), next to the text. */
    readonly vision?: true;
    /** openai-compatible: the model calls functions declared in `tools` (so a Companion on it can use tools). */
    readonly tools?: true;
  };
  /** Sampling by what the call is for; a purpose left out gets the provider's defaults. */
  readonly sampling?: Readonly<Partial<Record<CallPurpose, Sampling>>>;
}

export interface CatalogFile {
  /** Used when a Companion has no model chosen. */
  readonly defaultModel: string;
  /** Cheap model for "should it speak?"; null: the reply model decides by itself. */
  readonly decisionModel: string | null;
  /**
   * The model that describes the pictures Owners send in chat, for Companions whose own model takes
   * none. Left out or null: the first usable model that takes pictures, if any.
   */
  readonly visionModel?: string | null;
  readonly providers: Readonly<Record<string, ProviderConfig>>;
  readonly models: readonly CatalogModel[];
}

/** Bump when prices change, so ledger rows say which prices they were charged at. (2: cached input at its own price. 3: for V4 Pro too.) */
export const PRICING_VERSION = "chat-pricing/3";
const DEFAULT_FILE = fileURLToPath(new URL("../../config/chat-models.json", import.meta.url));
const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
/** A key's name: an environment variable name, and what the database keeps a console key under (migration 0088 checks the same). */
const KEY_NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
/**
 * A key as it can be sent: visible ASCII, nothing else. A value with a line break or another
 * character in it (a bad paste) counts as no key. It could not be sent as a header anyway, and
 * the error for trying would repeat the whole value wherever errors are shown.
 */
export const isSendableKey = (value: string): boolean => /^[\x21-\x7e]+$/.test(value);

const fail = (message: string): never => { throw new Error(`Chat model catalog: ${message}`); };

/** The range of each sampling setting by kind of provider; a setting a kind does not take is not listed. */
const SAMPLING_RANGES: Readonly<Record<ProviderConfig["kind"], Readonly<Record<string, readonly [min: number, max: number]>>>> = {
  "openai-compatible": { temperature: [0, 2], top_p: [0, 1], frequency_penalty: [-2, 2], presence_penalty: [-2, 2] },
  anthropic: { temperature: [0, 1] },
};

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function checkSampling(model: CatalogModel, kind: ProviderConfig["kind"]): void {
  if (model.sampling === undefined) return;
  if (!isRecord(model.sampling)) fail(`model ${model.id} has sampling that is not an object.`);
  for (const [purpose, settings] of Object.entries(model.sampling as Record<string, unknown>)) {
    if (purpose !== "reply" && purpose !== "other") fail(`model ${model.id} has sampling for ${purpose} (only reply and other).`);
    if (!isRecord(settings)) fail(`model ${model.id} has sampling.${purpose} that is not an object.`);
    for (const [name, value] of Object.entries(settings as Record<string, unknown>)) {
      const range = SAMPLING_RANGES[kind][name];
      if (range === undefined) fail(`model ${model.id} has sampling.${purpose}.${name}, which its provider does not take.`);
      const [min, max] = range!;
      if (typeof value !== "number" || !(value >= min && value <= max) || (name === "top_p" && value === 0)) {
        fail(`model ${model.id} has sampling.${purpose}.${name} outside ${min} to ${max}.`);
      }
    }
  }
}

function check(file: CatalogFile): CatalogFile {
  if (!file || typeof file !== "object" || !Array.isArray(file.models) || !file.providers || typeof file.providers !== "object") {
    fail("needs providers and models.");
  }
  for (const [name, provider] of Object.entries(file.providers)) {
    if (provider.kind !== "anthropic" && provider.kind !== "openai-compatible") fail(`provider ${name} has an unknown kind.`);
    if (provider.kind === "openai-compatible" && !/^https:\/\/\S+$/.test(provider.baseUrl ?? "")) fail(`provider ${name} needs an https baseUrl.`);
    if (!KEY_NAME.test(provider.apiKeyEnv ?? "")) fail(`provider ${name} needs apiKeyEnv, an environment variable name.`);
    if (provider.backupApiKeyEnv !== undefined && (!KEY_NAME.test(provider.backupApiKeyEnv) || provider.backupApiKeyEnv === provider.apiKeyEnv)) {
      fail(`provider ${name} needs backupApiKeyEnv to be another environment variable name.`);
    }
  }
  const ids = new Set<string>();
  for (const model of file.models) {
    if (!ID.test(model.id ?? "") || ids.has(model.id)) fail(`model id ${model.id} is invalid or repeated.`);
    ids.add(model.id);
    if (!file.providers[model.provider]) fail(`model ${model.id} names an unknown provider.`);
    if (typeof model.name !== "string" || !model.name || typeof model.model !== "string" || !model.model) fail(`model ${model.id} needs name and model.`);
    if (!["ECONOMY", "STANDARD", "PREMIUM"].includes(model.tier)) fail(`model ${model.id} has an unknown tier.`);
    if (!(model.inputPerMTok >= 0) || !(model.outputPerMTok >= 0)) fail(`model ${model.id} needs prices.`);
    if (model.cachedInputPerMTok !== undefined && !(model.cachedInputPerMTok >= 0 && model.cachedInputPerMTok <= model.inputPerMTok)) {
      fail(`model ${model.id} has cachedInputPerMTok that is no price, or above inputPerMTok.`);
    }
    if (typeof model.enabled !== "boolean") fail(`model ${model.id} needs enabled.`);
    if (model.options?.webTools !== undefined && (model.options.webTools !== "deepseek" || file.providers[model.provider]!.kind !== "openai-compatible")) {
      fail(`model ${model.id} has webTools its provider cannot serve.`);
    }
    if (model.options?.tools !== undefined && file.providers[model.provider]!.kind !== "openai-compatible") {
      fail(`model ${model.id} has tools its provider cannot serve.`);
    }
    checkSampling(model, file.providers[model.provider]!.kind);
  }
  if (!ids.has(file.defaultModel)) fail("defaultModel is not in models.");
  if (file.decisionModel !== null && !ids.has(file.decisionModel)) fail("decisionModel is not in models (use null for none).");
  if (file.visionModel !== undefined && file.visionModel !== null
    && file.models.find(model => model.id === file.visionModel)?.options?.vision !== true) fail("visionModel is not a model that takes pictures.");
  return file;
}

export class ChatCatalog {
  readonly #file: CatalogFile;
  readonly #env: Readonly<Record<string, string | undefined>>;
  /** The keys the operators set in the console, by name. They can change while the server runs. */
  #stored: ReadonlyMap<string, string> = new Map();

  constructor(file: CatalogFile, env: Readonly<Record<string, string | undefined>> = process.env) {
    this.#file = check(file);
    this.#env = env;
  }

  /** Reads CHAT_MODELS_FILE or the default file; a broken file stops the server at start. */
  static load(env: Readonly<Record<string, string | undefined>> = process.env): ChatCatalog {
    return new ChatCatalog(JSON.parse(readFileSync(env.CHAT_MODELS_FILE ?? DEFAULT_FILE, "utf8")) as CatalogFile, env);
  }

  get models(): readonly CatalogModel[] { return this.#file.models; }

  provider(model: CatalogModel): ProviderConfig { return this.#file.providers[model.provider]!; }

  /** Replaces the keys the operators set in the console (name -> key). One of them goes before the environment's key of that name. */
  store(keys: ReadonlyMap<string, string>): void { this.#stored = keys; }

  /** The key names of every provider that has a model: for each, its first key and then its backup. */
  keyNames(): { name: string; provider: string; backup: boolean }[] {
    return [...new Set(this.#file.models.map(model => model.provider))].flatMap(provider => {
      const { apiKeyEnv, backupApiKeyEnv } = this.#file.providers[provider]!;
      return [{ name: apiKeyEnv, provider, backup: false }, ...(backupApiKeyEnv === undefined ? [] : [{ name: backupApiKeyEnv, provider, backup: true }])];
    });
  }

  /** The key of that name and where it is from, or undefined when there is none. */
  key(name: string): { key: string; from: "STORED" | "ENV" } | undefined {
    const stored = this.#stored.get(name)?.trim() ?? "", env = this.#env[name]?.trim() ?? "";
    return isSendableKey(stored) ? { key: stored, from: "STORED" } : isSendableKey(env) ? { key: env, from: "ENV" } : undefined;
  }

  /** The keys configured for the model's provider: the first one, then the backup. None: the model cannot be called. */
  apiKeys(model: CatalogModel): string[] {
    const provider = this.provider(model);
    return [provider.apiKeyEnv, provider.backupApiKeyEnv].flatMap(name => (name === undefined ? [] : this.key(name)?.key ?? []));
  }

  /** Some model can be called now. */
  get ready(): boolean { return this.#file.models.some(model => this.usable(model)); }

  /** Enabled in the file and a key is configured. (The database switches are checked per call.) */
  usable(model: CatalogModel): boolean { return model.enabled && this.apiKeys(model).length > 0; }

  /** Whether the Owner may store this id. */
  has(id: string): boolean { return this.#file.models.some(model => model.id === id); }

  /** The model to answer with: the chosen one if usable, else the default if usable. */
  pick(id: string | null): CatalogModel | undefined {
    const chosen = this.#file.models.find(model => model.id === id);
    if (chosen && this.usable(chosen)) return chosen;
    return this.defaultModel();
  }

  /** The configured default if usable, else the first usable model (e.g. only one provider has a key). */
  defaultModel(): CatalogModel | undefined {
    const model = this.#file.models.find(m => m.id === this.#file.defaultModel)!;
    return this.usable(model) ? model : this.#file.models.find(m => this.usable(m));
  }

  decisionModel(): CatalogModel | undefined {
    const model = this.#file.models.find(m => m.id === this.#file.decisionModel);
    return model && this.usable(model) ? model : undefined;
  }

  /** The model that describes pictures: the configured one if usable, else the first usable one that takes pictures. */
  visionModel(): CatalogModel | undefined {
    const model = this.#file.models.find(m => m.id === this.#file.visionModel);
    return model && this.usable(model) ? model : this.#file.models.find(m => m.options?.vision === true && this.usable(m));
  }

  /**
   * Cost in US cents, with fractions. The ledger counts whole cents; tokens are recorded exactly.
   * `cachedTokens`: how many of the input tokens the provider read from its cache.
   */
  cost(model: CatalogModel, inputTokens: number, outputTokens: number, cachedTokens = 0): number {
    const cached = Math.min(cachedTokens, inputTokens);
    return ((inputTokens - cached) * model.inputPerMTok + cached * (model.cachedInputPerMTok ?? model.inputPerMTok) + outputTokens * model.outputPerMTok) / 10_000;
  }
}
