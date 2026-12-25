/** A model's answer cut into the messages it is sent as, and whether the Owner asked for a long one (a letter, a story), which stays whole. */
import type { ChatClaim } from "../port.ts";
import { stripModelInternalMarkup } from "../../base/internal-output.ts";
import { TIME_LINE, TIME_PREFIX } from "./context.ts";

export const MAX_REPLY_MESSAGES = 12;
const MAX_BUBBLE_CHARS = 2000;
const FENCE_LINE = /^\s*(`{3,}|~{3,})/;
const CONTROL_LINE = /^[[【［]\s*(?:语音|动作|心情|提醒|取消提醒|危机)(?:[:：\s\]】］])/;
/** The PASS marker and nothing else, also in the wide brackets a model writes now and then. */
const PASS_LINE = /^[[【［]\s*不说话\s*[\]】］][\s。.]*$/;
const LIST_LINE = /^(?:[-*+•]|\d{1,3}[.、)）])\s+\S/;
const QUOTE_LINE = /^>\s?/;
const TABLE_LINE = /^\|.*\|$/;
const HEADING_LINE = /^#{1,6}\s+\S/;
const LEAD_IN_LINE = /[:：]$/;

type BubbleKind = "text" | "fence" | "control" | "list" | "quote" | "table" | "heading" | "long";
/** `gap`: an empty line stood before it, so putting it back behind the one before keeps the paragraphs. */
interface Bubble { text: string; kind: BubbleKind; gap: boolean }

function lineKind(line: string): BubbleKind {
  if (CONTROL_LINE.test(line)) return "control";
  if (LIST_LINE.test(line)) return "list";
  if (QUOTE_LINE.test(line)) return "quote";
  if (TABLE_LINE.test(line)) return "table";
  if (HEADING_LINE.test(line)) return "heading";
  return "text";
}

function shouldJoinBubble(prevKind: BubbleKind, prevText: string, nextKind: BubbleKind, nextText: string): boolean {
  if (prevKind === "control" || nextKind === "control") return false;
  if (prevText.length + 1 + nextText.length > MAX_BUBBLE_CHARS) return false;
  if (prevKind === "heading") return true;
  if (prevKind === "list" && nextKind === "list") return true;
  if (prevKind === "quote" && nextKind === "quote") return true;
  if (prevKind === "table" && nextKind === "table") return true;
  return LEAD_IN_LINE.test(prevText) && (nextKind === "list" || nextKind === "quote" || nextKind === "table" || nextKind === "fence");
}

/** Neighbours put back together while `joins` says so and they fit in one bubble. */
function joinBubbles(bubbles: readonly Bubble[], joins: (bubble: Bubble) => boolean): Bubble[] {
  const joined: Bubble[] = [];
  for (const bubble of bubbles) {
    const prev = joined.at(-1);
    const text = prev === undefined ? "" : `${prev.text}${bubble.gap ? "\n\n" : "\n"}${bubble.text}`;
    if (prev !== undefined && joins(prev) && joins(bubble) && text.length <= MAX_BUBBLE_CHARS) prev.text = text;
    else joined.push({ ...bubble });
  }
  return joined;
}

/** A long piece as few bubbles as hold it: cut after a paragraph, else a line, else a sentence, and nothing left out. */
function cutLong(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_BUBBLE_CHARS) {
    const head = rest.slice(0, MAX_BUBBLE_CHARS);
    const sentence = Math.max(...["。", "！", "？", "…", ". ", "! ", "? "].map(end => head.lastIndexOf(end))) + 1;
    const last = /[\uD800-\uDBFF]$/.test(head) ? head.length - 1 : head.length;
    const at = [head.lastIndexOf("\n\n"), head.lastIndexOf("\n"), sentence].find(cut => cut >= MAX_BUBBLE_CHARS / 2) ?? last;
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  return rest.length > 0 ? [...parts, rest] : parts;
}

/** Keep at most MAX_REPLY_MESSAGES bubbles, joining overflow lines into the last bubble. */
export function mergeReplyMessages(parts: readonly string[], max = MAX_REPLY_MESSAGES): string[] {
  return parts.length <= max ? [...parts]
    : [...parts.slice(0, max - 1), parts.slice(max - 1).join("\n")];
}

const SPOKEN_LABEL = "[（(]\\s*语音\\s*[）)]";

/**
 * What a model copies from the transcript to the start of a line: the time, who speaks (【小光】, 小光：,
 * 【主人】) and that it was said aloud (（语音）). A name in brackets we do not know goes only together
 * with （语音）: on its own it may be a title. "主人：" stays, that is how a letter to the Owner begins.
 */
function withoutLabels(line: string, name = ""): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = escaped.length > 0 ? `|【${escaped}】|${escaped}\\s*[:：]` : "";
  return line.trim().replace(TIME_PREFIX, "")
    .replace(new RegExp(`^(?:(?:【(?:主人|用户)】|【[^【】]{1,40}】(?=\\s*${SPOKEN_LABEL})${named})\\s*)?(?:${SPOKEN_LABEL}\\s*)?`), "").trim();
}

/** The words recognised in a recording, without a transcript's labels in front. */
export const heardWords = (text: string): string => withoutLabels(text.replace(/\s+/g, " "));

/** How a long piece is marked: [[LONG]] before it and [[/LONG]] after it. The Owner never sees the marks. */
const LONG_MARK = /[[［【]{2}\s*(?:([/／])\s*)?LONG\s*[\]］】]{2}/gi;
export const LONG_RULE = "主人明确要你写信、写故事、写诗、写小作文这类长内容时，把整篇放在 [[LONG]] 和 [[/LONG]] 中间（这两个标记各占一行）：" +
  "里面照常分段，不受“短句、不写长段落”的限制，整篇不超过 1500 个字；另外想说的话写在标记外面。平常聊天不要用这个标记。";
const LONG_ASKED = new RegExp("(?:写|编|讲|说|来)(?![了过完的得着])[^，。！？\\n]{0,12}?(?:封信|情书|家书|小作文|作文|文章|长文|故事|童话|散文|随笔|诗|歌词|剧本)"
  + "|写(?![了过完的得着])[^，。！？\\n]{0,8}信(?![息用任号仰心])");

/** Whether these words of the Owner's ask for a letter, a story or the like; and whether the last ones of this turn do. */
export const asksLong = (said: string): boolean => LONG_ASKED.test(said);
export const wantsLong = (turn: ChatClaim): boolean => !turn.reach
  && asksLong(turn.history.findLast(message => message.companionId === null)?.body ?? "");

/** The reply cut at its long marks. One that is never closed runs to the end; a closing one alone means nothing. */
function longParts(text: string): { text: string; long: boolean }[] {
  const parts: { text: string; long: boolean }[] = [];
  let from = 0, long = false;
  for (const mark of text.matchAll(LONG_MARK)) {
    parts.push({ text: text.slice(from, mark.index), long });
    from = mark.index + mark[0].length;
    long = mark[1] === undefined;
  }
  return [...parts, { text: text.slice(from), long }];
}

/** A paragraph of a letter or a story, not a chat line. */
const PARAGRAPH_CHARS = 60;

/**
 * Split a reply into natural chat bubbles (or a pass), without forcing short replies apart or
 * shattering fenced code blocks, lists, quotes, tables, or headings across single line breaks.
 * A piece marked as long stays one bubble with its paragraphs. `long`: the Owner asked for such a
 * piece (wantsLong), so one the model forgot to mark is put back together when it has paragraphs.
 */
export function parseReply(text: string, name = "", long = false): { pass: true } | { messages: string[] } {
  const { text: stripped } = stripModelInternalMarkup(text);
  const parts = longParts(stripped.replace(/\r\n?/g, "\n"));
  let bubbles = parts.flatMap(part => part.long ? longBubbles(part.text, name) : lineBubbles(part.text, name));
  if (long && !parts.some(part => part.long)
    && bubbles.filter(bubble => bubble.kind === "text" && bubble.text.length >= PARAGRAPH_CHARS).length >= 2) {
    bubbles = joinBubbles(bubbles, bubble => bubble.kind !== "control");
  }
  // More bubbles than a reply may have, and too much text for the last one to take the rest: fuller bubbles instead.
  if (mergeReplyMessages(bubbles.map(bubble => bubble.text)).some(message => message.length > MAX_BUBBLE_CHARS)) {
    bubbles = joinBubbles(bubbles, bubble => bubble.kind !== "control");
  }
  return bubbles.length === 0 ? { pass: true } : { messages: bubbles.map(bubble => bubble.text) };
}

function longBubbles(text: string, name: string): Bubble[] {
  const piece = withoutLabels(text.replace(/(?<![ \t])[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n"), name);
  return cutLong(piece).map(part => ({ text: part, kind: "long", gap: true }));
}

function lineBubbles(text: string, name: string): Bubble[] {
  const bubbles: Bubble[] = [];
  const rawLines = text.split("\n");
  // What comes after a long piece never joins it.
  let hadBlank = true;
  for (let i = 0; i < rawLines.length; i++) {
    const fence = FENCE_LINE.exec(rawLines[i]!);
    if (fence) {
      const marker = fence[1]!;
      const block = [rawLines[i]!.trimEnd()];
      while (i + 1 < rawLines.length) {
        i += 1;
        const line = rawLines[i]!.trimEnd();
        block.push(line);
        const trimmed = line.trim();
        if (trimmed.startsWith(marker[0]!) && trimmed.length >= marker.length && new RegExp(`^${marker[0]}{${marker.length},}\\s*$`).test(trimmed)) break;
      }
      const code = block.join("\n").trim();
      if (code.length > 0) {
        const prev = bubbles.at(-1);
        if (!hadBlank && prev && shouldJoinBubble(prev.kind, prev.text, "fence", code)) {
          prev.text = `${prev.text}\n${code}`;
          prev.kind = "fence";
        } else {
          bubbles.push({ text: code, kind: "fence", gap: hadBlank });
        }
        hadBlank = false;
      }
      continue;
    }
    const cleaned = withoutLabels(rawLines[i]!, name);
    if (cleaned.length === 0 || PASS_LINE.test(cleaned) || TIME_LINE.test(cleaned)) {
      hadBlank = true;
      continue;
    }
    const kind = lineKind(cleaned);
    const prev = bubbles.at(-1);
    if (!hadBlank && prev && shouldJoinBubble(prev.kind, prev.text, kind, cleaned)) {
      prev.text = `${prev.text}\n${cleaned}`;
      prev.kind = kind;
    } else {
      bubbles.push({ text: cleaned, kind, gap: hadBlank });
    }
    hadBlank = false;
  }
  return bubbles;
}
