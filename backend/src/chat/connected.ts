/**
 * Companions connected to the Owner's own model key (BYOK) or own agent (EXTERNAL).
 *
 * BYOK: the platform writes the prompt as for its own models (persona, memories, chat rules) and
 * calls the Owner's provider with the Owner's key; nothing is booked in the platform's ledger.
 * EXTERNAL: the Owner's agent gets the conversation as chat messages and answers itself.
 * Every call goes through the SSRF guard (connections/guard.ts). Companions without a connection use
 * `platform` (the platform's models, or the dev host's fake replies).
 *
 * The operators' kill switches stop these too: "all models off", or the provider `owner-key`
 * (every BYOK connection) or `owner-agent` (every EXTERNAL one).
 */
import { diaryPrompt, lifePrompt, memoryPrompt, parseFollowUps, parseLife, parseMemories, parsePost, parseSummary, postPrompt } from "./prompt/background.ts";
import { parseReply, wantsLong } from "./prompt/answer.ts";
import { promptContextCounts, replyPrompt, agentMessages } from "./prompt.ts";
import { lately } from "./prompt/context.ts";
import { turnCrisis } from "./crisis.ts";
import { knowledgeActivity, memoryActivity } from "./activities.ts";
import { MEMORY_TOKENS, memoriesOf, skillsOf, textsOf, worldOf } from "./platform.ts";
import { CutOffError, type ModelResult } from "../connections/completion.ts";
import type { ChatClaim, ChatPort, DiaryJob, LifeJob, MemoryJob, PostJob } from "./port.ts";
import { ConnectionFailed } from "../connections/failure.ts";
import type { Answer, BackgroundContext, ChatModel, DiaryAnswer, LifeAnswer, MemoryAnswer, PostAnswer, SeeAllAnswer, SeeAnswer, SeeJob } from "./model.ts";
import { createPostJson, type PostJson } from "../connections/guard.ts";
import type { SecretBox } from "../connections/secret-box.ts";
import { type Connection, REPLY_TOKENS, type Message, complete } from "../connections/model.ts";

const DIARY_TOKENS = 2_000;
const POST_TOKENS = 1_000;
const LIFE_TOKENS = 300;

/** What a model with a small context is told instead of the whole window: this many messages (and memories), about this many characters. */
const SHORT_MESSAGES = 30;
const SHORT_CHARS = 3_000;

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
