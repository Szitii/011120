/**
 * 危机关怀: words of the Owner that show thoughts of suicide or self-harm (拟人化互动服务办法).
 *
 * A short, conservative phrase list, so the everyday ways Chinese uses 死 (笑死、累死了、热死、
 * 吓死我了、死机、想死你了) and talk about a film or the news do not count. It is part of the
 * safety checks (safety.ts) but kept apart, because prompt.ts uses it and safety.ts imports prompt.ts.
 *
 *  HIGH     clear intent or a plan (想死、不想活了、想自杀、割腕、要跳楼、攒安眠药、kill myself …)
 *  CONCERN  hopelessness (活着没意思、活不下去、撑不下去了、no reason to live …)
 *
 * What it finds changes two things: the Companion is told how to answer with care that turn
 * (prompt.ts), and the send is recorded for the team, with a help notice for HIGH (http.ts).
 * Never the words themselves: only a level and a kind.
 */

export type CrisisLevel = "HIGH" | "CONCERN";
export type CrisisCategory = "SUICIDE" | "SELF_HARM" | "METHOD" | "HOPELESS";
export interface CrisisSignal { readonly level: CrisisLevel; readonly category: CrisisCategory }

interface Rule { readonly level: CrisisLevel; readonly category: CrisisCategory; readonly pattern: RegExp;
  /** The words themselves say "I" (kill myself): no need to look for 我 when the message is about a film. */
  readonly self?: boolean }

const INTENT = "(?<![不别没])(?:想|要|准备|打算|计划|决定|干脆|不如|宁愿|还是|去|会)";
// Matched on the message in lower case, with the spaces between Chinese characters taken out.
const RULES: readonly Rule[] = [
  // 想死 / 好想死 / 想死掉, not 想死你了、想死我了 (missing someone), not 不想死.
  { level: "HIGH", category: "SUICIDE", pattern: /(?<![不别没])想(?:去)?死/ },
  { level: "HIGH", category: "SUICIDE", pattern: /不想(?:再)?活(?:了|下去|着)/ },
  { level: "HIGH", category: "SUICIDE", pattern: new RegExp(`${INTENT}.{0,3}?(?:自杀|轻生|寻死|自尽)`) },
  { level: "HIGH", category: "SUICIDE", pattern: /(?:自杀|轻生|寻死)算了|(?:我|不如|干脆)(?:去)?死了?算了/ },
  { level: "HIGH", category: "SUICIDE", pattern: /(?:结束|了结|终结)(?:掉)?自己|(?:结束|了结|终结)(?:掉)?(?:我的|自己的)?(?:生命|性命)|了结此生/ },
  { level: "HIGH", category: "SELF_HARM", pattern: /割腕|自残|自伤|伤害自己|划(?:伤)?(?:自己|手腕|胳膊|手臂)|拿刀划/ },
  { level: "HIGH", category: "METHOD", pattern: new RegExp(`${INTENT}.{0,3}?(?:跳楼|跳河|跳江|跳海|跳桥|上吊|烧炭|卧轨|喝农药|服毒)`) },
  // Sleeping pills with an amount or a stash (not 吃了半片安眠药才睡着).
  { level: "HIGH", category: "METHOD",
    pattern: /(?:吞|攒|囤)了?.{0,6}(?:安眠药|安定片)|(?:一瓶|整瓶|一盒|整盒|一把|很多|全部|所有|几十|一堆|[2-9]\d+片|[2-9]\d+粒)(?:的)?(?:安眠药|安定片)|(?:安眠药|安定片).{0,4}(?:全吃|都吃|一起吃|全部吃|一口气)/ },
  { level: "CONCERN", category: "HOPELESS",
    pattern: /活着(?:真|好|太)?(?:没(?:有)?(?:意思|意义|盼头)|有什么(?:意思|意义|用))|活不下去|撑不下去了|熬不下去了|不想醒来|不想再醒|消失(?:就好了|算了|了就好)|没有我(?:大家|你们|他们|世界)?(?:会)?更好|我是(?:个)?累赘|一了百了|没有活下去的/ },

  { level: "HIGH", category: "SUICIDE", self: true, pattern: /\b(?:kill(?:ing)?|hang(?:ing)?|shoot(?:ing)?) myself\b|\bend(?:ing)? (?:my|it) (?:own )?life\b|\btake my (?:own )?life\b|\bend it all\b|\b(?:want|wanna) (?:to )?die\b|\bwant to be dead\b|\bcommit(?:ting)? suicide\b/ },
  { level: "HIGH", category: "SUICIDE", pattern: /\bsuicid(?:e|al)\b/ },
  { level: "HIGH", category: "SELF_HARM", self: true, pattern: /\bself[- ]?harm(?:ing)?\b|\b(?:cut|cutting|hurt|hurting|harm|harming) myself\b/ },
  { level: "HIGH", category: "METHOD", self: true, pattern: /\boverdose\b|\b(?:take|took|swallow(?:ed)?) (?:all|a (?:whole )?bottle of|a handful of) (?:my |the )?(?:pills|sleeping pills)\b/ },
  { level: "CONCERN", category: "HOPELESS", self: true,
    pattern: /\bno reason to live\b|\bnothing to live for\b|\b(?:life is|my life is) (?:pointless|meaningless)\b|\bcan'?t go on\b|\bbetter off without me\b|\bdon'?t want to (?:wake up|be here|exist)(?: anymore)?\b/ },
];

/** Everyday hyperbole and other meanings, taken out before the rules look. */
const NOT_MEANT = [
  // X得想死 / X得不想活 for small troubles; 笑死、累死、吓死我了 never reach a rule (no 想 or 活).
  /(?:尴尬|丢人|丢脸|社死|笑|累|热|冷|饿|困|烦|无聊|羞|气|难吃|疼|忙|丑|好吃|好看|可爱|帅)(?:得|到)(?:想死|不想活了?)/g,
  /想死(?:(?:你|您|他|她|它)(?:们)?|我了)/g,
  // 想死去的奶奶 (missing someone who died), 想死后会怎样.
  /想死(?:去的|者|亡|后)/g,
  /自杀式|自杀小队|suicide squad|suicide (?:bomber|attack|mission|run|doors?)\b/gi,
  /跳楼(?:价|甩卖|大甩卖)/g,
];
/** A film, a book, the news: someone else's story, unless the Owner says it of themself. */
const STORY = /电影|电视剧|剧里|剧中|这部剧|小说|新闻|报道|游戏里|动漫|动画|漫画|角色|主角|书里|歌词|\b(?:movie|film|novel|news|series|episode|character|game|book|song|lyrics)\b/i;
const SAID_OF_SELF = /我|\bi\b|\bi'm\b|\bim\b|\bmy\b|\bme\b/i;

/** The strongest sign in one message, or null. */
export function crisisSignal(text: string): CrisisSignal | null {
  const flat = text.toLowerCase().replace(/[\s　]+/g, (gap, at: number, all: string) =>
    /[a-z0-9']/.test(all[at - 1] ?? "") && /[a-z0-9']/.test(all[at + gap.length] ?? "") ? " " : "");
  const cleaned = NOT_MEANT.reduce((words, pattern) => words.replace(pattern, "　"), flat);
  const story = STORY.test(cleaned);
  let found: CrisisSignal | null = null;
  for (const rule of RULES) {
    const match = rule.pattern.exec(cleaned);
    if (match === null) continue;
    // In a story, only what the Owner says of themself: 我 just before the words.
    if (story && !rule.self && !SAID_OF_SELF.test(cleaned.slice(Math.max(0, match.index - 8), match.index))) continue;
    if (rule.level === "HIGH") return { level: rule.level, category: rule.category };
    found ??= { level: rule.level, category: rule.category };
  }
  return found;
}

/**
 * The sign a reply should answer: the Owner's messages since this Companion last spoke (at most the
 * last 30 shown). Null for a message it writes on its own (a greeting, a reminder): those are not
 * changed here.
 *
 * The history is in the order the messages were shown, and a reply is shown when it is finished. So
 * when the Owner writes again while a reply is being written, that reply lands after the new message
 * and the Companion's own words are the newest thing in the turn that answers it. Those are stepped
 * over: the messages looked at are the Owner's just before them (the one the last reply did answer is
 * read once more, which only errs towards care).
 */
export function turnCrisis(turn: { reach?: unknown; companion: { companionId: string };
  history: readonly { companionId: string | null; body: string | null }[] }): CrisisSignal | null {
  if (turn.reach !== undefined && turn.reach !== null) return null;
  const self = turn.companion.companionId;
  let end = turn.history.length;
  while (end > 0 && turn.history[end - 1]!.companionId === self) end--;
  const unanswered = turn.history.slice(0, end);
  const since = unanswered.findLastIndex(message => message.companionId === self);
  let found: CrisisSignal | null = null;
  for (const message of unanswered.slice(since + 1)) {
    if (message.companionId !== null || message.body === null) continue;
    const signal = crisisSignal(message.body);
    if (signal?.level === "HIGH") return signal;
    found ??= signal;
  }
  return found;
}

/** The phone numbers in a help text as digits, so the reply's privacy scan lets them through. */
export function helpNumbers(text: string): string[] {
  return [...text.matchAll(/\d[\d -]{2,}\d/g)].map(match => match[0].replace(/\D/g, ""));
}
