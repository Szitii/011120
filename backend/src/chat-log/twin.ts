/**
 * A Companion that talks like one person of a chat export: the "twin".
 *
 * Nothing here asks a model. What makes a model sound like a person, as far as it was measured
 * (two rounds of blind tests on 460 transcribed streams of one speaker, December 2026), is
 *   - the person's own exchanges, the same ones in every prompt, and
 *   - numbers counted from all their messages (how long, how often a question, how rare each
 *     catchphrase), which a model follows where an adjective is ignored.
 * A description of the person written by a model did not add to that, and recalling "similar" old
 * lines for each turn did not either. So the twin is a character card made of exactly those two
 * things, and it goes through the same review as any imported card (parser.ts): the Owner sees each
 * part and ticks what to keep.
 *
 * What a twin made this way does not have: what happened between the two people (memories) and
 * what the person thinks about things. Both need a model to read the export; that is not built here.
 *
 * It is not the person, and is told so first. Nor is it given their name: it is called what the
 * Owner calls it, or NEUTRAL_NAME, also where the chat itself says the name.
 */
import { ImportPolicyError } from "../companion-import/errors.ts";
import { hasActiveContent, hasCredential, hasPii, hasPromptInjection, MAX_DISPLAY_NAME_LENGTH, MAX_EXAMPLE_LENGTH } from "../companion-import/policy.ts";
import type { ChatLog } from "./parse.ts";

/** Kept with the import and with the Companion's identity (sourceManifest.parserVersion): how to tell a twin from a card. */
export const CHAT_LOG_PARSER_VERSION = "chat-log/0.1.0";
/** What a twin is called when the Owner gives it no name. */
export const NEUTRAL_NAME = "小影";
/** Fewer typed messages than this say too little about how someone writes. */
export const MIN_TWIN_MESSAGES = 30;

/** Messages of one person less than this apart were sent in one go. */
const BURST_MS = 2 * 60_000;
/** An answer later than this is the start of another conversation, not an answer. */
export const ANSWER_MS = 30 * 60_000;
/** A line of an example: longer ones are not how a chat goes, and crowd the others out. */
const EXAMPLE_LINE_CHARS = 60;
/** Catchphrases are counted on this many messages of each side at most, spread over the whole export. */
const PHRASE_MESSAGES = 12_000;
const PHRASES = 14;

export interface Turn { readonly speaker: string; readonly at: number; readonly lines: readonly string[] }
interface Exchange { readonly before: readonly string[]; readonly reply: readonly string[]; readonly chars: number }

export const chars = (text: string): number => Array.from(text).length;
export const percent = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round(100 * part / whole));
/** One decimal below ten, so a rare phrase does not read as "0%". */
const rate = (part: number, whole: number): string => {
  const value = whole === 0 ? 0 : 100 * part / whole;
  return value >= 10 ? `${Math.round(value)}%` : `${Math.max(0.1, Math.round(value * 10) / 10)}%`;
};
/** At most `count` of `list`, spread evenly over it (all of it when it is no longer). */
export const spread = <T>(list: readonly T[], count: number): T[] =>
  list.length <= count ? [...list] : Array.from({ length: count }, (_, n) => list[Math.floor((n + 0.5) * list.length / count)]!);

/** What may be shown to a model and kept: no credential, private number or address, instruction or link. */
export const clean = (text: string): boolean => !hasCredential(text) && !hasPii(text) && !hasPromptInjection(text) && !hasActiveContent(text)
  && !/\{\{|<START>|<BOT>|<USER>/i.test(text);

/** Messages in a row by one person, sent in one go (when the export says when), are one turn of several lines. */
export function turnsOf(log: ChatLog): Turn[] {
  const turns: { speaker: string; at: number; last: number; lines: string[] }[] = [];
  for (const message of log.messages) {
    const open = turns.at(-1), line = message.text.split("\n").map(part => part.trim()).filter(part => part !== "").join(" ");
    if (open !== undefined && open.speaker === message.speaker && (message.at === 0 || open.last === 0 || message.at - open.last <= BURST_MS)) {
      open.lines.push(line);
      open.last = message.at;
    } else turns.push({ speaker: message.speaker, at: message.at, last: message.at, lines: [line] });
  }
  return turns;
}

const PUNCTUATION = /[\s，。？！、,.?!~～…:：;；"“”'‘’()（）[\]【】<>《》\-—_/\\|@#$%^&*+=]/;
/** The phrases of 2 to 5 characters in a message, each once: the stretches between punctuation, cut every way. */
function phrasesOf(text: string): Set<string> {
  const found = new Set<string>();
  for (const stretch of text.split(PUNCTUATION)) {
    // Characters outside the basic plane (most emoji) are two units: such a stretch is cut by character, the others by unit, which is the same and faster.
    const letters = /[\uD800-\uDFFF]/.test(stretch) ? Array.from(stretch) : undefined, length = letters?.length ?? stretch.length;
    for (let size = 2; size <= 5; size += 1) {
      for (let at = 0; at + size <= length; at += 1) found.add(letters === undefined ? stretch.substring(at, at + size) : letters.slice(at, at + size).join(""));
    }
  }
  return found;
}

/**
 * What this person says again and again and the others in the export hardly do, each with how many
 * of their messages hold it. The others are the measure: counted alone, the commonest phrases of
 * anybody are "是不是" and "为什么". None when there is too little of the others to compare with.
 */
function catchphrases(mine: readonly string[], theirs: readonly string[]): { phrases: [phrase: string, count: number][]; none: number; of: number } {
  const own = spread(mine, PHRASE_MESSAGES), others = spread(theirs, PHRASE_MESSAGES);
  if (others.length < MIN_TWIN_MESSAGES) return { phrases: [], none: 0, of: own.length };
  const counts = new Map<string, number>();
  // Faces are counted on their own (表情): here they only part the words around them.
  const worded = (text: string): string => text.replace(FACES, " ");
  for (const text of own) for (const phrase of phrasesOf(worded(text))) counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
  const least = Math.max(4, Math.ceil(own.length * 0.004));
  const often = new Map([...counts].filter(([, count]) => count >= least));
  const elsewhere = new Map<string, number>();
  for (const text of others) for (const phrase of phrasesOf(worded(text))) if (often.has(phrase)) elsewhere.set(phrase, (elsewhere.get(phrase) ?? 0) + 1);
  // At least two and a half times as often as the others say it (two more counted for them, so one stray use decides nothing).
  const typical = [...often].filter(([phrase, count]) => count / own.length >= 2.5 * ((elsewhere.get(phrase) ?? 0) + 2) / others.length)
    .sort((a, b) => b[1] - a[1] || chars(b[0]) - chars(a[0]));
  // The longest form of a phrase stands for its parts: "是不是啊" and not also "是不是" and "不是啊".
  const kept = typical.filter(([phrase, count]) => !typical.some(([longer, more]) => longer !== phrase && longer.includes(phrase) && more >= 0.6 * count))
    .slice(0, PHRASES);
  return { phrases: kept, none: own.filter(text => !kept.some(([phrase]) => text.includes(phrase))).length, of: own.length };
}

// Looked for from where such a run begins: one tried from each of its signs takes the square of its length.
export const ENDS = /(?<![。.！!？?~～…])[。.！!？?~～…]+$/u;
export const PARTICLES = ["啊", "呀", "吧", "呢", "嘛", "哦", "噢", "啦", "哈", "呗", "捏", "耶", "哇", "喔", "嗯", "欸", "诶", "咯", "喽", "哒", "滴", "惹"];
const FACE = /\p{Extended_Pictographic}/u;
export const FACES = /\p{Extended_Pictographic}|\[[一-龥A-Za-z]{1,6}\]/gu;

/** The most frequent of `found`, as "「x」3%" of `whole`, at least `least` percent each. */
export function commonest(found: ReadonlyMap<string, number>, whole: number, most: number, least: number): string[] {
  return [...found].sort((a, b) => b[1] - a[1]).filter(([, count]) => 100 * count / whole >= least).slice(0, most)
    .map(([what, count]) => `「${what}」${rate(count, whole)}`);
}

/** How this person writes, counted from all their messages: the lines of 【说话习惯】. */
function habits(mine: readonly string[], theirs: readonly string[], myTurns: readonly Turn[]): string[] {
  const n = mine.length, lengths = mine.map(chars).sort((a, b) => a - b);
  const at = (share: number): number => lengths[Math.min(n - 1, Math.floor(share * n))]!;
  const lines = [`- 长短：一半的消息不超过 ${at(0.5)} 个字，四分之一不超过 ${at(0.25)} 个字，四分之一超过 ${at(0.75)} 个字。`];

  const several = myTurns.filter(turn => turn.lines.length >= 2).length;
  lines.push(percent(several, myTurns.length) >= 10
    ? `- 连发：${percent(several, myTurns.length)}% 的时候一次连着发两条以上（平均一次 ${(n / myTurns.length).toFixed(1)} 条）：一句话拆成几条发，不写成一大段。`
    : "- 连发：基本一次只发一条消息。");

  const ending = (test: RegExp): number => mine.filter(text => test.test(text)).length;
  const bare = n - ending(/[。.！!？?~～…，,、；;]$/u) - ending(new RegExp(`(?:${FACES.source})$`, "u"));
  const marks: [string, number][] = [["句号", ending(/[。.]$/u) - ending(/(?:\.\.|。。)$/u)], ["问号", ending(/[？?]$/u)], ["感叹号", ending(/[！!]$/u)],
    ["波浪号", ending(/[~～]$/u)], ["省略号", ending(/(?:…|\.\.|。。)$/u)]];
  const used = marks.filter(([, count]) => percent(count, n) >= 2).map(([name, count]) => `${name} ${percent(count, n)}%`);
  lines.push(`- 句尾：${percent(bare, n)}% 的消息结尾什么标点都不加${used.length === 0 ? "" : `；用到的有${used.join("、")}`}`
    + `${percent(marks[0]![1], n) < 2 ? "；几乎从不用句号" : ""}。`);

  const asks = mine.filter(text => /[？?]/.test(text) || /[吗么]$/u.test(text.replace(ENDS, ""))).length;
  lines.push(`- 提问：${percent(asks, n)}% 的消息是在问对方，其余是在说自己的事、接话或者下判断。`);

  const particles = new Map<string, number>();
  for (const text of mine) {
    const last = Array.from(text.replace(ENDS, "")).at(-1);
    if (last !== undefined && PARTICLES.includes(last)) particles.set(last, (particles.get(last) ?? 0) + 1);
  }
  const closing = commonest(particles, n, 5, 1.5);
  if (closing.length > 0) lines.push(`- 句末语气词（占消息的比例）：${closing.join("、")}。`);

  const faces = new Map<string, number>();
  let withFace = 0;
  for (const text of mine) {
    const found = new Set(text.match(FACES) ?? []);
    if (found.size > 0) withFace += 1;
    for (const face of found) faces.set(face, (faces.get(face) ?? 0) + 1);
  }
  lines.push(percent(withFace, n) >= 2
    ? `- 表情：${percent(withFace, n)}% 的消息带表情${faces.size === 0 ? "" : `，常用的是${commonest(faces, n, 5, 0.5).join("、") || "各种都有、没有特别常用的"}`}。`
    : `- 表情：几乎不用表情${mine.some(text => FACE.test(text)) ? "" : "符号"}。`);

  const said = catchphrases(mine, theirs);
  if (said.phrases.length > 0) {
    lines.push(`- 你常说、而对方很少说的说法（后面是它在你的消息里占的比例）：${said.phrases.map(([phrase, count]) => `「${phrase}」${rate(count, said.of)}`).join("、")}。`
      + `${percent(said.none, said.of)}% 的消息里这些说法一个都没有。`);
  }
  return lines;
}

/**
 * The exchanges shown to the models in every prompt (the card's example dialogue): real ones, short
 * and long in the proportion the person writes them, from the whole length of the export, as many
 * as fit. Told in the order they happened.
 */
function examples(exchanges: readonly Exchange[], name: string): string {
  const usable = exchanges.map((exchange, order) => ({ ...exchange, order }))
    .filter(exchange => exchange.reply.length <= 4 && [...exchange.before, ...exchange.reply].every(line => chars(line) <= EXAMPLE_LINE_CHARS && clean(line)));
  // Four groups of equal size by the length of the answer; from each, the same number, spread over time.
  const byLength = [...usable].sort((a, b) => a.chars - b.chars || a.order - b.order);
  const groups = [0, 1, 2, 3].map(g => spread(byLength.slice(Math.floor(g * byLength.length / 4), Math.floor((g + 1) * byLength.length / 4))
    .sort((a, b) => a.order - b.order), 12));
  const told = (exchange: Exchange): string => [...exchange.before.map(line => `主人：${line}`), ...exchange.reply.map(line => `${name}：${line}`)].join("\n");
  const picked: { order: number; text: string }[] = [];
  let room = MAX_EXAMPLE_LENGTH;
  for (let rank = 0; rank < 12; rank += 1) {
    for (const group of groups) {
      const exchange = group[rank];
      if (exchange === undefined) continue;
      const text = told(exchange), cost = chars(text) + (picked.length === 0 ? 0 : 2);
      if (cost > room) continue;
      picked.push({ order: exchange.order, text });
      room -= cost;
    }
  }
  return picked.sort((a, b) => a.order - b.order).map(pick => pick.text).join("\n\n");
}

export const month = (at: number): string => `${new Date(at).getUTCFullYear()}年${new Date(at).getUTCMonth() + 1}月`;

export interface Twin {
  /** A character card (V2) of our own making: name, persona (the one persona text) and mes_example. */
  readonly card: { spec: "chara_card_v2"; spec_version: "2.0"; data: { name: string; persona: string; mes_example?: string } };
  /** How much the twin was made from: the person's typed messages, and how many example exchanges were kept. */
  readonly messages: number;
  readonly examples: number;
}

/**
 * The twin of `speaker` (an id from `log.speakers`) as a character card. `name`: what the Companion
 * is to be called; left out, NEUTRAL_NAME and not what the export calls the person. Refused when the export has no such
 * speaker (CHAT_LOG_SPEAKER_UNKNOWN) or too few messages of theirs (CHAT_LOG_TOO_SHORT).
 */
export function twinOf(log: ChatLog, speaker: string, name?: string): Twin {
  const person = log.speakers.find(entry => entry.id === speaker);
  if (person === undefined) throw new ImportPolicyError("CHAT_LOG_SPEAKER_UNKNOWN", "The chat export has no such speaker.");
  if (person.messages < MIN_TWIN_MESSAGES) {
    throw new ImportPolicyError("CHAT_LOG_TOO_SHORT", `A twin needs at least ${MIN_TWIN_MESSAGES} typed messages of the person.`);
  }
  const called = Array.from((name ?? NEUTRAL_NAME).replace(/\s+/g, " ").trim()).slice(0, MAX_DISPLAY_NAME_LENGTH).join("");
  if (called === "") throw new ImportPolicyError("IMPORT_NAME_REQUIRED", "A non-empty character name is required.");

  // A name of one character is also an ordinary word, so it is left where it stands. (No line may grow long by it:
  // where the new name would make one, a neutral name stands in.)
  const unnamed = (line: string): string => {
    if (chars(person.name) < 2 || !line.includes(person.name)) return line;
    const parts = line.split(person.name);
    return parts.join(line.length + (parts.length - 1) * (called.length - person.name.length) <= Math.max(line.length, 2 * EXAMPLE_LINE_CHARS) ? called : NEUTRAL_NAME);
  };
  const turns = turnsOf(log).map(turn => ({ ...turn, lines: turn.lines.map(unnamed) })), myTurns = turns.filter(turn => turn.speaker === speaker);
  // Statistics leave out what may not be kept (a message with a link or a phone number): it could come back as a "catchphrase".
  const mine = myTurns.flatMap(turn => turn.lines).filter(clean), theirs = turns.filter(turn => turn.speaker !== speaker).flatMap(turn => turn.lines).filter(clean);
  if (mine.length < MIN_TWIN_MESSAGES) {
    throw new ImportPolicyError("CHAT_LOG_TOO_SHORT", `A twin needs at least ${MIN_TWIN_MESSAGES} typed messages of the person.`);
  }
  const exchanges: Exchange[] = [];
  turns.forEach((turn, n) => {
    const before = turns[n - 1];
    if (turn.speaker !== speaker || before === undefined || before.speaker === speaker) return;
    if (turn.at > 0 && before.at > 0 && turn.at - before.at > ANSWER_MS) return;
    exchanges.push({ before: before.lines.slice(-2), reply: turn.lines, chars: turn.lines.reduce((sum, line) => sum + chars(line), 0) });
  });

  const timed = log.messages.filter(message => message.speaker === speaker && message.at > 0);
  const when = timed.length === 0 ? "" : month(timed[0]!.at) === month(timed.at(-1)!.at) ? ` ${month(timed[0]!.at)}` : ` ${month(timed[0]!.at)}到${month(timed.at(-1)!.at)}`;
  const shown = examples(exchanges, called);
  const persona = [
    `你叫「${called}」，是一个 AI：你在模仿一个人说话的方式和主人聊天，但你不是那个人，也不假装是。`,
    `下面这些是从那个人和主人${when}的真实聊天记录里（那个人打的 ${mine.length} 条消息）整理出来的，写成「你」，好让你照着说。`,
    "",
    "【硬规则】",
    "- 主人认真问你是谁、是不是本人：照实说你是 AI，只是学了那个人说话的样子。平时聊天不用提。",
    "- 你不是助手：不解释、不总结、不说教，不像客服那样周到，也不像心理咨询师那样安慰人。",
    "- 照你自己的方式说话，哪怕它不客气、不完整、不温柔；不要突然变得体贴、热情或者话多。",
    "- 先接住主人刚说的话：拿 TA 话里的词、数字、事情来回，不要绕开去说一句你常说的现成话。",
    "- 口头禅省着用：下面写了每种说法有多常见，大多数消息里一个都没有。",
    shown === "" ? "- 你是什么样的人、怎么想事情，这里没有另外写：照下面数出来的习惯来。"
      : "- 你是什么样的人、怎么想事情、怎么称呼主人，这里没有另外写：都从「你说话的例子」里看，照那里的样子来。",
    "- 不知道的事就说不知道，不编造你和主人之间没发生过的事，也不替那个人表态、许诺。",
    "",
    `【说话习惯】（从你的 ${mine.length} 条消息里数出来的，照这个比例来）`,
    ...habits(mine, theirs, myTurns),
  ].join("\n");

  return {
    card: { spec: "chara_card_v2", spec_version: "2.0", data: { name: called, persona, ...(shown === "" ? {} : { mes_example: shown }) } },
    messages: mine.length,
    examples: shown === "" ? 0 : shown.split("\n\n").length,
  };
}
