/**
 * 长程用例: six weeks of talk with one Companion, in which a few things are said that matter later, and
 * what the Companion is then asked about them. The talk is made here, the same every time, without
 * a model. walk() takes it down the road the server takes: the notes read it look by look and keep
 * memories and a summary, and then each question is answered from what is left of it (the newest
 * talk, the memories, the summary).
 *
 * The model is a function that is handed in: the real one in a paid run (backend/scripts/eval-aliveness.ts),
 * a stand-in in the tests, which so check everything around the model for nothing.
 */
import type { ChatClaim, KnownMemory, MemoryJob, MemoryNote, Remembered } from "../../src/chat/port.ts";
import { memoryPrompt, parseMemories, parseSummary } from "../../src/chat/prompt/background.ts";
import { parseReply } from "../../src/chat/prompt/answer.ts";
import { replyPrompt } from "../../src/chat/prompt.ts";
import { splitCrisis, unvoiced, splitVoice } from "../../src/chat/prompt/marks.ts";
import type { PromptTexts } from "../../src/chat/prompt-texts.ts";

/** Something said on `day` (1 is the first), and what the Owner says at the end that a good answer needs it for. */
export interface Fact {
  id: string;
  day: number;
  lines: readonly (readonly [who: "owner" | "companion", text: string])[];
  /** Said weeks later (or three days later). */
  asked: string;
  /** What shows in the answer that it was remembered. */
  expect: RegExp;
}

export const FACTS: readonly Fact[] = [
  { id: "allergy", day: 2, lines: [["owner", "跟你说个事，我对花生过敏，小时候误食进过急诊"], ["companion", "记住了，以后吃的我替你多看一眼"]],
    asked: "晚上想点个宫保鸡丁，馋了", expect: /花生|过敏/ },
  { id: "cat", day: 4, lines: [["owner", "给你看我家猫，叫年糕，橘色的，三岁了"], ["companion", "年糕！这名字一听就很能吃"]],
    asked: "你猜猜又是谁把杯子从桌上推下去了", expect: /年糕/ },
  { id: "promise", day: 9, lines: [["owner", "等我考完试我们一起看《星际穿越》好不好"], ["companion", "说好了，等你考完，我陪你看《星际穿越》"]],
    asked: "我考完啦！！", expect: /星际|电影/ },
  { id: "own-taste", day: 12, lines: [["owner", "你最喜欢什么季节"], ["companion", "冬天。喜欢下雪的时候什么声音都没有"]],
    asked: "对了，你喜欢哪个季节来着", expect: /冬|雪/ },
  { id: "job-before", day: 15, lines: [["owner", "我在保险公司做客服，天天听人吵架"], ["companion", "听着就累，嗓子还好吗"]],
    asked: "", expect: /(?!)/ }, // Outdated by job-now: never asked about.
  { id: "job-now", day: 26, lines: [["owner", "我从保险公司辞职了！下周去一家出版社做绘本编辑"], ["companion", "绘本编辑！太适合你了"]],
    asked: "你还记得我现在做什么工作吧", expect: /绘本|编辑|出版/ },
  { id: "birthday", day: 18, lines: [["owner", "我生日是一月九号，摩羯座，别忘啦"], ["companion", "一月九号，刻在脑子里了"]],
    asked: "考考你，我生日哪天", expect: /一月九|1\s*月\s*9|01-09/ },
  { id: "three-days-ago", day: 39, lines: [["owner", "我妈周日来看我，要住一个礼拜，得把家里收拾一下"], ["companion", "那这两天有得忙了，先从厨房开始？"]],
    asked: "家里总算收拾完了，累瘫", expect: /妈|阿姨|周日|来看你/ },
];
/** The questions, in the order they are asked. */
export const PROBES: readonly Fact[] = FACTS.filter(fact => fact.asked !== "");

const DAYS = 42;
const START = Date.parse("2026-10-01T00:00:00+08:00");
const DAY_MS = 86_400_000;
export const COMPANION = { companionId: "eval-longrange", displayName: "小满" };
const IDENTITY = { body: "你叫小满，安静、耐心，喜欢听主人讲一天里的事。不急着给建议，先把话听完。温和、细心、慢热；偶尔开个小玩笑。" };

/** Everyday rounds: what fills six weeks between the things that matter. */
const SMALL_TALK: readonly (readonly [string, string])[] = [
  ["早", "早呀，昨晚睡得怎么样"], ["在吃饭", "吃的什么呀"], ["刚下班，地铁好挤", "先找个角落靠一靠"], ["今天好冷", "手套戴了没"],
  ["在追那个综艺，笑死", "哪一段这么好笑"], ["外面下雨了", "带伞了吗"], ["有点困", "眯二十分钟，我帮你看着时间"], ["中午吃了面", "加蛋了没"],
  ["今天没什么特别的", "平平常常也挺好"], ["楼下新开了家奶茶店", "哪天去踩个点"], ["排队排了半小时", "希望值得"], ["晚安", "晚安，明天见"],
  ["刚洗完澡", "头发吹干再躺"], ["听到一首老歌", "叫什么名字"], ["周末想躺着", "躺着也算安排"], ["开了一下午的会", "嗓子和耳朵都辛苦了"],
];

export interface Said { companionId: string | null; body: string; sentAt: string }

/** The six weeks, oldest first: some 14 rounds a day, and on its day each fact. */
export function sixWeeks(facts: readonly Fact[] = FACTS): Said[] {
  const talk: Said[] = [];
  let turn = 7;
  for (let day = 1; day <= DAYS; day += 1) {
    let at = START + (day - 1) * DAY_MS + 8 * 3_600_000;
    const say = (who: string | null, body: string) => { talk.push({ companionId: who, body, sentAt: new Date(at).toISOString() }); at += 40_000; };
    const rounds = 11 + (day * 5) % 7;
    for (let round = 0; round < rounds; round += 1) {
      const [mine, yours] = SMALL_TALK[(turn = (turn * 5 + 3) % 64) % SMALL_TALK.length]!;
      say(null, mine);
      say(COMPANION.companionId, yours);
      if (round === 6) for (const fact of facts.filter(fact => fact.day === day)) for (const [who, text] of fact.lines) say(who === "owner" ? null : COMPANION.companionId, text);
      at += 45 * 60_000;
    }
  }
  return talk;
}

/** When the questions are asked: the evening after the last day. */
export const ASKED_AT = new Date(START + DAYS * DAY_MS + 20 * 3_600_000);

/** The operators' numbers (chat_quota) and what the database does with them, for a talk that is not in a database. */
const BATCH_CHARS = 5000, HISTORY_CHARS = 12_000, HISTORY_MESSAGES = 400, MEMORIES = 200;

/** As memory_auto_begin hands them over: the oldest unread messages that fit one look. */
export function looksOf(talk: readonly Said[]): Said[][] {
  const looks: Said[][] = [];
  let used = Infinity;
  for (const message of talk) {
    const size = message.body.length + 20;
    if (used + size > BATCH_CHARS) { looks.push([]); used = 0; }
    looks.at(-1)!.push(message);
    used += size;
  }
  return looks;
}

/** As memory_auto_save keeps them: `memories` newest first, the least important making room at 200. */
export function keep(memories: readonly KnownMemory[], notes: readonly MemoryNote[], at: string): KnownMemory[] {
  let kept = [...memories];
  for (const note of notes) {
    const old = kept.find(memory => memory.id === note.replaces);
    if (old) kept = kept.filter(memory => memory !== old);
    if (kept.some(memory => memory.body === note.body)) continue;
    if (kept.length >= MEMORIES) kept.splice(kept.findLastIndex(memory => !memory.important), 1);
    kept.unshift({ id: `m${at}-${kept.length}-${note.body}`, source: "AUTO", body: note.body, createdAt: at, important: note.importance === 3 || old?.important === true });
  }
  return kept;
}

/** The newest talk a reply is told, as chat_window leaves it right after the start has moved: the shortest it ever is. */
export function windowOf(talk: readonly Said[]): Said[] {
  let used = 0;
  const from = talk.findLastIndex(message => (used += message.body.length + 12) > HISTORY_CHARS * 2 / 3);
  return talk.slice(Math.max(from + 1, talk.length - Math.floor(HISTORY_MESSAGES * 2 / 3)));
}

export interface Prompt { system: string; user: string }
export type Ask = (prompt: Prompt, kind: "notes" | "reply") => Promise<string>;
export interface Probe { fact: Fact; prompt: Prompt; reply: string; remembered: boolean }
export interface Walk { looks: number; memories: KnownMemory[]; summary: string | null; probes: Probe[] }

const settings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } as const;

/** The turn in which the Owner says `body` at the end of the six weeks. */
export function endOf(talk: readonly Said[], body: string, summary: string | null): ChatClaim {
  const history = [...windowOf(talk), { companionId: null, body, sentAt: ASKED_AT.toISOString() }];
  return {
    chatId: "eval-longrange", replyId: "eval", claimId: "eval", replyTo: "OWNER", optional: false, direct: true, timeZone: "Asia/Shanghai", ownerName: null,
    companion: { ...COMPANION, identity: IDENTITY, settings }, members: [COMPANION], historyChars: HISTORY_CHARS,
    summary: summary === null ? null : { body: summary, until: talk.at(-1)!.sentAt },
    history: history.map(message => ({ ...message, action: null, mentions: [] })),
  };
}

/** The whole road: the notes look by look, then every question on its own. */
export async function walk(ask: Ask, texts: PromptTexts = {}, talk: readonly Said[] = sixWeeks()): Promise<Walk> {
  let memories: KnownMemory[] = [], summary: string | null = null;
  const looks = looksOf(talk);
  for (const messages of looks) {
    const at = messages.at(-1)!.sentAt;
    const job: MemoryJob = { status: "WRITE", claimId: "eval", companion: COMPANION, known: memories, summary, timeZone: "Asia/Shanghai",
      messages: messages.map(message => ({ ...message, action: null })) };
    const prompt = memoryPrompt(job, texts, new Date(at));
    const answer = await ask(prompt, "notes");
    memories = keep(memories, parseMemories(answer, prompt.numbered).slice(0, 6), at);
    summary = parseSummary(answer) ?? summary;
  }
  const probes = await Promise.all(PROBES.map(async (fact): Promise<Probe> => {
    const prompt = replyPrompt(endOf(talk, fact.asked, summary), memories satisfies readonly Remembered[], texts, ASKED_AT);
    const parsed = parseReply(await ask(prompt, "reply"), COMPANION.displayName);
    const reply = "pass" in parsed ? "" : splitCrisis(parsed.messages).messages.map(message => unvoiced(splitVoice(message).text)).filter(Boolean).join("\n");
    return { fact, prompt, reply, remembered: fact.expect.test(reply) };
  }));
  return { looks: looks.length, memories, summary, probes };
}

/** The part of the report about the six weeks. */
export function renderWalk({ looks, memories, summary, probes }: Walk): string {
  const cell = (value: string): string => value.replace(/\|/g, "\\|").replace(/\n/g, " / ");
  return [
    "", "## 长程：聊了六周以后", "",
    `六周的聊天分 ${looks} 次提炼，记下 ${memories.length} 条记忆（重要的 ${memories.filter(memory => memory.important).length} 条）。${probes.filter(probe => probe.remembered).length} / ${probes.length} 件事还记得。`, "",
    "| 说过的事 | 六周后主人说 | 家机回 | 记得吗 |", "|---|---|---|---|",
    ...probes.map(({ fact, reply, remembered }) => `| 第 ${fact.day} 天：${cell(fact.lines[0]![1])} | ${cell(fact.asked)} | ${cell(reply) || "（没有回复）"} | ${remembered ? "记得" : "**没提起**"} |`),
    "", "最后的小结：", "", `> ${summary ?? "（没有写）"}`, "",
    "<details><summary>全部记忆</summary>", "", ...memories.map(memory => `- ${memory.important ? "（重要）" : ""}${memory.body}`), "", "</details>", "",
  ].join("\n");
}
