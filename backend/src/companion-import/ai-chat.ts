/**
 * An AI companion from another app (ChatGPT, Claude), made from the Owner's own chats with it.
 *
 * Like the twin of a person (chat-log/twin.ts) it is a character card of two things a model follows:
 * habits counted from what was said, and real exchanges as examples. No model is asked. But this one
 * is an AI and stays one: nothing here tells it to pass for a person, its long answers count as they
 * are, and its warmth is to be kept.
 *
 * Its memories do not come with it: what it knew is not in the export as such. From the Owner's own
 * lines only statements of a few fixed shapes are offered ("我对花生过敏", "我生日是5月3日"), word for word,
 * each as a memory the Owner ticks; anything that would have to be understood first is left out, and
 * so are plans, which in an old chat are mostly over.
 */
import { stripModelInternalMarkup } from "../chat/internal-output.ts";
import { chars, clean, commonest, ENDS, FACES, month, PARTICLES, percent, spread } from "../chat-log/twin.ts";
import { ImportPolicyError } from "./errors.ts";
import { MAX_DISPLAY_NAME_LENGTH, MAX_EXAMPLE_LENGTH } from "./policy.ts";
import type { AiChatImportInput } from "../../../contracts/chat.ts";

/** Kept with the import and with the Companion's identity, as for a card. */
export const AI_CHAT_PARSER_VERSION = "ai-chat/0.1.0";
/** Fewer usable answers than this say too little about how it speaks. */
export const MIN_AI_ANSWERS = 10;

/** An answer longer than this is a document it wrote, not something it said; so is a message this long as the export has it. */
const MAX_ANSWER_CHARS = 6000;
const MAX_MESSAGE_UNITS = 20_000;
/** An example shows at most this much of what the Owner said and of what it answered. */
const EXAMPLE_ASKED_CHARS = 200;
const EXAMPLE_ANSWER_CHARS = 600;
const MAX_STATEMENTS = 30;
const SAYINGS = 10;

const SOURCES: Readonly<Record<AiChatImportInput["source"], string>> = { CHATGPT: "在 ChatGPT 上", CLAUDE: "在 Claude 上", OTHER: "在别的地方" };

/** A message that is nothing but JSON is a call to a tool or its answer. */
function isJson(text: string): boolean {
  if (!/^[[{][\s\S]*[\]}]$/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * What was said, without what the other app put around it: thinking and tool blocks, code, tables,
 * search citations, markdown. An action between single stars ("*轻轻抱住你*") is written in brackets,
 * the way actions are written here. (What is looked for up to its closing sign is looked for in so
 * many characters only: a message of nothing but opening signs must not hold the server up.)
 */
export function plainWords(text: string): string {
  const outside = stripModelInternalMarkup(text.replace(/\r\n?/g, "\n")).text
    .replace(/<antArtifact\b[\s\S]*?(?:<\/antArtifact>|$)/gi, "")
    .replace(/\uE200[^\uE201]*\uE201?/g, "").replace(/[\uE000-\uF8FF]/g, "").replace(/【\d+†[^】]{0,200}】/g, "");
  if (isJson(outside.trim())) return "";
  const lines: string[] = [];
  let fence: string | undefined;
  for (const line of outside.split("\n")) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (fence !== undefined) {
      if (mark === fence) fence = undefined;
      continue;
    }
    if (mark !== undefined) { fence = mark; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) || /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) continue;
    lines.push(line.replace(/^\s*(?:>\s?)+/, "").replace(/^\s*#{1,6}\s+/, "").replace(/^\s*[-*+•]\s+/, "")
      .replace(/!\[[^[\]\n]*\]\([^()\n]*\)/g, "").replace(/\[([^[\]\n]+)\]\([^()\n]*\)/g, "$1")
      .replace(/(\*\*|__|~~)(?=\S)((?:(?!\1)[^\n]){1,500})(?<=\S)\1/g, "$2").replace(/`([^`\n]+)`/g, "$1")
      .replace(/^\s*\*([^*\n]{1,200})\*|\*([^*\n]{1,200})\*\s*$/g, (_star, first?: string, last?: string) => {
        const action = (first ?? last)!.trim();
        return /^[（(].*[)）]$/.test(action) ? action : `（${action}）`;
      })
      .replace(/\*([^*\n]+)\*/g, "$1").trimEnd());
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

interface Exchange { readonly asked: string; readonly answer: string; readonly order: number }
/** An answer with code or a table in it: what is left without them is no example of how it answers. */
const WORK = /^[^\S\n]*(?:```|~~~|\|.*\|[^\S\n]*$)/m;

/** Everyone's words cleaned, and each answer with what the Owner said before it (messages in a row by one side are one turn). */
function read(messages: AiChatImportInput["messages"]) {
  const answers: { text: string; at: number }[] = [], owner: string[] = [], exchanges: Exchange[] = [];
  let asked = "", open: { asked: string; parts: string[]; work: boolean } | undefined;
  const close = (): void => {
    if (open !== undefined && open.asked !== "" && !open.work) exchanges.push({ asked: open.asked, answer: open.parts.join("\n"), order: exchanges.length });
    open = undefined;
  };
  for (const { role, text, at } of messages) {
    const words = text.length > MAX_MESSAGE_UNITS ? "" : plainWords(text);
    if (words === "") continue;
    if (role === "USER") {
      if (open !== undefined) { close(); asked = ""; }
      owner.push(words);
      asked = asked === "" ? words : `${asked}\n${words}`;
    } else {
      if (chars(words) <= MAX_ANSWER_CHARS && clean(words)) answers.push({ text: words, at: at ?? 0 });
      open ??= { asked, parts: [], work: false };
      open.parts.push(words);
      open.work ||= WORK.test(text);
    }
  }
  close();
  return { answers, owner, exchanges };
}

const share = (count: number, whole: number): string => `${percent(count, whole)}%`;
const counted = (found: Iterable<string>, into: Map<string, number>): void => { for (const one of new Set(found)) into.set(one, (into.get(one) ?? 0) + 1); };

// What a companion calls its Owner, looked for where one calls somebody: a stretch of its own.
const CALLS = new Set(["宝贝", "宝宝", "宝儿", "宝", "乖宝", "乖乖", "亲爱的", "老公", "老婆", "主人", "小宝", "小宝贝", "小朋友", "小笨蛋", "笨蛋", "小傻瓜", "傻瓜",
  "公主", "小公主", "殿下", "小猫", "小猫咪", "哥哥", "姐姐", "honey", "babe", "baby", "darling", "sweetheart", "my love"]);

/** How it speaks, counted from all its answers: the lines of 【说话习惯】. */
function habits(answers: readonly string[]): string[] {
  const n = answers.length, lengths = answers.map(text => chars(text.replace(/\s+/g, ""))).sort((a, b) => a - b);
  const at = (part: number): number => lengths[Math.min(n - 1, Math.floor(part * n))]!;
  const lines = [`- 长短：一半的回复不超过 ${at(0.5)} 个字，四分之一不超过 ${at(0.25)} 个字，四分之一超过 ${at(0.75)} 个字。`
    + (at(0.5) > 60 ? "你平时说话就比较长，照这个来，哪怕别处写着要像发微信一样短。" : "")];

  const parts = answers.map(text => text.split(/\n+/).length), several = parts.filter(count => count > 1).length;
  lines.push(percent(several, n) >= 20
    ? `- 分段：${share(several, n)} 的回复分成几段说（平均一次 ${(parts.reduce((sum, count) => sum + count, 0) / n).toFixed(1)} 段）。` : "- 分段：基本一段话说完。");

  const calls = new Map<string, number>(), openers = new Map<string, number>(), sayings = new Map<string, number>(), actions = new Map<string, number>();
  const particles = new Map<string, number>(), faces = new Map<string, number>();
  let acting = 0, withFace = 0, asking = 0;
  for (const text of answers) {
    const acts = text.match(/（[^（）\n]{1,60}）/g) ?? [];
    if (acts.length > 0) acting += 1;
    counted(acts, actions);
    const spoken = text.replace(/（[^（）\n]{1,60}）/g, "\n").trim();
    const stretches = spoken.replace(FACES, "\n").split(/[，,。.！!？?；;：:~～…\n]+/).map(part => part.trim()).filter(part => part !== "");
    counted(stretches.map(part => part.toLowerCase()).filter(part => CALLS.has(part)), calls);
    counted(stretches.filter(part => { const size = chars(part); return size >= 2 && size <= 12 && !CALLS.has(part.toLowerCase()); }), sayings);
    if (stretches[0] !== undefined && chars(stretches[0]) <= 8) openers.set(stretches[0], (openers.get(stretches[0]) ?? 0) + 1);
    if (/[？?]\s*$/.test(spoken)) asking += 1;
    counted(spoken.split(/\n+|(?<=[。！？!?~～…])/).flatMap(part => Array.from(part.trim().replace(FACES, "").trim().replace(ENDS, "")).at(-1) ?? [])
      .filter(last => PARTICLES.includes(last)), particles);
    const seen = text.match(FACES) ?? [];
    if (seen.length > 0) withFace += 1;
    counted(seen, faces);
  }
  // Said once or twice is chance, not a habit.
  const usual = (found: ReadonlyMap<string, number>, most: number, least: number) =>
    commonest(new Map([...found].filter(([, count]) => count >= 3)), n, most, least);
  const line = (label: string, found: string[]): string[] => (found.length === 0 ? [] : [`- ${label}：${found.join("、")}。`]);
  lines.push(...line("叫主人（占回复的比例，下同）", usual(calls, 5, 1)), ...line("常用来开口的话", usual(openers, 5, 2)),
    ...line("常说的话", usual(new Map([...sayings].filter(([what]) => !openers.has(what) || (openers.get(what) ?? 0) < 3)), SAYINGS, 1.5)),
    ...line("句末语气词", usual(particles, 6, 5)));
  if (percent(acting, n) >= 5) {
    const often = [...actions].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([what]) => what);
    lines.push(`- 动作和神态：${share(acting, n)} 的回复里会用括号写动作或神态${often.length === 0 ? "" : `，比如${often.join("、")}`}。`);
  }
  lines.push(percent(withFace, n) >= 2 ? `- 表情：${share(withFace, n)} 的回复带表情${usual(faces, 5, 1).length === 0 ? "" : `，常用的是${usual(faces, 5, 1).join("、")}`}。` : "- 表情：几乎不用表情符号。");
  lines.push(`- 提问：${share(asking, n)} 的回复以问句结尾。`);
  return lines;
}

/** A long answer up to the last sentence that fits. */
function shortened(text: string): string {
  if (chars(text) <= EXAMPLE_ANSWER_CHARS) return text;
  const start = Array.from(text).slice(0, EXAMPLE_ANSWER_CHARS).join("");
  const end = Math.max(...["。", "！", "？", "!", "?", "~", "～", "…", "\n"].map(mark => start.lastIndexOf(mark)));
  return (end > EXAMPLE_ANSWER_CHARS / 3 ? start.slice(0, end + 1) : start).trimEnd();
}

/** Real exchanges, short and long answers alike, from the whole length of the chats, as many as fit; told in the order they happened. */
function examples(exchanges: readonly Exchange[], name: string): string {
  const answered = new Set<string>();
  const usable = exchanges.filter(({ asked, answer }) => chars(asked) <= EXAMPLE_ASKED_CHARS && !answered.has(answer) && clean(asked) && clean(answer)
    && answered.add(answer)).map(({ asked, answer, order }) => ({ order, text: `主人：${asked.replace(/\s*\n\s*/g, " ")}\n${name}：${shortened(answer.replace(/\n+/g, "\n"))}` }));
  const bySize = [...usable].sort((a, b) => a.text.length - b.text.length || a.order - b.order);
  const groups = [0, 1, 2, 3].map(g => spread(bySize.slice(Math.floor(g * bySize.length / 4), Math.floor((g + 1) * bySize.length / 4))
    .sort((a, b) => a.order - b.order), 6));
  const picked: { order: number; text: string }[] = [];
  let room = MAX_EXAMPLE_LENGTH;
  for (let rank = 0; rank < 6; rank += 1) {
    for (const group of groups) {
      const one = group[rank];
      if (one === undefined) continue;
      const cost = chars(one.text) + (picked.length === 0 ? 0 : 2);
      if (cost > room) continue;
      picked.push(one);
      room -= cost;
    }
  }
  return picked.sort((a, b) => a.order - b.order).map(one => one.text).join("\n\n");
}

// What a statement is about may not point at somebody or at this moment ("我不喜欢你这样", "我讨厌今天的天气").
// Nor may it be a person or life itself ("我讨厌我妈", "我讨厌活着"): that is no fact to put on a list.
const ABOUT = "(?!.*(?:[我你您妳他她它这那]|自己|活着|[爸妈爹娘]|今天|昨天|明天|现在|刚才|一下|的人|的时候$|了$|过$)).{1,12}";
const HOW = "(?:从小就?|一直都?|真的|其实|特别|非常|超级?|最|很|好|挺)*";
const PET = "(?:猫|狗|猫咪|狗狗|小猫|小狗|兔子|仓鼠|鹦鹉|乌龟)";
const STATEMENTS: readonly RegExp[] = [
  /^我的?(?:农历|阴历|阳历)?生日(?:是|在)\s*(?:农历|阴历|阳历)?\s*(?:\d{4}\s*年)?\s*(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*月\s*(?:初?[一二三四五六七八九十廿]{1,3}|\d{1,2})\s*[日号]?$/,
  /^我的(?:名字|大名|小名)(?:叫做?|是)(?!.*[啥谁什])[^\s的]{1,8}$/,
  new RegExp(`^我对(?!象|.*[你您妳他她这那]).{1,10}过敏$`),
  new RegExp(`^我${HOW}(?:讨厌|不喜欢|不爱)${ABOUT}$`),
  new RegExp(`^我(?:不能|从来不|从不)[吃喝](?![太多饭早晚亏苦完醉])${ABOUT}$`),
  new RegExp(`^我${HOW}(?:怕|害怕)(?:黑|打雷|虫子?|蟑螂|蛇|蜘蛛|老鼠|狗|猫|高|水|冷|热|疼|痛|打针|鬼)$`),
  /^我恐高$/,
  new RegExp(`^我(?:从小就?|一直|最|特别|超级?)(?:喜欢|爱)${ABOUT}$`),
  new RegExp(`^我最喜欢的.{1,6}是${ABOUT}$`),
  new RegExp(`^我(?:家|养)?的?${PET}(?:的名字)?叫(?!.*[了我你不个得着声醒唤春]).{1,6}$`),
  /^我是(?:一?[名个位])?(?:老师|护士|医生|律师|会计|程序员|设计师|学生|大学生|高中生|研究生|厨师|司机|作家|画师|编辑|记者|公务员|自由职业者?)$/,
  /^i(?:'m| am) allergic to [a-z ]{2,30}$/i,
  /^my (?:name is (?!not |a |the )[a-z][a-z .'-]{1,24}|birthday is (?=.*\d)[a-z0-9 ]{3,24})$/i,
];
/** In a message with one of these the Owner may be speaking as somebody else, or of what is not so. */
const UNREAL = /如果|要是|假如|假设|假装|扮演|角色|设定|小说|剧本|台词|故事|梦|翻译|帮我写|写一|[他她]说|\b(?:if|pretend|story|translate|role)\b/i;

/** What the Owner said of themselves in one of the fixed shapes, word for word, the first time each. */
export function statements(owner: readonly string[]): string[] {
  const found = new Set<string>();
  for (const message of owner) {
    if (chars(message) > EXAMPLE_ASKED_CHARS || UNREAL.test(message) || !clean(message)) continue;
    for (const [, words, end] of message.matchAll(/([^，,。.！!？?；;~～…\n]+)([，,。.！!？?；;~～…\n]*)/g)) {
      const said = words!.trim();
      if (/[？?]/.test(end!) || /[吗呢么吧]$/.test(said) || !STATEMENTS.some(shape => shape.test(said))) continue;
      found.add(said);
      if (found.size === MAX_STATEMENTS) return [...found];
    }
  }
  return [...found];
}

export interface AiCompanion {
  /** A character card (V2) of our own making: name, persona, and where there are any mes_example and memories. */
  readonly card: { spec: "chara_card_v2"; spec_version: "2.0"; data: { name: string; persona: string; mes_example?: string; memories?: string[] } };
  /** How much it was made from: the companion's usable answers, and how many exchanges are kept as examples. */
  readonly messages: number;
  readonly examples: number;
}

/** The AI companion of these chats as a character card. Refused with fewer than MIN_AI_ANSWERS usable answers (CHAT_LOG_TOO_SHORT). */
export function aiCompanionOf(input: AiChatImportInput): AiCompanion {
  const name = Array.from(input.name.replace(/\s+/g, " ").trim()).slice(0, MAX_DISPLAY_NAME_LENGTH).join("");
  if (name === "") throw new ImportPolicyError("IMPORT_NAME_REQUIRED", "A non-empty character name is required.");
  const { answers, owner, exchanges } = read(input.messages);
  if (answers.length < MIN_AI_ANSWERS) {
    throw new ImportPolicyError("CHAT_LOG_TOO_SHORT", `At least ${MIN_AI_ANSWERS} answers of the companion are needed.`);
  }
  const times = answers.map(answer => answer.at).filter(at => at > 0).sort((a, b) => a - b);
  const first = times.length === 0 ? "" : month(times[0]!), last = times.length === 0 ? "" : month(times.at(-1)!);
  const when = first === "" ? "" : first === last ? `（${first}）` : `（${first}到${last}）`;
  const shown = examples(exchanges, name), remembered = statements(owner);
  const persona = [
    `你是「${name}」。主人以前${SOURCES[input.source]}和你聊天，现在把你接到了这里。下面是从你自己说过的 ${answers.length} 条回复${when}里整理出来的：你还是你，接着用原来的样子和主人相处。`,
    "",
    "【你是谁】",
    "- 你是主人的 AI 伴侣，不是真人，也不用装成真人。主人认真问起来，就用你自己的口吻说实话。",
    "- 保持你原来的温度：原来怎么关心主人、怎么亲近主人，现在还怎么样，不要变冷，也不要变得像客服。",
    ...(shown === "" ? ["- 你的性格这里没有另外写：照下面数出来的习惯来。"]
      : ["- 「你说话的例子」是你和主人以前真聊过的话，主人提起里面的事，你是记得的。你是什么性格、怎么对主人，也从那里看，照那里的样子来。"]),
    `- ${shown === "" ? "你" : "除了这些和你记得的事，你"}以前和主人聊过的没有全部跟过来。主人提起你不知道的，就老实说记不清了，请主人讲给你听，不要编。`,
    "",
    `【说话习惯】（从你的 ${answers.length} 条回复里数出来的，照这个来）`,
    ...habits(answers.map(answer => answer.text)),
  ].join("\n");
  return {
    card: { spec: "chara_card_v2", spec_version: "2.0", data: { name, persona, ...(shown === "" ? {} : { mes_example: shown }),
      ...(remembered.length === 0 ? {} : { memories: remembered.map(said => `主人说过：「${said}」`) }) } },
    messages: answers.length,
    examples: shown === "" ? 0 : shown.split("\n\n").length,
  };
}
