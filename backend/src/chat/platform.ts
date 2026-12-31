/**
 * A Companion speaking through one of the platform's models.
 *
 * Every model call is booked in the compute ledger first (chat_reserve: kill switches, today's
 * budget) and settled with the real usage after (chat_settle). A turn that may stay quiet first
 * asks the cheap decision model "should it speak?"; only a yes pays for the reply model.
 * Diary entries are booked and settled the same way (diary_reserve, reason DIARY_ENTRY), and so are
 * the community posts a Companion writes on its own (agent_auto_reserve, reason COMMUNITY_POST) and
 * the memories it notes down (memory_auto_reserve, reason MEMORY_CONSOLIDATION, on the cheap model).
 */
import type { CatalogModel, ChatCatalog } from "./models.ts";
import { PRICING_VERSION } from "./models.ts";
import type { Booking, ChatClaim, ChatPort, DiaryJob, LifeJob, MemoryJob, Picture, PostJob, Remembered, ReservationDecision, SkillNote, WorldNote } from "./port.ts";
import { decisionPrompt, parseDecision, parseSeen, parseSeenAll, promptContextCounts, replyPrompt, seePrompt, withPictures } from "./prompt.ts";
import { diaryPrompt, lifePrompt, memoryPrompt, parseFollowUps, parseLife, parseMemories, parsePost, parseSummary, postPrompt } from "./prompt/background.ts";
import { parseReply, wantsLong } from "./prompt/answer.ts";
import { lately, onlyWith } from "./prompt/context.ts";
import { turnCrisis } from "./crisis.ts";
import { knowledgeActivity, memoryActivity, searchActivity, skillActivity } from "./activities.ts";
import { usablePromptTexts, type PromptTexts } from "./prompt-texts.ts";
import { StaleTurn } from "./fault.ts";
import { patiently } from "./patience.ts";
import { persistenceError } from "../persistence/postgres/types.ts";
import { CutOffError, type ModelResult } from "../connections/completion.ts";
import { neverAsked, ProviderError, statusOf, type CallModel, type ModelRequest, type ToolRound } from "./providers.ts";
import type { Toolbox } from "../tools/box.ts";
import { builtinTools, joinTools } from "../tools/builtin.ts";
import type { Answer, BackgroundContext, ChatModel, DiaryAnswer, LifeAnswer, MemoryAnswer, PostAnswer, SeeAllAnswer, SeeAnswer, SeeJob } from "./model.ts";

/**
 * What one call books at most, as the ledger allows it for its reason (compute_reason_policies): input
 * tokens for a reply, for a diary entry and for anything else; output tokens for each kind.
 */
const REPLY_INPUT_TOKENS = 32_000;
const DIARY_INPUT_TOKENS = 24_000;
const MAX_INPUT_TOKENS = 16_000;
const REPLY_TOKENS = 2_000;
const DECIDE_TOKENS = 100;
const DIARY_TOKENS = 2_000;
const POST_TOKENS = 1_000;
/** A few sentences and the summary. */
export const MEMORY_TOKENS = 1_500;
/** The ledger allows this reason 4000 input and 800 output tokens; a day is three short lines. */
const LIFE_INPUT_TOKENS = 4_000;
const LIFE_TOKENS = 300;
/** A description is 200 characters at most; the room is for a model that counts differently. */
const SEE_TOKENS = 400;
/** The most a provider bills for one picture (DeepSeek: 1024 tokens; booked as that, settled as used). */
const PICTURE_TOKENS = 1_024;
/** How often the model may ask for tool calls before it has to answer, and how many calls one of its answers may ask for. */
const TOOL_ROUNDS = 4;
const CALLS_PER_ROUND = 4;
/**
 * The calls in which the Companion speaks to the Owner (a chat reply, writing first, a reminder) take
 * the model's reply sampling (CatalogModel.sampling). So do the rounds of a reply with tools: any of
 * them may be the answer the Owner reads.
 */
const SPEAKS = { purpose: "reply" } as const;

type Failed = { failed: "DISABLED" | "QUOTA" };
/** Books one call in the ledger, for a chat turn or a diary entry. */
type Book = (booking: Booking) => Promise<ReservationDecision>;

/** The Companion's memories, newest first, each with when it was noted down (the Owner's list; this runs as the Owner). */
export async function memoriesOf(port: ChatPort, companionId: string): Promise<Remembered[]> {
  const list = await port.memories(companionId) as { items?: { body?: unknown; createdAt?: unknown; source?: unknown; important?: unknown }[] };
  return (list.items ?? []).flatMap(memory => (typeof memory.body !== "string" ? []
    : [{ body: memory.body, createdAt: typeof memory.createdAt === "string" ? memory.createdAt : undefined,
      important: memory.important === true || memory.source === "OWNER", ...(typeof memory.source === "string" ? { source: memory.source } : {}) }]));
}

/**
 * The Companion's world book (the Owner's list; this runs as the Owner). When it cannot be read (a
 * database not yet migrated, a failed query) the reply is written without it.
 */
export async function worldOf(port: ChatPort, companionId: string): Promise<WorldNote[]> {
  try {
    const list = await port.worldEntries(companionId) as { items?: { keys?: unknown; body?: unknown; enabled?: unknown }[] };
    return (list.items ?? []).flatMap(entry => (typeof entry.body !== "string" || !Array.isArray(entry.keys) ? []
      : [{ keys: entry.keys.filter((key): key is string => typeof key === "string"), body: entry.body, enabled: entry.enabled !== false }]));
  } catch {
    return [];
  }
}

/**
 * The skills that are switched on for the Companion (this runs as the Owner). When they cannot be
 * read (a database not yet migrated, a failed query) the reply is written without them.
 */
export async function skillsOf(port: ChatPort, companionId: string): Promise<SkillNote[]> {
  try {
    const list = await port.skillTexts(companionId) as { title?: unknown; body?: unknown; tool?: unknown }[];
    return list.flatMap(skill => (typeof skill.title === "string" && typeof skill.body === "string"
      ? [{ title: skill.title, body: skill.body, ...(typeof skill.tool === "string" ? { tool: skill.tool } : {}) }] : []));
  } catch {
    return [];
  }
}

/**
 * The operators' own wording of the rules (admin console, 家机说明). When it cannot be read (a
 * database not yet migrated, a failed query) the built-in wording is used: a reply is worth more
 * than the rewording.
 */
export async function textsOf(port: ChatPort): Promise<PromptTexts> {
  try {
    return usablePromptTexts(await port.promptTexts());
  } catch {
    return {};
  }
}

/** Chats remembered as having words in them that the provider will not read; more than this many are started over. */
const MOST_UNREADABLE = 1_000;

export class PlatformChatModel implements ChatModel {
  readonly #catalog: ChatCatalog;
  readonly #call: CallModel;
  /**
   * For a chat with words in it that the provider will not read: the moment (in milliseconds) after which it reads the
   * talk. Without it every reply until they are out of the window would first be refused, and then be written from
   * the last message alone. Lost on a restart, and found out again with the next reply.
   */
  readonly #readableAfter = new Map<string, number>();

  constructor(catalog: ChatCatalog, call: CallModel) {
    this.#catalog = catalog;
    this.#call = call;
  }

  /** The turn without the part of its talk that is known to be refused. */
  #readable(turn: ChatClaim): ChatClaim {
    const after = this.#readableAfter.get(turn.chatId);
    if (after === undefined) return turn;
    const history = turn.history.filter(message => !(Date.parse(message.sentAt) <= after));
    if (history.length > 0 && history.length < turn.history.length) return onlyWith(turn, history);
    if (history.length > 0) this.#readableAfter.delete(turn.chatId); // Out of the window by now.
    return turn;
  }

  #unreadableUntil(turn: ChatClaim, sentAt: string | undefined, itself: boolean): void {
    const at = Date.parse(sentAt ?? "");
    if (Number.isNaN(at)) return;
    if (this.#readableAfter.size >= MOST_UNREADABLE) this.#readableAfter.clear();
    this.#readableAfter.set(turn.chatId, itself ? at : at - 1);
  }

  async reply(given: ChatClaim, { port, signal, searched, billed, backup, builtin, activity, fault, pictures: handed = [], tools }: Parameters<ChatModel["reply"]>[1]): Promise<Answer> {
    const turn = this.#readable(given);
    const pictures = turn === given ? handed : handed.filter(({ path }) => turn.history.some(message => message.images?.some(image => image.path === path)));
    const model = this.#catalog.pick(turn.companion.settings.model);
    if (model === undefined) return { failed: "UNAVAILABLE" };
    const book = (purpose: "REPLY" | "DECIDE", step?: string): Book => booking =>
      port.reserve({ ...booking, replyId: turn.replyId, claimId: turn.claimId, purpose, traceId: turn.replyId, ...(step === undefined ? {} : { step }) });
    // A turn that answers nobody has nothing to be judged against: the reply model itself decides whether to write.
    // An Owner in a crisis is answered, whatever a cheap model makes of whom it concerns.
    const judge = turn.optional && !turn.reach && turnCrisis(turn) === null ? this.#catalog.decisionModel() : undefined;
    if (judge !== undefined) {
      const decided = await this.#run(port, book("DECIDE"), judge, decisionPrompt(turn), DECIDE_TOKENS, signal);
      // A judge switched off by the platform counts as no judge, and so does one that would not read the talk: the reply model decides itself.
      if ("failed" in decided ? decided.failed !== "DISABLED" : !decided.refused && !parseDecision(decided.text)) {
        return "failed" in decided ? decided : { pass: true };
      }
    }
    const memories = await memoriesOf(port, turn.companion.companionId);
    const world = await worldOf(port, turn.companion.companionId);
    const skills = await skillsOf(port, turn.companion.companionId);
    const texts = await textsOf(port);
    const contextCounts = promptContextCounts(turn, memories, world);
    if (contextCounts.memories > 0) activity?.(memoryActivity(contextCounts.memories));
    if (contextCounts.world > 0) activity?.(knowledgeActivity(contextCounts.world));
    // The tools of this turn: the built-in ones its skills carry (while the talk is about them), and those of the
    // Owner's tool servers when the turn was handed them. Only the latter come with rules of their own in the prompt.
    const box = joinTools(builtinTools(skills, turn, toolKey => {
      builtin?.();
      activity?.(skillActivity(toolKey === "bazi" ? "八字排盘" : undefined));
    }), tools);
    // The web: where the turn allows it (the operators' switch, and it answers the Owner), on a model
    // that can search. The prompt says so only then, so it is written for the model that actually answers.
    const browses = (m: CatalogModel): boolean => turn.canBrowse === true && m.options?.webTools !== undefined;
    // The pictures themselves: for a model that takes pictures, and then the transcript numbers
    // them. Any other model reads the same turn with their descriptions only.
    const sees = (m: CatalogModel): boolean => m.options?.vision === true && pictures.length > 0;
    const result = await this.#withFallback(model, async m => {
      const images = sees(m) ? pictures.map(picture => picture.picture) : undefined;
      const read = images === undefined ? turn : withPictures(turn, pictures.map(picture => picture.path));
      // The reply asked for once more, as a call of its own in the ledger (`step`): without tools and without a word of them or of the web.
      const again = (step: string, said: ChatClaim, told: { memories?: typeof memories; world?: WorldNote[]; skills?: SkillNote[] }, shown?: Picture[]) =>
        this.#run(port, book("REPLY", step), m, replyPrompt(said, told.memories, texts, undefined, { world: told.world ?? [], skills: told.skills ?? [] }),
          REPLY_TOKENS, signal, REPLY_INPUT_TOKENS, undefined, shown, SPEAKS);
      const all = { memories, world, skills };
      const wrong = (error: unknown): void => { if (!(error instanceof ProviderError && error.status === 400)) throw error; };
      // Tools, for a model that calls functions. Then the provider's own web search is not declared: it takes one or the other.
      const calls = box !== undefined && m.options?.tools === true;
      let answer = await (calls
        ? this.#withTools(port, round => book("REPLY", round === 0 ? undefined : `tool:${round}`), m,
          replyPrompt(read, memories, texts, undefined, { world, skills, tools: tools !== undefined }), signal, box, images)
          // A request with tools that the provider calls wrong (a tool described in a way it will not take): the Owner still gets an answer.
          .catch((error: unknown) => { wrong(error); return again("plain", read, all, images); })
        : this.#run(port, book("REPLY"), m,
          replyPrompt(read, memories, texts, undefined, { web: browses(m), world, skills }), REPLY_TOKENS, signal, REPLY_INPUT_TOKENS,
          browses(m) ? replyPrompt(read, memories, texts, undefined, { world, skills }) : undefined, images, SPEAKS))
        // One of the pictures it will not take: their descriptions are in the talk.
        .catch((error: unknown) => { if (images === undefined) throw error; wrong(error); return again("no-pictures", turn, all); });
      // The provider will not read this. It may be something said long ago, which would go out with every reply from
      // now on: it gets what was said since the Companion last spoke, and then the last message with nothing around it.
      const refused = (): boolean => !("failed" in answer) && answer.refused;
      if (refused()) {
        fault?.("REFUSED");
        const unread = "unread" in answer;
        const end = lately(turn), bare = lately(turn, true);
        answer = await again("short", end, { memories });
        if (!refused()) { if (unread) this.#unreadableUntil(turn, end.history[0]?.sentAt, false); }
        // Not without the words that show a crisis: the model would answer as if nothing had been said.
        else if (turnCrisis(turn) === null || turnCrisis(bare) !== null) {
          answer = await again("last", bare, {});
          // It is the last message itself: passed over where somebody waits for an answer, which the transcript shows from then on (saidUnread).
          if (unread && (!refused() || (turn.optional && turnCrisis(turn) === null))) this.#unreadableUntil(turn, bare.history[0]?.sentAt, refused());
        }
      }
      // Nothing written where somebody waits for words: once more. Not after calls of tools, which it would know nothing of.
      if (!calls && !("failed" in answer) && !answer.refused && !turn.optional && "pass" in parseReply(answer.text, turn.companion.displayName)) {
        fault?.("EMPTY");
        answer = await again("again", read, all, images);
      }
      return answer;
    });
    if ("failed" in result) return result;
    billed?.(result);
    if (result.web !== undefined) searched?.(result.web, result.inputTokens);
    if (typeof result.web === "number" && result.web > 0) activity?.(searchActivity(result.web));
    if (result.backupKey) backup?.();
    if (result.refused) return { refused: true };
    return parseReply(result.text, turn.companion.displayName, wantsLong(turn));
  }

  /** On the catalog's picture-reading model, booked as part of the turn's reply (an Owner on their own key pays it from their platform budget). */
  async see(job: SeeJob, { port, signal }: { port: ChatPort; signal: AbortSignal }): Promise<SeeAnswer> {
    const model = this.#catalog.visionModel();
    if (model === undefined) return { failed: "UNAVAILABLE" };
    // A ledger entry of its own, named after the file: the turn's reply is booked separately, and so is each other picture.
    const step = `see:${/[0-9a-f-]{36}/.exec(job.path)?.[0] ?? "picture"}`;
    const book: Book = booking => port.reserve({ ...booking, replyId: job.replyId, claimId: job.claimId, purpose: "REPLY", traceId: job.replyId, step });
    const result = await this.#run(port, book, model, seePrompt(job.said), SEE_TOKENS, signal, MAX_INPUT_TOKENS, undefined, [job.picture]);
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : { description: parseSeen(result.text) };
  }

  /** The same for several pictures in one call, booked as one: one after the other, each would keep the Owner waiting. */
  async seeAll(jobs: readonly [SeeJob, ...SeeJob[]], { port, signal }: { port: ChatPort; signal: AbortSignal }): Promise<SeeAllAnswer> {
    const model = this.#catalog.visionModel();
    if (model === undefined) return { failed: "UNAVAILABLE" };
    const [{ replyId, claimId, said }, ...others] = jobs;
    const book: Book = booking => port.reserve({ ...booking, replyId, claimId, purpose: "REPLY", traceId: replyId, step: "see:all" });
    const result = await this.#run(port, book, model, seePrompt(said, ...others.map(job => job.said)), SEE_TOKENS * jobs.length, signal, MAX_INPUT_TOKENS, undefined,
      jobs.map(job => job.picture));
    if ("failed" in result) return result;
    return { descriptions: result.refused ? null : parseSeenAll(result.text, jobs.length) };
  }

  async diary(job: DiaryJob, { port, signal, step }: BackgroundContext): Promise<DiaryAnswer> {
    const prompt = diaryPrompt(job, job.unread?.all ? [] : await memoriesOf(port, job.companion.companionId), await textsOf(port));
    const result = await this.#write(job.companion.settings.model, port, booking => port.diaryReserve(job.entryId, job.claimId, booking, step),
      prompt, DIARY_TOKENS, signal, DIARY_INPUT_TOKENS);
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : { text: result.text };
  }

  async post(job: PostJob, { port, signal }: { port: ChatPort; signal: AbortSignal }): Promise<PostAnswer> {
    const result = await this.#write(job.companion.settings.model, port, booking => port.postReserve(job.runId, job.claimId, booking),
      postPrompt(job, await textsOf(port)), POST_TOKENS, signal);
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : parsePost(result.text);
  }

  /**
   * A day of its own life, on the Companion's model (else the default), sampled like a reply: it is
   * the Companion's own voice and should not read the same every day.
   */
  async life(job: LifeJob, { port, signal }: { port: ChatPort; signal: AbortSignal }): Promise<LifeAnswer> {
    const model = this.#catalog.pick(job.companion.settings.model);
    if (model === undefined) return { failed: "UNAVAILABLE" };
    const book: Book = booking => port.lifeReserve(job.lifeId, job.claimId, booking);
    const result = await this.#withFallback(model, m => this.#run(port, book, m, lifePrompt(job), LIFE_TOKENS, signal, LIFE_INPUT_TOKENS,
      undefined, undefined, SPEAKS));
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : { text: parseLife(result.text) };
  }

  /** On the cheap decision model when there is one (else the default): notes and a summary need no fine writing. */
  async memory(job: MemoryJob, { port, signal }: { port: ChatPort; signal: AbortSignal }): Promise<MemoryAnswer> {
    const model = this.#catalog.decisionModel() ?? this.#catalog.defaultModel();
    if (model === undefined) return { failed: "UNAVAILABLE" };
    const book: Book = booking => port.memoryReserve(job.companion.companionId, job.claimId, booking);
    const prompt = memoryPrompt(job, await textsOf(port));
    const result = await this.#withFallback(model, m => this.#run(port, book, m, prompt, MEMORY_TOKENS, signal));
    if ("failed" in result) return result;
    return result.refused ? { refused: true } : { memories: parseMemories(result.text, prompt.numbered), followUps: parseFollowUps(result.text), summary: parseSummary(result.text) };
  }

  /**
   * A reply with tools. The model may ask for calls instead of answering; they are made (or, for a
   * call the Owner has to confirm, kept as a request) and what they returned is given back to it,
   * a few times at most, after which it must answer in words. Each answer of the model is a call
   * of its own in the ledger (`book(round)`: the first as the reply itself, the later ones by round).
   */
  async #withTools(port: ChatPort, book: (round: number) => Book, model: CatalogModel, prompt: { system: string; user: string }, signal: AbortSignal,
    box: Toolbox, images: readonly Picture[] | undefined): Promise<ModelResult | Failed> {
    let exchange: ToolRound[] = [];
    for (let round = 0; ; round += 1) {
      const answerNow = round >= TOOL_ROUNDS;
      const result = await this.#run(port, book(round), model, prompt, REPLY_TOKENS, signal, REPLY_INPUT_TOKENS, undefined, images,
        { tools: box.specs, exchange, answerNow, ...SPEAKS });
      if ("failed" in result || result.refused || answerNow || !result.toolCalls?.length) return result;
      const calls = result.toolCalls.slice(0, CALLS_PER_ROUND);
      const results: string[] = [];
      for (const call of calls) results.push(await box.call(call.name, call.arguments, signal));
      exchange = [...exchange, { calls, results }];
    }
  }

  /** One booked call for a diary entry or a post, with the Companion's model or the default. */
  async #write(chosen: string | null, port: ChatPort, book: Book, prompt: { system: string; user: string }, maxTokens: number,
    signal: AbortSignal, maxInput = MAX_INPUT_TOKENS): Promise<ModelResult | Failed | { failed: "UNAVAILABLE" }> {
    const model = this.#catalog.pick(chosen);
    if (model === undefined) return { failed: "UNAVAILABLE" };
    return this.#withFallback(model, m => this.#run(port, book, m, prompt, maxTokens, signal, maxInput));
  }

  /** The chosen model was switched off by the platform: use the default instead. */
  async #withFallback(model: CatalogModel, run: (model: CatalogModel) => Promise<ModelResult | Failed>): Promise<ModelResult | Failed> {
    const result = await run(model);
    const fallback = this.#catalog.defaultModel();
    if ("failed" in result && result.failed === "DISABLED" && fallback !== undefined && fallback !== model) return run(fallback);
    return result;
  }

  /**
   * Book, call, settle. The reservation is rounded up to whole cents; the settlement is the real cost,
   * fractions of a cent and all, and the database books the whole cents (what is below one stays with
   * the Owner until it adds up: chat_settle), so cheap calls do not each eat a cent of the daily budget.
   * A call the provider answered with an error, or never heard of, costs nothing (it still counts as one of the
   * day's calls), so an outage there or here or an empty account does not use up anybody's day; a text it refuses to
   * read comes back as `refused`. One that got no answer in time, or whose provider reported no usage, may have been billed and
   * is charged its whole reservation. An answer nobody can use (cut off, declined, empty) is settled as one that
   * failed: its cost counts against the day, in whole cents, and a wallet gets its credits back. What the
   * provider read from its cache is settled at the cached price (the catalog's cachedInputPerMTok), and the
   * ledger keeps how much that was; the reservation counts on none of it.
   *
   * `plain`: the model may search the web for this answer, and this is the prompt without the lines
   * that say so (for a provider that will not take the tool). What a search reads comes back as
   * input tokens nobody can count beforehand, and the provider takes no limit on it. So the whole
   * input allowance is booked (the most the ledger books for one answer), and the settlement is the
   * real usage, also when that is more: the day's budget then shrinks by what was really used, a
   * wallet is charged no more than was held for it, and the trace carries the number (`webTokens`).
   *
   * `images`: pictures that go with the user text, for a model that takes them. `more`: the tools
   * declared for this answer and what was called so far (see #withTools), and what the call is for
   * (SPEAKS: the Companion speaking to the Owner; left out: anything else).
   */
  async #run(port: ChatPort, book: Book, model: CatalogModel, prompt: { system: string; user: string }, maxTokens: number,
    signal: AbortSignal, maxInput = MAX_INPUT_TOKENS, plain?: { system: string; user: string },
    images?: readonly Picture[], more?: Pick<ModelRequest, "tools" | "exchange" | "answerNow" | "purpose">): Promise<ModelResult | Failed> {
    // About one token per character for Chinese, fewer for other text: a safe upper estimate. A picture counts as the
    // most it can be billed; the tools and what they returned so far count as the text they are sent as.
    const inputTokens = plain ? maxInput
      : Math.min(maxInput, prompt.system.length + prompt.user.length + PICTURE_TOKENS * (images?.length ?? 0)
        + (more?.tools === undefined ? 0 : JSON.stringify([more.tools, more.exchange]).length));
    const costMinor = Math.ceil(this.#catalog.cost(model, inputTokens, maxTokens));
    const booked = await book({
      provider: model.provider, model: model.model, pricingVersion: PRICING_VERSION, inputTokens, outputTokens: maxTokens, costMinor,
    });
    if (booked.decision === "STALE") throw new StaleTurn();
    if (booked.decision !== "RESERVED") return { failed: booked.decision };
    // What was booked is closed by the turn's end if it cannot be settled now: no reason to lose what was written.
    const settle = (input: number, output: number, cost: number, ok: boolean, cached?: number): Promise<void> =>
      patiently(() => port.settle(booked.transactionId, input, output, cost, ok, ...(cached === undefined ? [] : [cached])))
        .catch((error: unknown) => { console.error(`a model call could not be settled: ${persistenceError(error).code}`); });
    let result: ModelResult;
    try {
      result = await this.#call(model, { ...prompt, maxTokens, signal, ...(plain ? { web: { without: plain } } : {}),
        ...(images?.length ? { images } : {}), ...more });
    } catch (error) {
      if (statusOf(error) !== undefined || neverAsked(error)) await settle(0, 0, 0, false);
      else await settle(inputTokens, maxTokens, costMinor, false);
      if (error instanceof ProviderError && error.refused) return { text: "", inputTokens: 0, outputTokens: 0, refused: true, unread: true, cutOff: false };
      if (error instanceof ProviderError && error.status === 402) await port.providerUnpaid?.(model.provider).catch(() => undefined);
      throw error;
    }
    const usable = !result.cutOff && !result.refused && (result.text.trim() !== "" || result.toolCalls !== undefined);
    if (result.inputTokens === 0 && result.outputTokens === 0) {
      await settle(inputTokens, maxTokens, costMinor, usable);
    } else {
      const cost = this.#catalog.cost(model, result.inputTokens, result.outputTokens, result.cachedTokens);
      // The database rounds the cost of a failed call up to a cent; most cost a fraction of one, and a cent each would eat the day.
      await settle(result.inputTokens, result.outputTokens, usable ? cost : Math.floor(cost), usable, result.cachedTokens);
    }
    // A reply cut off at the token limit is not shown half-finished; the turn fails and can be retried.
    if (result.cutOff) throw new CutOffError();
    return result;
  }
}
