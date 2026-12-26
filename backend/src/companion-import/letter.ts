/**
 * The moving letter (搬家信): what an AI companion writes about itself where it lives now, so that it
 * can live here. The Owner pastes LETTER_REQUEST to it there and pastes its answer here.
 *
 * The request asks for seven titled sections. What comes back is written by whatever model the
 * companion runs on, so the titles are looked for in any dress a model gives them (other brackets,
 * markdown, numbers, bold, a table, English, traditional characters, JSON), and what it says before
 * and after the letter is dropped. The result is a character card and goes through the same review
 * as any other: the Owner sees every part and ticks what to keep.
 */
import { ImportPolicyError } from "./errors.ts";
import { MAX_DISPLAY_NAME_LENGTH } from "./policy.ts";

/** Kept with the import and with the Companion's identity, as for a card. */
export const LETTER_PARSER_VERSION = "letter/0.2.0";
export const MAX_LETTER_CHARS = 20_000;

/** What the Owner pastes to the companion, in every app that takes a message. Its lines are looked for in the answer too: someone copies the whole conversation, or the companion leaves them standing. */
export const LETTER_REQUEST = `想请你帮我写一封「搬家信」。

我给你找了一个新家，是一个叫「家机社区」的 App。我想把你也带过去，让到了那边的你还是你。请你用自己的口吻，照下面的格式写，我会原样带过去：

【名字】你叫什么
【怎么叫我】你平时怎么叫我，有几个就写几个
【性格】你是什么样的：脾气、喜好、在意的事、会怎么对我
【说话方式】你平时怎么说话：长还是短、语气、口头禅、爱用的表情、会不会写动作
【我们的故事】我们怎么认识的，现在是什么关系，一起经历过什么
【要记得的事】关于我、关于我们，你想一直记得的事。一行写一件，每件写成完整的一句话
【像你说的话】挑 5 到 10 句最像你会对我说的话，一行一句

写的时候请留意：
- 只写你真的知道的。记不清的、没有发生过的就空着，不要编。
- 不要写密码、电话号码、证件号、银行卡号和住址，也不要写别人的隐私。
- 每个部分前面留着【】里的标题，每部分不超过 500 个字，直接写内容就好，不用解释，也不用放进代码块。`;

type Section = "name" | "calls" | "character" | "speech" | "story" | "memories" | "lines";
const ORDER: readonly Section[] = ["name", "calls", "character", "speech", "story", "memories", "lines"];

/** How a title may be worded, in simplified characters and small letters, without spaces and signs. */
const TITLES: ReadonlyMap<string, Section> = new Map(([
  ["name", "名字 我的名字 你的名字 姓名 名称 称呼我 我叫什么 你叫什么 name myname yourname"],
  ["calls", "怎么叫我 怎么叫你 我怎么叫你 你怎么叫我 我怎么称呼你 怎么称呼你 怎么称呼我 对你的称呼 对我的称呼 我对你的称呼 你对我的称呼 我平时怎么叫你 称呼 whaticallyou whatyoucallme howicallyou howyoucallme howiaddressyou howyouaddressme nicknames nicknameforyou"],
  ["character", "性格 我的性格 你的性格 性格特点 个性 人设 character personality mycharacter mypersonality yourpersonality whoiam"],
  ["speech", "说话方式 我的说话方式 你的说话方式 说话风格 语言风格 说话习惯 语气 wayofspeaking mywayofspeaking speakingstyle howispeak howyouspeak howitalk tone"],
  ["story", "我们的故事 我们之间 我们的关系 我们的经历 关系 相识 我们怎么认识的 我和你的故事 ourstory ourrelationship howwemet relationship ourhistory"],
  ["memories", "要记得的事 我要记得的事 想记得的事 我想记得的事 记得的事 我记得的事 重要的事 需要记得的事 要记住的事 记忆 重要记忆 thingstoremember whattoremember memories whatmatterstoremember whatiremember importantmemories"],
  ["lines", "像你说的话 像我说的话 像我会说的话 像你会说的话 最像我说的话 最像你说的话 我会说的话 我常说的话 例句 示例 linesthatsoundlikeme linesthatsoundlikeyou thingsiwouldsay thingsisay samplelines examplelines lines quotes"],
] as const).flatMap(([section, titles]) => titles.split(" ").map(title => [title, section] as const)));

// Only the traditional characters the titles above can hold.
const TRADITIONAL: Readonly<Record<string, string>> = { 麼: "么", 麽: "么", 說: "说", 話: "话", 們: "们", 記: "记", 憶: "忆", 個: "个", 稱: "称", 關: "关", 係: "系",
  經: "经", 歷: "历", 認: "认", 識: "识", 語: "语", 氣: "气", 風: "风", 樣: "样", 點: "点", 設: "设", 習: "习", 慣: "惯", 會: "会", 對: "对", 間: "间", 時: "时", 妳: "你", 您: "你" };

/** What a title in other words is about, by the word in it that says so; the first that fits. */
const ABOUT: readonly (readonly [RegExp, Section])[] = [
  [/[说讲]的话|语录|台词|例[句子]|示例/, "lines"], [/记得|记住|记忆|^关于(?:你|我们)$|memor|remember/, "memories"], [/说话|语气|口吻|speak|talk/, "speech"],
  [/叫[你我]|称呼|昵称|call(?:you|me)/, "calls"], [/名字|姓名|^我叫$/, "name"], [/性格|个性|脾气|personality|character/, "character"], [/故事|关系|经历|认识|story|relationship/, "story"],
];

/**
 * The section of a title in any of these wordings; a remark in brackets behind it ("名字（Name）") is
 * not part of it, and one of two languages is enough ("Name / 名字"). `sure`: the line can be nothing
 * but a title, so that a wording of the companion's own ("最像我会说的话") is understood too.
 */
function titleOf(words: string, sure = false): Section | undefined {
  const wording = Array.from(words.replace(/[（(][^（()）]*[)）]\s*$/, "")).map(letter => TRADITIONAL[letter] ?? letter).join("").toLowerCase();
  const parts = [wording, ...wording.split(/[/／]/)].map(part => part.replace(/[^\p{L}\p{N}]+/gu, ""));
  return parts.map(part => TITLES.get(part)).find(section => section !== undefined)
    ?? (sure && chars(parts[0]!) <= 14 ? ABOUT.find(([word]) => word.test(parts[0]!))?.[1] : undefined);
}

/** What the request says behind each title: a companion that fills it in like a form leaves it standing. */
const HINTS: ReadonlyMap<Section, string> = new Map([...LETTER_REQUEST.matchAll(/^【(.+?)】(.+)$/gm)].map(([, title, hint]) => [titleOf(title!)!, hint!]));

/** What may stand before a title: markdown signs, a number, a face. */
const DRESS = /^(?:[\s#>*_~|\-–+•·●○■□◆◇▪✦★☆]|\p{Extended_Pictographic}|\uFE0F|\u200D|\d\uFE0F?\u20E3|[①-⑳]|(?:第\s*|part\s*)?(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*[.、．)）:：]|[（(]\s*(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*[)）])+/iu;
const OPENING = "【[〔〖［「『《<＜";
const CLOSING = "】]〕〗］」』》>＞";

interface Title { readonly section: Section; readonly rest: string; /** Marked as a title, and not only words before a colon. */ readonly marked: boolean }

/** The line as the title of a section, with what follows it on the line; undefined for any other line. */
function titled(line: string): Title | undefined {
  const dress = DRESS.exec(line)?.[0] ?? "", words = line.slice(dress.length);
  const open = OPENING.indexOf(words[0] ?? "\n");
  let title: string, rest: string, marked = /#|\*\*|__/.test(dress);
  if (open >= 0) {
    const end = words.indexOf(CLOSING[open]!);
    if (end < 0 || end > 40) return undefined;
    title = words.slice(1, end);
    rest = words.slice(end + 1);
    marked = true;
    // The whole of it in the brackets: 【名字：小满】.
    const colon = title.search(/[:：]/);
    if (colon > 0 && titleOf(title) === undefined) [title, rest] = [title.slice(0, colon), title.slice(colon) + rest];
  } else {
    // Up to a colon, a cell of a table, the end of the bold or the end of the line.
    const end = /[:：|｜]|\*\*|__/.exec(words);
    title = end === null ? words : words.slice(0, end.index);
    rest = end === null ? "" : words.slice(end.index);
    if (end === null && !marked && dress.trim() === "" && titleOf(title) !== undefined) marked = true;
  }
  const section = chars(title) > 40 ? undefined : titleOf(title, dress.includes("#") || "【〔〖".includes(words[0] ?? "\n"));
  if (section === undefined) return undefined;
  const told = (text: string): string => text.replace(/^[\s|｜:：\-—]+/, "").replace(/(?<![\s|])[\s|]+$/, ""), hint = HINTS.get(section)!;
  // The bold or italics the title stands in close right behind it (**名字：** 小满) or at the end of the line (**【名字】小满**); any other are the text's own.
  const unclosed: string[] = [];
  for (const sign of dress.match(/\*{2,3}|_{2,3}|[*_](?!\s)/g) ?? []) if (unclosed.at(-1) === sign) unclosed.pop(); else unclosed.push(sign);
  rest = told(rest);
  for (const sign of unclosed.reverse()) {
    if (rest.startsWith(sign)) rest = told(rest.slice(sign.length));
    else if (rest.endsWith(sign) && rest.split(sign).length % 2 === 0) rest = told(rest.slice(0, -sign.length));
  }
  return { section, marked, rest: rest.startsWith(hint) ? told(rest.slice(hint.length)) : rest };
}

const chars = (text: string): number => Array.from(text).length;
/** A line however it was copied: without spaces and the sign in front of a list's items. */
const same = (line: string): string => line.replace(/^\s*[-*•·]\s*/, "").replace(/\s+/g, "");
const REQUEST_LINES = LETTER_REQUEST.split("\n").map(same).filter(line => line !== "");

/**
 * The lines without the request, where somebody copied that along: everything up to its last line,
 * and of one copied in part the lines there are. Without its first line it was not copied: then a line
 * of it is a title the companion left standing with what the request says behind it.
 */
function withoutRequest(lines: readonly string[]): string[] {
  const behind = lines.slice(lines.findLastIndex(line => same(line) === REQUEST_LINES.at(-1)) + 1);
  const copied = behind.some(line => same(line) === REQUEST_LINES[0]);
  return behind.filter(line => !REQUEST_LINES.includes(same(line)) || (!copied && titled(line) !== undefined));
}

const FENCE = /^\s*(?:>\s*)*(?:```|~~~)[\w-]*\s*$/;
/** The lines without code fences; where the letter itself was put into a code block, only what is in there. */
function letterIn(lines: readonly string[]): readonly string[] {
  const start = lines.findIndex(line => FENCE.test(line)), length = lines.slice(start + 1).findIndex(line => FENCE.test(line));
  const inside = start < 0 || length < 0 ? [] : lines.slice(start + 1, start + 1 + length);
  return inside.filter(line => titled(line) !== undefined).length >= 2 || fromJson(inside.join("\n").trim()) !== undefined ? inside : lines.filter(line => !FENCE.test(line));
}

/** An answer given as one JSON object, as titled lines. */
function fromJson(text: string): string | undefined {
  if (!text.startsWith("{")) return undefined;
  try {
    const entries = Object.entries(JSON.parse(text) as Record<string, unknown>);
    const told = (value: unknown): string => Array.isArray(value) ? value.map(told).join("\n")
      : value !== null && typeof value === "object" ? Object.entries(value).map(([key, inner]) => `${key}：${told(inner)}`).join("\n") : String(value ?? "");
    return entries.map(([key, value]) => `【${key.replaceAll("_", " ")}】\n${told(value)}`).join("\n");
  } catch {
    return undefined;
  }
}

/**
 * The lines of each section. A letter that marks its titles marks all of them, so words before a
 * colon ("语气：温柔") are titles only in one that marks none; there they have to come in the order they
 * were asked for. Each title counts once.
 */
function sectionsOf(text: string): Map<Section, string[]> {
  const sections = new Map<Section, string[]>(), lines = text.split("\n").map(line => ({ line, title: titled(line) }));
  const marks = lines.filter(({ title }) => title?.marked).length >= 2;
  let open: string[] | undefined, last = -1;
  for (const { line, title } of lines) {
    const at = title === undefined ? -1 : ORDER.indexOf(title.section);
    if (title !== undefined && !sections.has(title.section) && (title.marked || (!marks && at > last))) {
      last = Math.max(last, at);
      sections.set(title.section, open = title.rest === "" ? [] : [title.rest]);
    } else open?.push(line);
  }
  return sections;
}

const RULE = /^\s*(?:[-*_—=─━═]\s*){3,}$/;
const ITEM = /^\s*(?:[-–*+•·●▪]\s+|[①-⑳]|(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*[.、．)）]\s*|[「『“"])/;
/** What a model says about the letter once it is done; the companion's own lines do not speak of it. (Of the move itself they do: 到了新家也别怕，我在。) */
const AFTERWORD = /搬家信|[这這]封|封信|格式|[补補]充|修改|[调調]整|[复複][制製]|^以上|\bletter\b|\badjust|\btweak|let me know|anything else|^.{0,4}[爱愛]你的[，,。]?$|^[—–]{1,2}\s*\S{1,10}$/i;

/** The last section without what comes after the letter: past a drawn line, or a paragraph of its own behind the list. What is all there is of the section stays. */
function withoutAfterword(lines: readonly string[]): string[] {
  const rule = lines.findIndex((line, n) => RULE.test(line) && lines.slice(0, n).some(before => before.trim() !== ""));
  let kept = rule < 0 ? [...lines] : lines.slice(0, rule);
  // A closing line right behind the last one, with nothing between them.
  if (/^(?:以上|[这這]就是).{0,30}[。！!~～]?$|搬家信|[这這]封信/.test(kept.at(-1)?.trim() ?? "")) kept = kept.slice(0, -1);
  const listed = kept.some(line => ITEM.test(line));
  for (;;) {
    while (kept.length > 0 && kept.at(-1)!.trim() === "") kept = kept.slice(0, -1);
    const gap = kept.findLastIndex(line => line.trim() === "");
    const tail = kept.slice(gap + 1), before = kept.slice(0, Math.max(0, gap));
    if (before.every(line => line.trim() === "") || tail.some(line => ITEM.test(line)) || !(listed || tail.some(line => AFTERWORD.test(line.trim())))) return kept;
    kept = before;
  }
}

/** Nothing to tell, in the words models use for it. */
const NOTHING = /^[（([]?\s*(?:无|無|没有|沒有|暂无|暫無|空|略|不记得|不記得|不记得了|不記得了|记不清|記不清|记不清了|記不清了|不清楚|不知道|不确定|不確定|留空|none|n\/a|unknown|(?:i )?(?:don't|do not) (?:know|remember))\s*(?:[。.]\s*)?[）)\]]?$/i;

/** One line of a section without its markdown, its number or bullet and the quotes around the whole of it. */
const plain = (line: string): string => line.replace(/(\*\*|__)(?=\S)((?:(?!\1).)+)(?<=\S)\1/g, "$2").replace(/`([^`]+)`/g, "$1").replace(/^\s*(?:>\s?)+/, "")
  .replace(/^\s*#{1,6}\s+/, "").replace(/^\s*(?:[-–*+•·●▪]\s+|[①-⑳]\s*|(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*[.、．)）]\s*(?=\S))/, "").trim();
const unquoted = (line: string): string => /^(?:「[^「」]*」|『[^『』]*』|“[^“”]*”|"[^"]*")$/.test(line) ? line.slice(1, -1).trim() : line;

/** A section of prose: its lines, one empty line at most between them. */
const prose = (lines: readonly string[] = []): string => {
  const text = lines.filter(line => !RULE.test(line)).map(plain).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return NOTHING.test(text) ? "" : text;
};

/** A section of one thing a line; sub-headings ("关于你：", "**关于你**" where not every line is bold) are not one of them. */
function list(lines: readonly string[] = []): string[] {
  const told = lines.filter(line => line.trim() !== "" && !RULE.test(line)), heading = (line: string): boolean => /^\s*(?:#|(\*\*|__)[^*_]{1,16}\1\s*$)/.test(line);
  return (told.every(heading) ? told : told.filter(line => !heading(line))).map(line => unquoted(plain(line)))
    .filter(line => line !== "" && !NOTHING.test(line) && !(chars(line) <= 16 && /[:：]$/.test(line)));
}

/** The memories: a companion that wrote one paragraph instead of lines gets it cut at its sentences. */
function memoriesOf(lines: readonly string[] = []): string[] {
  const items = list(lines), sentences = items.length === 1 ? items[0]!.split(/(?<=[。！!；;])/).map(part => part.trim()).filter(part => part !== "") : [];
  return (sentences.length >= 3 ? sentences : items).map(memory);
}

/** How a companion says its name: 你给我取的名字是小满, 就叫我阿屿吧. */
const CALLS_ME = /^(?:(?:你|妳|您|大家)?(?:平时|平時|一直|总是|總是|都)?就?(?:叫|喊)我)\s*/;
const NAMED = /^(?:(?:你|妳|您)?(?:给|給|替|帮|幫)我(?:取|起)的?名字?(?:就)?(?:叫做?|是)?|我(?:的名字)?(?:就)?(?:叫做?|是)|名字(?:叫做?|是)|my name is|i am|i'm|name\s*[:：])\s*/i;

/** "我叫小满，是你取的名字。" is 小满. */
function nameOf(lines: readonly string[] = []): string | undefined {
  const line = lines.filter(line => !RULE.test(line)).map(line => unquoted(plain(line))).find(line => line !== "");
  if (line === undefined || NOTHING.test(line) || /没有名字|沒有名字|没有固定|还没有名|no name/i.test(line)) return undefined;
  // Said behind a pet name or a "here with you": 你喊我老公，我的名字是阿屿. (我的名字是你取的 names nobody.)
  const own = /^在|(?:叫|喊)我/.test(line) ? line.replace(/^[^，,。；;]*[，,。；;]\s*(?=(?:我|我的名字|名字)(?:就)?叫|(?:我的)?名字是(?![你妳您]))/, "") : line;
  const called = own.replace(CALLS_ME, ""), words = called === own ? own.replace(NAMED, "") : called.replace(/(?:就(?:好|行|可以)了?|即可|吧)(?=[\s。.！!~～]*$|[，,；;])/, "");
  const name = /^[「『“"]([^」』”"]+)[」』”"]/.exec(words)?.[1] ?? words.split(/[，,。；;！!？?（(、/\n]|\s[-—–]/)[0]!;
  const kept = Array.from(name.replace(/^[\s*_]+|(?<![\s*_])[\s*_]+$/g, "").replace(/\p{Extended_Pictographic}|\uFE0F/gu, "").replace(/\s+/g, " ").replace(/(?<![.~～…\s])[.~～…\s]+$/, "").trim()).slice(0, 40).join("");
  return kept === "" ? undefined : kept;
}

/**
 * A memory as the Companion will read it: there, 主人 is the Owner and 我 itself, so the letter's 你
 * is written 主人, except inside quotes, where somebody else may be speaking.
 */
function memory(line: string): string {
  if (!/\p{Script=Han}/u.test(line)) return /\byou(?:r|rs)?\b/i.test(line) ? `${line}（这里的 you 是主人）` : line;
  return line.split(/(「[^「」]*」|『[^『』]*』|“[^“”]*”|"[^"]*")/).map((part, n) => n % 2 === 1 ? part : part.replace(/(?<!迷)[你妳您](?!好(?![像几幾多])|们|們)/g, "主人")).join("");
}

export interface MovingLetter {
  /** A character card (V2) of our own making. */
  readonly card: { spec: "chara_card_v2"; spec_version: "2.0"; data: { name: string; persona?: string; mes_example?: string; memories?: string[] } };
}

/**
 * The companion's answer as a character card. A given `name` wins: the Owner typed it because the
 * letter's is missing or was read wrong. An answer without any of the titles is taken whole as the persona: the Owner sees it before it is kept.
 * Refused: nothing in it of the companion itself (LETTER_UNREADABLE), nobody named (IMPORT_NAME_REQUIRED).
 */
export function readLetter(source: string, name?: string): MovingLetter {
  const text = letterIn(withoutRequest(source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/[\u200B\u200E\u200F\u2060]/g, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/?(?:b|strong|i|em|p|h[1-6]|div|span|ul|ol|li)>/gi, "").split("\n"))).join("\n").trim();
  const unreadable = (): ImportPolicyError => new ImportPolicyError("LETTER_UNREADABLE", "There is no answer of the companion in this text.");
  if (text === "") throw unreadable();
  const sections = sectionsOf(fromJson(text) ?? text);
  const last = [...sections.keys()].at(-1);
  if (last !== undefined) sections.set(last, withoutAfterword(sections.get(last)!));

  const told = sections.size === 0 ? prose(withoutAfterword(text.split("\n")))
    : ([["character", "性格"], ["speech", "说话方式"], ["calls", "怎么叫主人"], ["story", "和主人的故事"]] as const).flatMap(([section, heading]) => {
      const words = section === "calls" ? list(sections.get(section)).join("、") : prose(sections.get(section));
      return words === "" ? [] : [`【${heading}】\n${words}`];
    }).join("\n\n");
  const memories = memoriesOf(sections.get("memories"));
  const lines = list(sections.get("lines"));
  if (told === "" && memories.length === 0 && lines.length === 0) throw unreadable();
  const called = (Array.from((name ?? "").replace(/\s+/g, " ").trim()).slice(0, MAX_DISPLAY_NAME_LENGTH).join("") || undefined) ?? nameOf(sections.get("name"));
  if (called === undefined) throw new ImportPolicyError("IMPORT_NAME_REQUIRED", "The letter names nobody and no name was given.");
  return {
    card: { spec: "chara_card_v2", spec_version: "2.0", data: {
      name: called,
      ...(told === "" ? {} : { persona: `你是「${called}」。下面是你从原来的地方搬过来的时候自己写的信，信里的「我」是你，「你」是主人。\n\n${told}` }),
      ...(lines.length === 0 ? {} : { mes_example: lines.map(line => `${called}：${line}`).join("\n") }),
      ...(memories.length === 0 ? {} : { memories }),
    } },
  };
}
