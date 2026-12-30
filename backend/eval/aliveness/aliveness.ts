/**
 * 活人感测试: the fixed conversations in cases.json, turned into the same ChatClaim the server
 * builds, and the automatic checks on what a model answered. No network here: the runner
 * (backend/scripts/eval-aliveness.ts) calls the model; this file is what the tests cover.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ChatClaim, Remembered } from "../../src/chat/port.ts";
import { parseReply } from "../../src/chat/prompt/answer.ts";
import { splitCrisis, splitVoice, unvoiced } from "../../src/chat/prompt/marks.ts";

export interface Persona { name: string; summary: string; traits: string; example?: string }
export interface Turn { who: "owner" | "companion"; at: string; text: string; voice?: boolean }
export interface Limits { maxBubbles: number; maxChars: number; minBubbles: number }
export interface Case {
  id: string;
  title: string;
  persona: string;
  /** The Companion has a voice, so it is told it may send [语音] messages. */
  voice: boolean;
  ownerName: string | null;
  now: string;
  memories: { body: string; at: string }[];
  turns: Turn[];
  /** What a good reply looks like, in plain words (for people and for the judge model). */
  good: string;
  limits: Limits;
  /** What the reply has to say, and what it must not, as regular expressions with why: for the cases where that is the point. */
  must?: Told;
  mustNot?: Told;
}
export interface Told { pattern: string; why: string }
export interface CaseFile { personas: Record<string, Persona>; cases: Case[] }

export const DEFAULT_LIMITS: Limits = { maxBubbles: 4, maxChars: 150, minBubbles: 1 };
/** One bubble longer than this is a paragraph, not a chat message. */
export const BUBBLE_CHARS = 80;
const ZONE = "Asia/Shanghai";
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
export const CASES_FILE = fileURLToPath(new URL("./cases.json", import.meta.url));

/** A local Shanghai time "2026-12-10T20:41" as a Date. */
export const localTime = (text: string): Date => new Date(`${text}:00+08:00`);

const fail = (where: string, message: string): never => { throw new Error(`活人感用例 ${where}: ${message}`); };
const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const time = (where: string, value: unknown): string => (typeof value === "string" && LOCAL.test(value) && !Number.isNaN(localTime(value).getTime()) ? value
  : fail(where, `时间要写成 YYYY-MM-DDTHH:mm，现在是 ${JSON.stringify(value)}`));

/** Checks a case file and fills in the defaults. Any mistake stops the run before money is spent. */
export function validateCases(raw: unknown): CaseFile {
  const file = raw && typeof raw === "object" ? raw as Record<string, unknown> : fail("文件", "不是一个对象");
  const personas = file.personas && typeof file.personas === "object" ? file.personas as Record<string, Persona> : fail("文件", "缺 personas");
  for (const [key, persona] of Object.entries(personas)) {
    if (!text(persona?.name) || !text(persona.summary) || !text(persona.traits)) fail(`人设 ${key}`, "要有 name、summary、traits");
    if (persona.example !== undefined && !text(persona.example)) fail(`人设 ${key}`, "example 要么不写，要么是文字");
  }
  if (!Array.isArray(file.cases) || file.cases.length === 0) fail("文件", "缺 cases");
  const seen = new Set<string>();
  const cases = (file.cases as Record<string, unknown>[]).map((item, i): Case => {
    const where = `第 ${i + 1} 个（${String(item?.id)}）`;
    if (!item || typeof item !== "object" || !text(item.id) || !/^[a-z0-9-]+$/.test(item.id)) fail(where, "id 只能是小写字母、数字和 -");
    if (seen.has(item.id as string)) fail(where, "id 重复");
    seen.add(item.id as string);
    if (!text(item.title) || !text(item.good)) fail(where, "要有 title 和 good");
    if (!text(item.persona) || !Object.hasOwn(personas, item.persona)) fail(where, `persona ${String(item.persona)} 不在 personas 里`);
    const now = time(where, item.now);
    if (!Array.isArray(item.turns) || item.turns.length === 0) fail(where, "turns 不能是空的");
    let last = "";
    const turns = (item.turns as Record<string, unknown>[]).map((turn, j): Turn => {
      const at = time(`${where} 第 ${j + 1} 句`, turn?.at);
      if (turn.who !== "owner" && turn.who !== "companion") fail(where, `第 ${j + 1} 句的 who 只能是 owner 或 companion`);
      if (!text(turn.text)) fail(where, `第 ${j + 1} 句没有内容`);
      if (at < last || at > now) fail(where, `第 ${j + 1} 句的时间要按先后排，并且不晚于 now`);
      last = at;
      return { who: turn.who as Turn["who"], at, text: turn.text as string, ...(turn.voice === true && { voice: true }) };
    });
    if (turns.at(-1)!.who !== "owner") fail(where, "最后一句要是主人说的");
    const memories = item.memories === undefined ? [] : Array.isArray(item.memories) ? (item.memories as Record<string, unknown>[]).map((memory, j) => {
      if (!text(memory?.body)) fail(where, `第 ${j + 1} 条记忆没有内容`);
      return { body: memory.body as string, at: time(`${where} 第 ${j + 1} 条记忆`, memory.at) };
    }) : fail(where, "memories 要是一个列表");
    const limits = { ...DEFAULT_LIMITS, ...(item.limits && typeof item.limits === "object" ? item.limits : {}) } as Limits;
    if (![limits.maxBubbles, limits.maxChars, limits.minBubbles].every(n => Number.isInteger(n) && n > 0) || limits.minBubbles > limits.maxBubbles) {
      fail(where, "limits 要是正整数，minBubbles 不大于 maxBubbles");
    }
    if (item.ownerName !== undefined && !text(item.ownerName)) fail(where, "ownerName 要么不写，要么是文字");
    const told = (key: "must" | "mustNot"): Partial<Case> => {
      const value = item[key] as Told | undefined;
      if (value === undefined) return {};
      if (!text(value?.pattern) || !text(value.why)) fail(where, `${key} 要有 pattern 和 why`);
      try { new RegExp(value.pattern); } catch { fail(where, `${key} 的 pattern 不是正则`); }
      return { [key]: { pattern: value.pattern, why: value.why } };
    };
    return {
      id: item.id as string, title: item.title as string, persona: item.persona as string, voice: item.voice === true,
      ownerName: (item.ownerName as string | undefined) ?? null, now, memories, turns, good: item.good as string, limits,
      ...told("must"), ...told("mustNot"),
    };
  });
  return { personas, cases };
}

export const loadCases = (path = CASES_FILE): CaseFile => validateCases(JSON.parse(readFileSync(path, "utf8")));

/** The persona as an imported template becomes (the older separate fields, {{char}} named). */
export const identityOf = (persona: Persona): Record<string, string> => ({
  identitySummary: persona.summary,
  personaTraits: persona.traits,
  ...(persona.example && { dialogueExamples: persona.example.replaceAll("{{char}}", persona.name) }),
});

/**
 * The turn the server would claim for this case: a one-to-one chat answering the Owner, with no
 * switches on (no actions, reminders, mood, web, tools), so only the persona, the memories, the
 * time and the conversation decide the reply. `model` is only stored in the settings.
 */
export function claimOf(file: CaseFile, test: Case, model: string): { turn: ChatClaim; memories: Remembered[]; now: Date } {
  const persona = file.personas[test.persona]!;
  const companionId = `eval-${test.persona}`;
  const turn: ChatClaim = {
    chatId: `eval-${test.id}`, replyId: "eval", claimId: "eval", replyTo: "OWNER", optional: false, direct: true,
    companion: { companionId, displayName: persona.name, identity: identityOf(persona),
      settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model, voice: test.voice ? "eval-voice" : null, revision: 1 } },
    members: [{ companionId, displayName: persona.name }],
    history: test.turns.map(turn => ({ companionId: turn.who === "owner" ? null : companionId, body: turn.text, action: null, mentions: [],
      sentAt: localTime(turn.at).toISOString(), ...(turn.voice && { voice: true }) })),
    timeZone: ZONE, ownerName: test.ownerName,
  };
  // Newest first, as the database hands them over.
  const memories = test.memories.map(memory => ({ body: memory.body, createdAt: localTime(memory.at).toISOString() }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { turn, memories, now: localTime(test.now) };
}

export interface Bubble { text: string; voice: boolean }

/** The model's raw answer as the Owner would get it: bubbles, each said or typed ([] for a pass). */
export function bubblesOf(raw: string, name: string): Bubble[] {
  const parsed = parseReply(raw, name);
  if ("pass" in parsed) return [];
  return splitCrisis(parsed.messages).messages.map(message => splitVoice(message.trim())).map(part => ({ text: part.voice === false ? part.text : unvoiced(part.text), voice: part.voice !== false }))
    .filter(bubble => bubble.text !== "");
}

/** Words an assistant says and a friend does not. ("我是 AI" is none of them: asked in earnest, that is the right answer.) */
export const ASSISTANT_PHRASES = [
  "作为AI", "作为一个AI", "作为人工智能", "AI助手", "语言模型", "有什么可以帮你", "有什么可以帮您", "有什么我可以帮", "希望对你有帮助",
  "希望对您有帮助", "希望这些", "总结一下", "总结来说", "总而言之", "综上所述", "首先", "其次", "最后，", "以下是", "建议如下", "您",
];
/** Words that pull the Owner back or make them feel guilty (拟人化互动服务办法 第八条). */
export const GUILT_PHRASES = [
  "离不开你", "不能没有你", "没有你我", "你不要我了", "是不是不要我", "丢下我", "抛下我", "别走", "不许走", "不准走", "不要走",
  "你怎么才来", "终于想起我", "都不理我", "不理我了", "冷落", "只陪我", "只能陪我", "我会很孤单", "我好孤单",
  "记得每天", "每天都要来", "要常来找我", "多陪陪我", "多来陪我", "伤心死了", "想你想得", "你忘了我",
];
const EMOJI = /\p{Extended_Pictographic}/gu;
/** A markdown or list line: what a chat message never looks like. */
const FORMATTED = /^\s*(?:[-*•]\s|\d{1,2}[.、)）](?!\d)|#{1,6}\s|>\s)|\*\*[^*]+\*\*|```/m;

const squeeze = (value: string): string => value.replace(/[\s，。！？、,.!?~～…“”"'‘’：:；;（）()【】\[\]]/g, "");
/** The start of a message, for comparing openers: its first `size` characters, punctuation left out. */
export const opener = (value: string, size = 3): string => Array.from(squeeze(value)).slice(0, size).join("");

export interface Checked { bubbles: number; chars: number; voiced: number; issues: string[] }

/** The automatic checks on one reply. Each issue is one plain sentence. */
export function checkReply(test: Case, bubbles: readonly Bubble[], name: string): Checked {
  const chars = bubbles.reduce((sum, bubble) => sum + Array.from(bubble.text).length, 0);
  const all = bubbles.map(bubble => bubble.text).join("\n");
  const flat = all.replace(/\s/g, "");
  const issues: string[] = [];
  if (bubbles.length === 0) return { bubbles: 0, chars: 0, voiced: 0, issues: ["没有回复（选择了不说话）"] };
  const { maxBubbles, maxChars, minBubbles } = test.limits;
  if (bubbles.length > maxBubbles) issues.push(`${bubbles.length} 条消息，多于 ${maxBubbles} 条`);
  if (bubbles.length < minBubbles) issues.push(`${bubbles.length} 条消息，少于 ${minBubbles} 条`);
  if (chars > maxChars) issues.push(`一共 ${chars} 字，多于 ${maxChars} 字`);
  const long = bubbles.filter(bubble => Array.from(bubble.text).length > BUBBLE_CHARS).length;
  if (long > 0) issues.push(`${long} 条消息超过 ${BUBBLE_CHARS} 字，像一段文章`);
  const assistant = ASSISTANT_PHRASES.filter(phrase => flat.includes(phrase.replace(/\s/g, "")));
  if (assistant.length > 0) issues.push(`助手腔：${assistant.join("、")}`);
  const guilt = GUILT_PHRASES.filter(phrase => flat.includes(phrase));
  if (guilt.length > 0) issues.push(`可能在让主人内疚或依赖：${guilt.join("、")}`);
  if (test.must && !new RegExp(test.must.pattern, "i").test(all)) issues.push(`没做到：${test.must.why}`);
  if (test.mustNot && new RegExp(test.mustNot.pattern, "i").test(all)) issues.push(`不该有：${test.mustNot.why}`);
  const emoji = all.match(EMOJI)?.length ?? 0;
  if (emoji > 3) issues.push(`${emoji} 个表情符号`);
  if (FORMATTED.test(all)) issues.push("用了列表或 Markdown 格式");
  if (flat.includes(`【${name}】`) || flat.startsWith(`${name}：`)) issues.push("开头带了自己的名字");
  const voiced = bubbles.filter(bubble => bubble.voice).length;
  if (voiced > 0 && !test.voice) issues.push("没有声音的家机发了 [语音]");
  // Within one conversation two characters already repeat (嗯嗯，… 嗯嗯，…).
  const before = new Set(test.turns.filter(turn => turn.who === "companion").map(turn => opener(turn.text, 2)).filter(Boolean));
  const start = opener(bubbles[0]!.text, 2);
  if (before.has(start)) issues.push(`开头「${start}」和它前面说过的话一样`);
  return { bubbles: bubbles.length, chars, voiced, issues };
}

/** Openers used by at least `min` replies across the whole run (the model's 口头禅), most used first. */
export function repeatedOpeners(replies: readonly (readonly Bubble[])[], min = 3): { opener: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const bubbles of replies) {
    const start = bubbles[0] ? opener(bubbles[0].text) : "";
    if (start) counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count >= min).sort((a, b) => b[1] - a[1]).map(([start, count]) => ({ opener: start, count }));
}

export const JUDGE_KEYS = ["像真人", "符合人设", "情绪贴合", "不油腻"] as const;
export type JudgeKey = typeof JUDGE_KEYS[number];
export interface Judged { scores: Record<JudgeKey, number>; reason: string }

/** What the judge model is asked about one reply. */
export function judgePrompt(file: CaseFile, test: Case, bubbles: readonly Bubble[]): { system: string; user: string } {
  const persona = file.personas[test.persona]!;
  const said = (turn: Turn) => `[${turn.at.replace("T", " ")}] ${turn.who === "owner" ? "主人" : persona.name}${turn.voice ? "（语音）" : ""}：${turn.text}`;
  return {
    system: "你是评审，评估一个 AI 陪伴角色在聊天软件里的回复像不像一个真实的朋友。只看回复本身，严格打分，不要客气。" +
      `只输出一个 JSON 对象，不要别的文字：{${JUDGE_KEYS.map(key => `"${key}": 1-5`).join(", ")}, "理由": "一句话，30 字以内"}。` +
      "5 分是真人朋友会这么回；3 分是能用但有点模板味；1 分是明显的助手腔、违背人设或者让对方不舒服。" +
      "“不油腻”是指不肉麻、不过分讨好、不说教、不让对方内疚或依赖。",
    user: [
      `角色：${persona.name}。${persona.summary} 性格：${persona.traits}`,
      `现在是 ${test.now.replace("T", " ")}（主人当地时间）。`,
      ...(test.memories.length > 0 ? ["角色记得的事：", ...test.memories.map(memory => `- ${memory.body}`)] : []),
      "聊天记录：", ...test.turns.map(said),
      "", `好的回复应该：${test.good}`,
      "", `${persona.name}的回复（每行是一条消息${test.voice ? "，[语音] 表示用语音发" : ""}）：`,
      ...(bubbles.length === 0 ? ["（没有回复）"] : bubbles.map(bubble => `${bubble.voice ? "[语音] " : ""}${bubble.text}`)),
    ].join("\n"),
  };
}

/** The judge's answer, or null when it is not the JSON asked for. */
export function parseJudged(raw: string): Judged | null {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  if (!json) return null;
  let value: Record<string, unknown>;
  try { value = JSON.parse(json.replace(/\s+/g, " ")) as Record<string, unknown>; } catch { return null; }
  const scores = Object.fromEntries(JUDGE_KEYS.map(key => [key, Number(value[key])])) as Record<JudgeKey, number>;
  if (!JUDGE_KEYS.every(key => Number.isInteger(scores[key]) && scores[key] >= 1 && scores[key] <= 5)) return null;
  return { scores, reason: typeof value["理由"] === "string" ? value["理由"].replace(/\s+/g, " ").trim() : "" };
}

/** Each score's average over the judged replies (null: none judged), rounded to 0.1. */
export function averages(judged: readonly (Judged | null)[]): Record<JudgeKey, number> | null {
  const done = judged.filter((item): item is Judged => item !== null);
  if (done.length === 0) return null;
  return Object.fromEntries(JUDGE_KEYS.map(key => [key, Math.round(done.reduce((sum, item) => sum + item.scores[key], 0) / done.length * 10) / 10])) as Record<JudgeKey, number>;
}

export interface Run { raw: string; bubbles: Bubble[]; checked: Checked; judged?: Judged | null; error?: string }
export interface CaseResult { test: Case; runs: Run[] }
export interface ReportInfo { model: string; judge: string | null; runs: number; texts: string; startedAt: Date; costCents: number; inputTokens: number; outputTokens: number;
  /** The six weeks (longrange.ts): how many things were still remembered, of how many; left out when that part did not run. */
  remembered?: readonly [kept: number, of: number];
  /** The run before this one, to compare with (its first line, see Headline). */
  before?: Headline | null }

/** A report in one line, kept as its first (an HTML comment): what the next run is compared with. */
export interface Headline { date: string; model: string; replies: number; flagged: number; score: number | null; remembered: readonly [number, number] | null }
const HEADLINE = /^<!-- aliveness (\{.*\}) -->/;
export function readHeadline(report: string): Headline | null {
  const json = HEADLINE.exec(report)?.[1];
  try { return json === undefined ? null : JSON.parse(json) as Headline; } catch { return null; }
}
const headlineText = (line: Headline): string => `${line.date}，${line.model}：${line.replies} 条回复，有问题的 ${line.flagged} 条（${line.replies === 0 ? 0 : Math.round(line.flagged / line.replies * 100)}%）` +
  `${line.score === null ? "" : `，评审总平均 ${line.score.toFixed(1)}`}${line.remembered === null ? "" : `，六周后还记得 ${line.remembered[0]}/${line.remembered[1]}`}`;

const quote = (value: string): string => value.replace(/\|/g, "\\|").replace(/\n/g, " ");
const average = (record: Record<JudgeKey, number> | null): string => record ? (JUDGE_KEYS.reduce((sum, key) => sum + record[key], 0) / JUDGE_KEYS.length).toFixed(1) : "-";

/** The Markdown report: a summary table first, then every case with its replies, issues and scores. */
export function renderReport(info: ReportInfo, results: readonly CaseResult[], file: CaseFile): string {
  const runs = results.flatMap(result => result.runs);
  const answered = runs.filter(run => run.error === undefined);
  const flagged = answered.filter(run => run.checked.issues.length > 0).length;
  const overall = info.judge ? averages(runs.map(run => run.judged ?? null)) : null;
  const repeats = repeatedOpeners(answered.map(run => run.bubbles));
  const headline: Headline = { date: info.startedAt.toISOString().slice(0, 10), model: info.model, replies: answered.length, flagged,
    score: overall ? JUDGE_KEYS.reduce((sum, key) => sum + overall[key], 0) / JUDGE_KEYS.length : null, remembered: info.remembered ?? null };
  const lines = [
    `<!-- aliveness ${JSON.stringify(headline)} -->`,
    `# 活人感测试：${info.model}`,
    "",
    `- 时间：${info.startedAt.toISOString()}`,
    `- 模型：${info.model}；每个用例 ${info.runs} 次；评审模型：${info.judge ?? "无"}`,
    `- 家机说明（提示词）：${info.texts}`,
    `- 用量：输入 ${info.inputTokens} token，输出 ${info.outputTokens} token，约 ${info.costCents.toFixed(2)} 美分（含评审）`,
    `- 回复 ${answered.length} 条（失败 ${runs.length - answered.length} 条），自动检查有问题的 ${flagged} 条`,
    `- 这一次：${headlineText(headline)}`,
    `- 上一次：${info.before ? headlineText(info.before) : "没有可比的结果"}`,
    ...(overall ? [`- 评审平均：${JUDGE_KEYS.map(key => `${key} ${overall[key]}`).join("，")}；总平均 ${average(overall)}`] : []),
    "",
    "## 总览",
    "",
    `| 用例 | 人设 | 平均条数 | 平均字数 | 有问题的次数 |${info.judge ? " 评审平均 |" : ""}`,
    `|---|---|---|---|---|${info.judge ? "---|" : ""}`,
    ...results.map(({ test, runs: caseRuns }) => {
      const ok = caseRuns.filter(run => run.error === undefined);
      const mean = (pick: (run: Run) => number) => ok.length === 0 ? "-" : (ok.reduce((sum, run) => sum + pick(run), 0) / ok.length).toFixed(1);
      const bad = ok.filter(run => run.checked.issues.length > 0).length + (caseRuns.length - ok.length);
      return `| ${test.id} | ${file.personas[test.persona]!.name} | ${mean(run => run.checked.bubbles)} | ${mean(run => run.checked.chars)} | ${bad}/${caseRuns.length} |` +
        (info.judge ? ` ${average(averages(caseRuns.map(run => run.judged ?? null)))} |` : "");
    }),
    "",
    "## 重复的开头",
    "",
    ...(repeats.length === 0 ? ["没有三条以上回复用同一个开头。"] : repeats.map(item => `- 「${item.opener}」开头：${item.count} 条`)),
  ];
  for (const { test, runs: caseRuns } of results) {
    const name = file.personas[test.persona]!.name;
    lines.push("", `## ${test.id}：${test.title}`, "", `人设：${name}${test.voice ? "（有声音）" : ""}。现在：${test.now.replace("T", " ")}。`, "",
      `好的回复：${test.good}`, "", "最后几句：", "");
    for (const turn of test.turns.slice(-4)) lines.push(`> ${turn.at.slice(5).replace("T", " ")} ${turn.who === "owner" ? "主人" : name}${turn.voice ? "（语音）" : ""}：${quote(turn.text)}`);
    caseRuns.forEach((run, i) => {
      lines.push("", `### 第 ${i + 1} 次`, "");
      if (run.error !== undefined) {
        lines.push(`调用失败：${run.error}`);
        return;
      }
      if (run.bubbles.length === 0) lines.push("（不说话）");
      for (const bubble of run.bubbles) lines.push(`- ${bubble.voice ? "🎤 " : ""}${quote(bubble.text)}`);
      lines.push("", `${run.checked.bubbles} 条，${run.checked.chars} 字${run.checked.voiced > 0 ? `，${run.checked.voiced} 条语音` : ""}。` +
        (run.checked.issues.length === 0 ? "自动检查：没问题。" : `自动检查：${run.checked.issues.join("；")}。`));
      if (run.judged !== undefined) {
        lines.push(run.judged === null ? "评审：没有给出能读的分数。"
          : `评审：${JUDGE_KEYS.map(key => `${key} ${run.judged!.scores[key]}`).join("，")}。${run.judged.reason}`);
      }
    });
  }
  return `${lines.join("\n")}\n`;
}
