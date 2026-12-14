/**
 * Reading a chat export: who said what, and when.
 *
 * An Owner brings a conversation with a person from somewhere else (WeChat, QQ, Telegram, WhatsApp,
 * or plain text) and the import makes a Companion that talks like that person (twin.ts). This file
 * only reads: every format ends as the same list of text messages. What is not typed words (pictures,
 * voice, stickers, calls, system lines, recalled messages) is left out, because nothing here learns
 * from it.
 *
 * The formats are those of the tools people really export with. Their field names were checked
 * against the tools' own exports as read by other open-source importers; each parser takes what it
 * knows and skips what it does not, so a newer export with more fields still reads.
 */
import { ImportPolicyError } from "../companion-import/errors.ts";

export type ChatLogFormat = "WEFLOW_JSON" | "WEFLOW_CHATLAB" | "QQ_EXPORTER" | "TELEGRAM_JSON" | "WECHATMSG_CSV"
  | "WHATSAPP_TEXT" | "PLAIN_JSON" | "PLAIN_TEXT";

/** One typed message. `at` is milliseconds since 1970, or 0 when the export does not say. */
export interface LogMessage { readonly speaker: string; readonly at: number; readonly text: string }

/** Someone in the export. `self`: the export says this is the person who made it (the Owner's own side). */
export interface LogSpeaker { readonly id: string; readonly name: string; readonly messages: number; readonly self: boolean }

export interface ChatLog { readonly format: ChatLogFormat; readonly speakers: readonly LogSpeaker[]; readonly messages: readonly LogMessage[] }

/**
 * The largest export taken, as the request body it arrives in. The whole of it is in memory while it
 * is read (the request, its text, the parsed export), several times its size, on a machine of 512 MB.
 */
export const MAX_CHAT_LOG_BYTES = 4 * 1024 * 1024;
/** A message longer than this is a pasted document, not something said in a chat. */
const MAX_MESSAGE_CHARS = 2000;
const MAX_NAME_CHARS = 200;

const unreadable = (): ImportPolicyError =>
  new ImportPolicyError("CHAT_LOG_UNREADABLE", "The chat export is not in a format this import reads, or holds no typed messages.");

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const words = (value: unknown): string => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
/** The first of the values that is a text with something in it. */
const firstOf = (...values: unknown[]): string => values.map(words).find(value => value.trim() !== "")?.trim() ?? "";
const yes = (value: unknown): boolean => value === true || value === 1 || value === "1" || value === "true";

/** A time given as a number: seconds or milliseconds since 1970 (0 when it is neither). */
function epoch(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  return !Number.isFinite(n) || n <= 0 ? 0 : n >= 1e11 ? Math.floor(n) : Math.floor(n * 1000);
}

const DATE_TIME = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?[ T]+(\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?/;
/** The same, as a part of a longer pattern (nothing captured inside it). */
const WHEN = DATE_TIME.source.replace(/\((?!\?)/g, "(?:");

/**
 * A written date and time ("2024-03-01 20:15:32", "2024/3/1 20:15", "2024年3月1日 20:15"), read as UTC:
 * only the distance between two messages and the day are used, so the zone does not matter.
 */
function written(value: string): number {
  const m = DATE_TIME.exec(value);
  if (m === null) return 0;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
  return Number.isFinite(at) && at > 0 ? at : 0;
}

const time = (...values: unknown[]): number => {
  for (const value of values) {
    const at = epoch(value) || (typeof value === "string" ? written(value) || Math.max(0, Date.parse(value) || 0) : 0);
    if (at > 0) return at;
  }
  return 0;
};

// What exports write in place of something that is not text. A message of nothing else says nothing here.
// ("[捂脸]" and the like are not in the list: those are the faces a person types, part of how they write.)
const STAND_INS = ["图片", "照片", "语音", "视频", "文件", "动画表情", "表情", "表情包", "位置", "链接", "通话", "语音通话", "视频通话", "名片", "小程序",
  "转账", "红包", "聊天记录", "音乐", "卡片", "分享", "系统消息", "附件", "photo", "image", "sticker", "video", "voice", "audio", "file", "gif", "media"];
const STAND_IN = new RegExp(`\\[(?:${STAND_INS.join("|")})(?:[:：][^\\[\\]\\n]{0,80})?\\]`, "gi");
const OMITTED = /<[^<>\n]{0,40}(?:omitted|已省略|已忽略)[^<>\n]{0,10}>|‎?(?:image|video|audio|sticker|GIF|document) omitted/gi;

/** A message as it is kept: without the stand-ins, line ends alike, cut of outer blanks ("" when nothing is left). */
const said = (text: string): string => text.replace(/\r\n?/g, "\n").replace(STAND_IN, "").replace(OMITTED, "").replace(/[‎‏‪-‮]/g, "").trim();

/** WeFlow puts what a message answers at its end ("好的[引用 小明：在吗]"); only the words before it were typed. */
function withoutQuote(text: string): string {
  const at = text.lastIndexOf("[引用");
  return at >= 0 && text.trimEnd().endsWith("]") ? text.slice(0, at).trimEnd() : text;
}

/** Gathers the messages of one export; `done` is the export as the import sees it. */
class Gathered {
  readonly #names = new Map<string, Map<string, number>>();
  readonly #self = new Set<string>();
  readonly #messages: LogMessage[] = [];

  add(id: string, name: string, at: number, text: string, self = false): void {
    const speaker = id.trim().slice(0, MAX_NAME_CHARS), kept = said(text);
    if (speaker === "" || kept === "" || kept.length > MAX_MESSAGE_CHARS) return;
    const names = this.#names.get(speaker) ?? new Map<string, number>();
    const shown = name.trim().slice(0, MAX_NAME_CHARS) || speaker;
    names.set(shown, (names.get(shown) ?? 0) + 1);
    this.#names.set(speaker, names);
    if (self) this.#self.add(speaker);
    this.#messages.push({ speaker, at, text: kept });
  }

  done(format: ChatLogFormat): ChatLog | undefined {
    if (this.#messages.length === 0) return undefined;
    const counts = new Map<string, number>();
    for (const message of this.#messages) counts.set(message.speaker, (counts.get(message.speaker) ?? 0) + 1);
    // The name a speaker goes by most; the ones with most messages first.
    const speakers = [...this.#names].map(([id, names]) => ({
      id, name: [...names].sort((a, b) => b[1] - a[1])[0]![0], messages: counts.get(id)!, self: this.#self.has(id),
    })).sort((a, b) => b.messages - a.messages);
    // In the order they were said, when every message says when; else as the export has them.
    const timed = this.#messages.every(message => message.at > 0);
    const messages = timed ? this.#messages.map((message, n) => ({ message, n })).sort((a, b) => a.message.at - b.message.at || a.n - b.n).map(x => x.message)
      : this.#messages;
    return { format, speakers, messages };
  }
}

/** WeFlow's own JSON ("arkme-json"): senders by number, messages with a Chinese type name, isSend for the exporter's side. */
function weflow(root: Fields): ChatLog | undefined {
  const sender = new Map<string, { id: string; name: string }>();
  for (const entry of items(root.senders)) {
    const s = fields(entry);
    if (s === undefined) continue;
    const id = firstOf(s.wxid, s.senderID);
    sender.set(words(s.senderID), { id, name: firstOf(s.displayName, s.nickname, id) });
  }
  const log = new Gathered();
  for (const entry of items(root.messages)) {
    const m = fields(entry);
    if (m === undefined) continue;
    const kind = words(m.type);
    if (kind !== "文本消息" && kind !== "引用消息") continue;
    const self = yes(m.isSend), who = sender.get(words(m.senderID)) ?? { id: self ? "self" : "other", name: self ? "我" : "对方" };
    log.add(who.id, who.name, time(m.createTime), kind === "引用消息" ? withoutQuote(words(m.content)) : words(m.content), self);
  }
  return log.done("WEFLOW_JSON");
}

/** WeFlow's ChatLab export: one object, or one JSON record a line (see chatLabLines). Type 0 is text, 25 an answer to a message. */
function chatLab(root: Fields): ChatLog | undefined {
  const log = new Gathered();
  for (const entry of items(root.messages)) {
    const m = fields(entry);
    if (m === undefined) continue;
    const kind = m.type === undefined ? 0 : Number(m.type), answer = kind === 25 || words(m.replyToMessageId) !== "";
    if (!answer && kind !== 0 && kind !== 7 && kind !== 24 && kind !== 99) continue;
    const id = firstOf(m.sender);
    log.add(id, firstOf(m.groupNickname, m.accountName, id), time(m.timestamp), answer ? withoutQuote(words(m.content)) : words(m.content));
  }
  return log.done("WEFLOW_CHATLAB");
}

/** QQChatExporter (V5): the exporter's own id in chatInfo.selfUid, each message with a sender and a content object. */
function qq(root: Fields): ChatLog | undefined {
  const self = firstOf(fields(root.chatInfo)?.selfUid);
  const log = new Gathered();
  for (const entry of items(root.messages)) {
    const m = fields(entry), s = fields(m?.sender), content = fields(m?.content);
    if (m === undefined || s === undefined || content === undefined || yes(m.recalled) || yes(m.system) || words(m.type) === "system") continue;
    const id = firstOf(s.uid, s.uin);
    log.add(id, firstOf(s.remark, s.name, s.nickname, id), time(m.timestamp, m.time), words(content.text), self !== "" && id === self);
  }
  return log.done("QQ_EXPORTER");
}

/** Telegram Desktop's result.json: text is a string, or a list of strings and marked-up pieces. */
function telegram(root: Fields): ChatLog | undefined {
  const log = new Gathered();
  for (const entry of items(root.messages)) {
    const m = fields(entry);
    if (m === undefined || words(m.type) !== "message") continue;
    const text = typeof m.text === "string" ? m.text : items(m.text).map(piece => (typeof piece === "string" ? piece : words(fields(piece)?.text))).join("");
    const name = firstOf(m.from);
    log.add(firstOf(m.from_id, name), name, time(m.date_unixtime, m.date), text);
  }
  return log.done("TELEGRAM_JSON");
}

/** Our own plain shape, for anything else: { messages: [{ sender, text, time? }] }, or that list alone. */
function plainJson(list: readonly unknown[]): ChatLog | undefined {
  const log = new Gathered();
  for (const entry of list) {
    const m = fields(entry);
    if (m === undefined) continue;
    const name = firstOf(m.sender, m.name, m.from, m.speaker);
    log.add(name, name, time(m.time, m.timestamp, m.date, m.at), words(m.text ?? m.content ?? m.message), yes(m.self));
  }
  return log.done("PLAIN_JSON");
}

function json(root: unknown): ChatLog | undefined {
  if (Array.isArray(root)) return plainJson(root);
  const top = fields(root);
  if (top === undefined) return undefined;
  if (top.weflow !== undefined || (Array.isArray(top.senders) && Array.isArray(top.messages))) return weflow(top);
  if (top.chatlab !== undefined) return chatLab(top);
  if (top.chatInfo !== undefined) return qq(top);
  const first = fields(items(top.messages).find(entry => fields(entry) !== undefined));
  if (first === undefined) return undefined;
  if (fields(first.sender) !== undefined && fields(first.content) !== undefined) return qq(top);
  if (first.from !== undefined || first.from_id !== undefined || first.date_unixtime !== undefined) return telegram(top);
  return plainJson(items(top.messages));
}

/** One JSON record a line: WeFlow's ChatLab export (a header line, then members and messages) or bare QQChatExporter messages. */
function jsonLines(text: string): ChatLog | undefined {
  const records: Fields[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let record: Fields | undefined;
    try {
      record = fields(JSON.parse(line));
    } catch {
      return undefined;
    }
    if (record === undefined) return undefined;
    records.push(record);
  }
  if (records.length < 2) return undefined;
  if (records[0]!._type === "header") return chatLab({ chatlab: {}, messages: records.filter(record => record._type === "message") });
  return json({ messages: records });
}

/** Comma-separated rows, with quoted cells that may hold commas, quotes ("") and line ends. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c !== "\"") cell += c;
      else if (text[i + 1] === "\"") { cell += "\""; i += 1; } else quoted = false;
    } else if (c === "\"") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

/** WeChatMsg (留痕)'s CSV: a header row naming the columns; Type 1 is text, IsSender 1 the exporter's side. */
function weChatMsgCsv(text: string): ChatLog | undefined {
  const rows = csvRows(text), head = rows[0]?.map(name => name.trim()) ?? [];
  const column = (name: string): number => head.indexOf(name);
  const content = column("StrContent"), sender = column("IsSender");
  if (content < 0 || sender < 0) return undefined;
  const cell = (row: readonly string[], name: string): string => row[column(name)]?.trim() ?? "";
  const log = new Gathered();
  for (const row of rows.slice(1)) {
    if (column("Type") >= 0 && cell(row, "Type") !== "1") continue;
    const self = cell(row, "IsSender") === "1";
    const name = self ? "我" : firstOf(cell(row, "Remark"), cell(row, "NickName"), cell(row, "Sender"), "对方");
    log.add(self ? "self" : firstOf(cell(row, "Sender"), name), name, time(cell(row, "CreateTime"), cell(row, "StrTime")), row[content] ?? "", self);
  }
  return log.done("WECHATMSG_CSV");
}

const WHATSAPP = /^‎?\[?(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([APap])\.?[Mm]\.?)?\]?\s*(?:-\s*)?(.*)$/;

/** WhatsApp's exported text: "[1/3/24, 20:15:32] Name: words" or "1/3/24, 20:15 - Name: words"; other lines go on with the message before. */
function whatsApp(lines: readonly string[]): ChatLog | undefined {
  const starts = lines.map(line => WHATSAPP.exec(line));
  if (starts.filter(start => start !== null && start[8]!.includes(": ")).length < 2) return undefined;
  // Day first when a date is written with dots or its first number cannot be a month; else month first, as the app writes it in English.
  const dayFirst = starts.some(start => start !== null && (start[0]!.slice(0, 12).includes(".") || Number(start[1]) > 12));
  const log = new Gathered();
  let open: { name: string; at: number; text: string } | undefined;
  const close = (): void => { if (open !== undefined) log.add(open.name, open.name, open.at, open.text); open = undefined; };
  lines.forEach((line, n) => {
    const start = starts[n];
    if (start === null || start === undefined) {
      if (open !== undefined) open.text += `\n${line}`;
      return;
    }
    close();
    const colon = start[8]!.indexOf(": ");
    if (colon < 1) return; // a line of the app itself ("Messages are end-to-end encrypted")
    const a = Number(start[1]), b = Number(start[2]), c = Number(start[3]);
    const [year, month, day]: [number, number, number] = a > 31 ? [a, b, c] : dayFirst ? [c, b, a] : [c, a, b];
    const hour = start[7] === undefined ? Number(start[4]) : Number(start[4]) % 12 + (/p/i.test(start[7]) ? 12 : 0);
    const at = Date.UTC(year < 100 ? 2000 + year : year, month - 1, day, hour, Number(start[5]), Number(start[6] ?? 0));
    open = { name: start[8]!.slice(0, colon).trim(), at: Number.isFinite(at) && at > 0 ? at : 0, text: start[8]!.slice(colon + 2) };
  });
  close();
  return log.done("WHATSAPP_TEXT");
}

// "2024-03-01 20:15:32 小明" on a line of its own, then what was said (QQ's and WeChat's own text exports, 留痕's TXT).
const HEADED = new RegExp(`^\\s*(${WHEN})\\s+(\\S.{0,80}?)\\s*$`);
// "小明：在吗" or "小明: 在吗", with or without a time in front ("[2024-03-01 20:15] 小明: 在吗").
const NAMED = new RegExp(`^\\s*(?:\\[?(${WHEN})\\]?\\s+)?([^\\s:：\\[][^:：\\n]{0,39}?)\\s*[:：]\\s?(.*)$`);
/** A name as a text export writes it: without the number or address after it ("小明(10001)", "小明<a@b.c>"). */
const bare = (name: string): string => name.replace(/\s*[(（<][^()（）<>]{3,40}[)）>]\s*$/, "").trim() || name.trim();

/** Plain text. Either a line naming the time and the speaker and then their words, or "name: words" lines. */
function plainText(lines: readonly string[]): ChatLog | undefined {
  const log = new Gathered();
  let open: { name: string; at: number; text: string } | undefined;
  const close = (): void => { if (open !== undefined) log.add(open.name, open.name, open.at, open.text); open = undefined; };
  // Headed when such lines are there and are a fair part of the text (every message has one, and few messages run over many lines).
  const headed = lines.filter(line => HEADED.test(line)).length;
  if (headed >= 2 && headed * 4 >= lines.filter(line => line.trim() !== "").length) {
    for (const line of lines) {
      const head = HEADED.exec(line);
      if (head !== null) {
        close();
        open = { name: bare(head[2]!), at: written(head[1]!), text: "" };
      } else if (open !== undefined) open.text += `${open.text === "" ? "" : "\n"}${line}`;
    }
  } else {
    // A speaker is a name that starts lines again and again; "时间：明天" inside a message does not make one.
    const starts = new Map<string, number>();
    for (const line of lines) {
      const named = NAMED.exec(line);
      if (named !== null) starts.set(bare(named[2]!), (starts.get(bare(named[2]!)) ?? 0) + 1);
    }
    const enough = Math.max(2, Math.ceil(lines.length / 200));
    for (const line of lines) {
      const named = NAMED.exec(line), name = named === null ? undefined : bare(named[2]!);
      if (named !== null && name !== undefined && (starts.get(name) ?? 0) >= enough) {
        close();
        open = { name, at: named[1] === undefined ? 0 : written(named[1]), text: named[3]! };
      } else if (open !== undefined && line.trim() !== "") open.text += `\n${line}`;
    }
  }
  close();
  return log.done("PLAIN_TEXT");
}

/**
 * The export as a list of typed messages and the people who wrote them. Refused (CHAT_LOG_UNREADABLE)
 * when it is in no format read here or holds nothing typed.
 */
export function parseChatLog(source: string): ChatLog {
  const text = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n"), start = text.trimStart();
  let log: ChatLog | undefined;
  if (start.startsWith("{") || start.startsWith("[")) {
    let root: unknown;
    try {
      root = JSON.parse(start);
    } catch {
      // Not one JSON document: one a line, or text that happens to start with a bracket ("[2024-03-01 20:15] 小明: 在吗").
    }
    log = root === undefined ? jsonLines(start) : json(root);
  }
  const lines = text.split("\n");
  log ??= /(^|,)StrContent(,|$)/m.test(lines[0] ?? "") ? weChatMsgCsv(text) : undefined;
  log ??= whatsApp(lines) ?? plainText(lines);
  if (log === undefined) throw unreadable();
  return log;
}
