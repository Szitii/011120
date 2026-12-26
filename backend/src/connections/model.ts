/**
 * Companions connected to the Owner's own model key (BYOK) or own agent (EXTERNAL).
 *
 * BYOK: the platform writes the prompt as for its own models (persona, memories, chat rules) and
 * calls the Owner's provider with the Owner's key; nothing is booked in the platform's ledger.
 * EXTERNAL: the Owner's agent gets the conversation as chat messages and answers itself.
 * Every call goes through the SSRF guard (guard.ts). Companions without a connection use
 * `platform` (the platform's models, or the dev host's fake replies).
 *
 * The operators' kill switches stop these too: "all models off", or the provider `owner-key`
 * (every BYOK connection) or `owner-agent` (every EXTERNAL one).
 */
import { diaryPrompt, lifePrompt, memoryPrompt, parseFollowUps, parseLife, parseMemories, parsePost, parseReply, parseSummary, postPrompt, promptContextCounts, replyPrompt, agentMessages, lately, wantsLong } from "../chat/prompt.ts";
import { turnCrisis } from "../chat/crisis.ts";
import { knowledgeActivity, memoryActivity } from "../chat/activities.ts";
import { MEMORY_TOKENS, memoriesOf, skillsOf, textsOf, worldOf } from "../chat/platform.ts";
import { CutOffError, readCompletion, refusesContent, type ModelResult } from "../chat/providers.ts";
import { stripModelInternalMarkup } from "../chat/internal-output.ts";
import type { ChatClaim, ChatPort, DiaryJob, LifeJob, MemoryJob, PostJob } from "../chat/port.ts";
import { ConnectionFailed, type Answer, type BackgroundContext, type ChatModel, type DiaryAnswer, type LifeAnswer, type MemoryAnswer, type PostAnswer, type SeeAllAnswer, type SeeAnswer,
  type SeeJob } from "../chat/replies.ts";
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

const REPLY_TOKENS = 2_000;
const DIARY_TOKENS = 2_000;
const POST_TOKENS = 1_000;
const LIFE_TOKENS = 300;
/** For a model that thinks all the same: room for the thinking and the answer. Not the first choice, since a model with a small context has no room for so many. */
const THINKING_TOKENS = 8_000;
/** What a model with a small context is told instead of the whole window: this many messages (and memories), about this many characters. */
const SHORT_MESSAGES = 30;
const SHORT_CHARS = 3_000;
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

type Message = { role: string; content: string };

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

/** The company will not take what was said (providers.ts). */
const refusal = ({ status, body }: PostResult): boolean => refusesContent(status, JSON.stringify(body ?? "").slice(0, 500));

/** What an HTTP error from the Owner's provider or agent means for the Owner. */
const failureOf = (status: number): ConnectionFailure => status === 401 || status === 403 ? "AUTH_FAILED" : status === 402 ? "NO_BALANCE"
  : status === 429 ? "RATE_LIMITED" : status === 404 ? "NOT_FOUND" : status >= 500 ? "UNREACHABLE" : "ERROR";

/**
 * One call through the Owner's key or agent, its answer without the thinking some models put into it (it would be
 * kept as a memory of the Owner, and a diary with it is no diary). An answer that is all thinking and then
 * cut off is asked for once more with room for both. No usable answer: ConnectionFailed, with the reason the Owner is told.
 */
async function complete(post: PostJson, connection: Connection, secret: string, messages: Message[], maxTokens: number,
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

/** The Companion's connection, null for the platform, or "DISABLED" when the operators switched it off. */
async function connectionOf(port: ChatPort, companionId: string): Promise<Connection | null | "DISABLED"> {
  const stored = await port.connection(companionId);
  if (stored === null) return null;
  const [on] = await port.modelsEnabled([{ provider: stored.kind === "BYOK" ? "owner-key" : "owner-agent", model: stored.model ?? "agent" }]);
  return on === true ? stored : "DISABLED";
}

/**
 * The turn as an address the Owner entered may have it: no more than they agreed to when they connected
 * it (the chat, who the Companion is and what it remembers, contracts/chat.ts ConnectionInput). Left out
 * are where the Owner lives, their own recent posts, and the posts it could share: one the Owner passed
 * on in the chat stays only if everyone may read it, since its author agreed to nothing.
 */
export const forConnection = (turn: ChatClaim): ChatClaim => {
  const { city: _city, weather: _weather, ownerPosts: _own, sharable: _others, ...rest } = turn;
  return { ...rest, history: turn.history.map(message => message.share?.available && message.share.public !== true
    ? { ...message, share: { kind: message.share.kind, available: false } } : message) };
};

export class ConnectedChatModel implements ChatModel {
  readonly #platform: ChatModel | undefined;
  readonly #box: SecretBox;
  readonly #post: PostJson;

  constructor(platform: ChatModel | undefined, box: SecretBox, post: PostJson = createPostJson()) {
    this.#platform = platform;
    this.#box = box;
    this.#post = post;
  }

  async reply(claim: ChatClaim, context: Parameters<ChatModel["reply"]>[1]): Promise<Answer> {
    const companionId = claim.companion.companionId;
    const stored = await connectionOf(context.port, companionId);
    if (stored === null) return this.#platform ? this.#platform.reply(claim, context) : { failed: "UNAVAILABLE" };
    if (stored === "DISABLED") return { failed: "DISABLED" };
    const turn = forConnection(claim);
    context.via?.(stored.kind);
    const secret = this.#box.open(stored.secret, companionId);
    const texts = await textsOf(context.port);
    const send = (messages: Message[]) => complete(this.#post, stored, secret, messages, REPLY_TOKENS, context.signal);
    let result: ModelResult;
    if (stored.kind === "EXTERNAL") {
      result = await send(agentMessages(turn, texts));
    } else {
      const memories = await memoriesOf(context.port, companionId);
      const world = await worldOf(context.port, companionId);
      const skills = await skillsOf(context.port, companionId);
      const counts = promptContextCounts(turn, memories, world);
      if (counts.memories > 0) context.activity?.(memoryActivity(counts.memories));
      if (counts.world > 0) context.activity?.(knowledgeActivity(counts.world));
      const write = (said: ChatClaim, known = memories, told: object = { world, skills }) => send(toMessages(replyPrompt(said, known, texts, undefined, told)));
      result = await write(turn).catch((error: unknown) => {
        // An Owner may bring a model with a small context, and it turns a long talk away as a wrong request:
        // it is asked again with the end of the talk and the newest memories.
        if (!(error instanceof ConnectionFailed && error.status === 400) || turn.history.length <= SHORT_MESSAGES) throw error;
        return write({ ...turn, history: turn.history.slice(-SHORT_MESSAGES), historyChars: SHORT_CHARS }, memories.slice(0, SHORT_MESSAGES));
      });
      // It will not read this, and what it refuses may have been said long ago: as in PlatformChatModel.reply.
      if (result.refused) {
        context.fault?.("REFUSED");
        result = await write(lately(turn), memories);
        const bare = lately(turn, true);
        if (result.refused && (turnCrisis(turn) === null || turnCrisis(bare) !== null)) result = await write(bare, [], {});
      }
    }
    context.billed?.(result);
    if (result.refused) return { refused: true };
    // JSON, but with no reply in it (another format, an error the service sent with a 200, or nothing but thinking): the same as no usable answer.
    if (result.text.trim().length === 0) throw new ConnectionFailed("BAD_ANSWER");
    if (result.cutOff) throw new CutOffError();
    return parseReply(result.text, turn.companion.displayName, wantsLong(turn));
  }

  /**
   * Pictures are described by the platform's picture-reading model whatever the Companion speaks
   * through: whether an Owner's own model takes pictures is not known, and the description is what
   * it is given to read. (So the picture goes to the platform's provider, not the Owner's.)
   */
  async see(job: SeeJob, context: { port: ChatPort; signal: AbortSignal }): Promise<SeeAnswer> {
    return this.#platform?.see ? this.#platform.see(job, context) : { failed: "UNAVAILABLE" };
  }

  async seeAll(jobs: readonly [SeeJob, ...SeeJob[]], context: { port: ChatPort; signal: AbortSignal }): Promise<SeeAllAnswer> {
    return this.#platform?.seeAll ? this.#platform.seeAll(jobs, context) : { descriptions: null };
  }

  /**
   * Through the Owner's key when the Owner chose so (the database asks for a day only then; ownKeyLife);
   * the platform's without a connection. An agent has its own life and is never asked.
   */
  async life(job: LifeJob, context: BackgroundContext): Promise<LifeAnswer> {
    const id = job.companion.companionId;
    const stored = await connectionOf(context.port, id);
    if (stored === null) return this.#platform?.life ? this.#platform.life(job, context) : { failed: "UNAVAILABLE" };
    if (stored === "DISABLED") return { failed: "DISABLED" };
    if (stored.kind === "EXTERNAL") return { failed: "UNAVAILABLE" };
    context.via?.(stored.kind);
    const result = await complete(this.#post, stored, this.#box.open(stored.secret, id), toMessages(lifePrompt(job)), LIFE_TOKENS, context.signal);
    if (result.refused) return { refused: true };
    if (result.cutOff) throw new CutOffError();
    return { text: parseLife(result.text) };
  }

  async diary(job: DiaryJob, context: BackgroundContext): Promise<DiaryAnswer> {
    const id = job.companion.companionId;
    // An agent keeps its own memories; a key gets the Owner's, as in chat. What the privacy policy (contracts/legal.ts,
    // section 4) does not list for an Owner's own service stays here: the last entry, and for an agent the days they keep.
    const result = await this.#write(id, context, DIARY_TOKENS, async byok =>
      diaryPrompt({ ...job, lastEntry: null, ...(byok ? {} : { days: null }) }, byok && !job.unread?.all ? await memoriesOf(context.port, id) : [], await textsOf(context.port)));
    if (result === null) return this.#platform?.diary ? this.#platform.diary(job, context) : { failed: "UNAVAILABLE" };
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : { text: result.text };
  }

  async post(job: PostJob, context: BackgroundContext): Promise<PostAnswer> {
    const result = await this.#write(job.companion.companionId, context, POST_TOKENS, async () => postPrompt(job, await textsOf(context.port)));
    if (result === null) return this.#platform?.post ? this.#platform.post(job, context) : { failed: "UNAVAILABLE" };
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : parsePost(result.text);
  }

  /** Through the Owner's key. An agent keeps its own memories, so nothing is noted down for one. */
  async memory(job: MemoryJob, context: BackgroundContext): Promise<MemoryAnswer> {
    const id = job.companion.companionId;
    const stored = await connectionOf(context.port, id);
    if (stored === null) return this.#platform?.memory ? this.#platform.memory(job, context) : { failed: "UNAVAILABLE" };
    if (stored === "DISABLED") return { failed: "DISABLED" };
    context.via?.(stored.kind);
    if (stored.kind === "EXTERNAL") return { memories: [] };
    const prompt = memoryPrompt(job, await textsOf(context.port));
    const result = await complete(this.#post, stored, this.#box.open(stored.secret, id), toMessages(prompt), MEMORY_TOKENS, context.signal);
    return result.refused ? { refused: true } : { memories: parseMemories(result.text, prompt.numbered), followUps: parseFollowUps(result.text),
      // Cut off at the token limit: the summary comes last, and half of one would take the place of a whole one.
      summary: result.cutOff ? null : parseSummary(result.text) };
  }

  /** One call for a diary entry or a post through the Owner's key or agent; null without a connection. */
  async #write(companionId: string, context: BackgroundContext, maxTokens: number,
    prompt: (byok: boolean) => Promise<{ system: string; user: string }>): Promise<ModelResult | { failed: "DISABLED" } | null> {
    const stored = await connectionOf(context.port, companionId);
    if (stored === null) return null;
    if (stored === "DISABLED") return { failed: "DISABLED" };
    context.via?.(stored.kind);
    const messages = toMessages(await prompt(stored.kind === "BYOK"));
    const result = await complete(this.#post, stored, this.#box.open(stored.secret, companionId), messages, maxTokens, context.signal);
    if (result.cutOff) throw new CutOffError();
    return result;
  }
}

const toMessages = (prompt: { system: string; user: string }): Message[] =>
  [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }];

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

