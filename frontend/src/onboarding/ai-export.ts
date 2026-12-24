import type { AiChatImportInput } from "../../../contracts/chat.ts";
import { filePieces, isZip, unzippedPieces, zipEntries, type ByteSource, type ZipEntry } from "./zip-reader.ts";

/**
 * Reads the official data exports of ChatGPT and Claude on the phone. Both are one JSON list of
 * conversations, sometimes cut over several files, and can be hundreds of megabytes. So a file is never
 * held whole: it is split into its conversations as it is read, and only the words of the two
 * speakers are kept.
 */
export type AiChatMessage = AiChatImportInput["messages"][number];

export interface AiConversation {
  id: string;
  source: "CHATGPT" | "CLAUDE";
  title: string;
  /** Milliseconds since 1970 of the first and the last message; undefined when the export has no dates. */
  from?: number;
  to?: number;
  /** All messages of the two speakers; `messages` holds the newest of them that can be sent at all. */
  total: number;
  messages: AiChatMessage[];
  /** What `messages` take in the request body. */
  bytes: number;
}

/** The contract allows 4 MB for the whole body; this leaves room for the name and the braces around the list. */
export const AI_CHAT_BODY_BYTES = 4_000_000 - 2_000;
/** The server needs this many answers of the companion to hear how it speaks. */
export const AI_CHAT_MIN_ANSWERS = 10;
/** Unpacked conversations beyond this take a phone minutes and more memory than it gives an app. */
export const AI_EXPORT_MAX_BYTES = 400 * 1024 * 1024;
const MAX_CONVERSATION_BYTES = 64 * 1024 * 1024;
const HEAD_BYTES = 64;
/** How long reading may hold the screen before it lets it draw. */
const HOLD_MS = 24;

export type AiExportProblem = "TOO_LARGE" | "DAMAGED" | "LOCKED" | "NO_CHATS" | "STOPPED";

export class AiExportError extends Error {
  readonly problem: AiExportProblem;
  constructor(problem: AiExportProblem) {
    super(problem);
    this.problem = problem;
  }
}

const problems: Record<AiExportProblem, string> = {
  TOO_LARGE: "这份导出太大，手机读不下。可以改用「搬家信」，让 TA 自己把重要的事写下来。",
  DAMAGED: "这份文件读不完整，可能没下载完。请重新下载后再选一次。",
  LOCKED: "这个压缩包设了密码。请解开后选择里面的 conversations.json。",
  NO_CHATS: "没有找到对话。请选择官方导出的 zip，或解开后名字以 conversations 开头的 .json 文件。",
  STOPPED: "已停止读取。",
};

export function aiExportMessage(error: unknown): string {
  return problems[error instanceof AiExportError ? error.problem : "DAMAGED"];
}

type Json = Record<string, unknown>;

function record(value: unknown): Json | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const QUOTE = 0x22, BACKSLASH = 0x5c, OPEN_LIST = 0x5b, CLOSE_LIST = 0x5d, OPEN_OBJECT = 0x7b, CLOSE_OBJECT = 0x7d;

/**
 * Cuts a JSON list into the bytes of its objects, piece by piece. A file that is one object is that one
 * object. Works on bytes because no part of a UTF-8 character can be mistaken for a bracket or a quote.
 */
export class JsonObjectSplitter {
  private depth = 0;
  private root = 0;
  private started = false;
  private inString = false;
  private escaped = false;
  private parts: Uint8Array[] = [];
  private length = 0;
  private readonly limit: number;
  /** Objects too large to hold, left out. */
  skipped = 0;

  constructor(limit = MAX_CONVERSATION_BYTES) { this.limit = limit; }

  push(piece: Uint8Array): Uint8Array[] {
    const found: Uint8Array[] = [];
    let from = this.depth > this.root ? 0 : -1;
    for (let i = 0; i < piece.length;) {
      if (this.inString) {
        if (this.escaped) { this.escaped = false; i++; continue; }
        const quote = piece.indexOf(QUOTE, i);
        const end = quote < 0 ? piece.length : quote;
        let slash = end;
        while (slash > i && piece[slash - 1] === BACKSLASH) slash--;
        const escapesNext = (end - slash) % 2 === 1;
        if (quote < 0) { this.escaped = escapesNext; break; }
        if (!escapesNext) this.inString = false;
        i = quote + 1;
        continue;
      }
      const byte = piece[i];
      if (byte === QUOTE) this.inString = true;
      else if (byte === OPEN_LIST || byte === OPEN_OBJECT) {
        if (!this.started) {
          this.started = true;
          if (byte === OPEN_LIST) this.root = 1;
        }
        if (this.depth === this.root && byte === OPEN_OBJECT) from = i;
        this.depth++;
      } else if (byte === CLOSE_LIST || byte === CLOSE_OBJECT) {
        this.depth--;
        if (this.depth === this.root && from >= 0) {
          this.keep(piece.subarray(from, i + 1));
          from = -1;
          if (this.length > this.limit) this.skipped++;
          else found.push(join(this.parts, this.length));
          this.parts = [];
          this.length = 0;
        }
      }
      i++;
    }
    if (from >= 0) this.keep(piece.subarray(from));
    return found;
  }

  /** True when the file ended inside an object. */
  get unfinished() { return this.depth > 0; }

  private keep(part: Uint8Array) {
    this.length += part.length;
    if (this.length > this.limit) this.parts = [];
    else this.parts.push(part);
  }
}

function join(parts: Uint8Array[], length: number): Uint8Array {
  if (parts.length === 1) return parts[0];
  const whole = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}

/** Marks of sources and files that the ChatGPT app turns into links; as plain text they are noise. */
const CITATION = /\ue200[^\ue201]*\ue201|【\d+(?::\d+)?†[^】]*】/g;
/** A lone half of an emoji or a null character is refused by the server's database. */
const BROKEN = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function clean(value: string): string {
  return value.replace(CITATION, "").replace(BROKEN, "").trim();
}

const encoder = new TextEncoder();
const wireBytes = (message: AiChatMessage) => encoder.encode(JSON.stringify(message)).length + 1;

function newest(messages: AiChatMessage[], limit: number): { messages: AiChatMessage[]; bytes: number } {
  let bytes = 0;
  let from = messages.length;
  while (from > 0) {
    const next = wireBytes(messages[from - 1]);
    if (bytes + next > limit) break;
    bytes += next;
    from--;
  }
  return { messages: from ? messages.slice(from) : messages, bytes };
}

/** Nothing for a time the calendar or the server cannot take: a wrong date must not cost the whole chat. */
function moment(ms: number): { at?: number } {
  return ms > 0 && ms <= 8.64e15 ? { at: Math.round(ms) } : {};
}

const shownTypes = new Set(["text", "multimodal_text"]);

/** What a ChatGPT message says to the reader; empty for system, tool, hidden and picture-only messages. */
function chatGptMessage(value: unknown): AiChatMessage | undefined {
  const message = record(value);
  const role = record(message?.author)?.role;
  const content = record(message?.content);
  const metadata = record(message?.metadata);
  if (!message || !content || (role !== "user" && role !== "assistant")) return;
  // An assistant's message to a tool has the tool as its recipient; its thinking has a channel of its own.
  if (message.recipient !== undefined && message.recipient !== null && message.recipient !== "all") return;
  if (message.channel === "analysis" || metadata?.is_visually_hidden_from_conversation === true) return;
  if (!shownTypes.has(text(content.content_type))) return;
  const parts = Array.isArray(content.parts) ? content.parts : [content.text];
  // Of the parts that are not text, only a spoken message carries words.
  const said = clean(parts.map(part => typeof part === "string" ? part : text(record(part)?.text)).filter(Boolean).join("\n"));
  if (!said) return;
  return { role: role === "user" ? "USER" : "ASSISTANT", text: said, ...moment(Number(message.create_time) * 1000) };
}

/** The branch on screen: from current_node up to the root. Edited and regenerated messages hang on other branches. */
function chatGptBranch(mapping: Json, current: unknown): unknown[] {
  let id = text(current);
  if (!Object.hasOwn(mapping, id)) {
    // Without a current node, the newest message that has no answer is where the chat stands.
    let latest = -1;
    for (const [key, value] of Object.entries(mapping)) {
      const node = record(value);
      const at = Number(record(node?.message)?.create_time ?? 0);
      if (!(Array.isArray(node?.children) && node.children.length) && at >= latest) { latest = at; id = key; }
    }
  }
  const messages: unknown[] = [];
  const seen = new Set<string>();
  while (id && Object.hasOwn(mapping, id) && !seen.has(id)) {
    seen.add(id);
    const node = record(mapping[id]);
    messages.push(node?.message);
    id = text(node?.parent);
  }
  return messages.reverse();
}

function claudeMessage(value: unknown): AiChatMessage | undefined {
  const message = record(value);
  if (!message || (message.sender !== "human" && message.sender !== "assistant")) return;
  // `text` has a placeholder where a tool or a thought stood, so the blocks go first.
  const blocks = Array.isArray(message.content) ? message.content.map(record) : [];
  const said = clean(blocks.length
    ? blocks.map(block => block?.type === "text" || block?.type === "voice_note" ? text(block.text) : "").filter(Boolean).join("\n")
    : text(message.text));
  if (!said) return;
  return { role: message.sender === "human" ? "USER" : "ASSISTANT", text: said, ...moment(Date.parse(text(message.created_at))) };
}

/** One conversation of either export; undefined when it is neither or has no words of both speakers. */
export function readConversation(value: unknown, fallbackId = ""): AiConversation | undefined {
  const raw = record(value);
  const mapping = record(raw?.mapping);
  if (!raw || (!mapping && !Array.isArray(raw.chat_messages))) return;
  const all = (mapping ? chatGptBranch(mapping, raw.current_node).map(chatGptMessage) : (raw.chat_messages as unknown[]).map(claudeMessage))
    .filter(message => message !== undefined);
  if (!all.some(message => message.role === "ASSISTANT")) return;
  const dates = all.flatMap(message => message.at ?? []);
  return {
    id: text(mapping ? raw.conversation_id ?? raw.id : raw.uuid) || fallbackId,
    source: mapping ? "CHATGPT" : "CLAUDE",
    title: text(mapping ? raw.title : raw.name).trim() || "未命名对话",
    ...(dates.length ? { from: dates[0], to: dates[dates.length - 1] } : {}),
    total: all.length,
    ...newest(all, AI_CHAT_BODY_BYTES),
  };
}

const CONVERSATION_FILE = /(?:^|\/)conversations[^/]*\.json$/i;

export interface ExportFile extends ByteSource { name: string }

export interface AiExportProgress { percent: number; conversations: number }

/**
 * The conversations of the picked files (zips, or .json files taken out of one), newest first. Throws
 * AiExportError. `stopped` is asked between pieces, so leaving the page ends the reading.
 */
export async function readAiExport(files: readonly ExportFile[], options: {
  onProgress?: (progress: AiExportProgress) => void; stopped?: () => boolean; maxBytes?: number;
} = {}): Promise<{ conversations: AiConversation[]; skipped: number }> {
  const maxBytes = options.maxBytes ?? AI_EXPORT_MAX_BYTES;
  const parts: { source: ByteSource; entry?: ZipEntry; size: number }[] = [];
  for (const file of files) {
    if (!file.size) continue;
    const head = await file.read(0, HEAD_BYTES);
    if (!isZip(head)) {
      // A page or a picture picked by mistake is not a damaged export.
      if (!/^\uFEFF?\s*[[{]/.test(new TextDecoder().decode(head))) throw new AiExportError("NO_CHATS");
      parts.push({ source: file, size: file.size });
      continue;
    }
    const entries = await zipEntries(file);
    if (!entries) throw new AiExportError("DAMAGED");
    const wanted = entries.filter(entry => CONVERSATION_FILE.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
    if (wanted.some(entry => entry.encrypted)) throw new AiExportError("LOCKED");
    for (const entry of wanted) parts.push({ source: file, entry, size: entry.size });
  }
  const total = parts.reduce((sum, part) => sum + part.size, 0);
  if (total > maxBytes) throw new AiExportError("TOO_LARGE");

  const found = new Map<string, AiConversation>();
  let skipped = 0;
  let read = 0;
  let since = Date.now();
  const breathe = async () => {
    if (options.stopped?.()) throw new AiExportError("STOPPED");
    if (Date.now() - since < HOLD_MS) return;
    options.onProgress?.({ percent: Math.min(99, Math.floor(read / total * 100)), conversations: found.size });
    await new Promise(resolve => setTimeout(resolve, 0));
    since = Date.now();
  };

  for (const [index, { source, entry }] of parts.entries()) {
    const splitter = new JsonObjectSplitter();
    try {
      for await (const piece of entry ? unzippedPieces(source, entry) : filePieces(source)) {
        read += piece.length;
        // The size in a zip's directory is only what the zip says.
        if (read > maxBytes) throw new AiExportError("TOO_LARGE");
        for (const bytes of splitter.push(piece)) {
          const conversation = readConversation(JSON.parse(new TextDecoder().decode(bytes)), `${index}-${found.size}`);
          const known = conversation && found.get(conversation.id);
          // The same conversation in two picked files: the longer one is the later export.
          if (conversation && (!known || conversation.total > known.total)) found.set(conversation.id, conversation);
          await breathe();
        }
        await breathe();
      }
    } catch (error) {
      if (error instanceof AiExportError) throw error;
      throw new AiExportError("DAMAGED");
    }
    if (splitter.unfinished) throw new AiExportError("DAMAGED");
    skipped += splitter.skipped;
  }
  if (!found.size) throw new AiExportError(skipped ? "TOO_LARGE" : "NO_CHATS");
  return { conversations: [...found.values()].sort((a, b) => (b.to ?? 0) - (a.to ?? 0)), skipped };
}

export function countAnswers(conversations: readonly AiConversation[]): number {
  return conversations.reduce((sum, item) => sum + item.messages.filter(message => message.role === "ASSISTANT").length, 0);
}

/** The conversations with this in their title or in what was said: titles rarely name the companion. */
export function searchConversations(conversations: readonly AiConversation[], query: string): readonly AiConversation[] {
  const wanted = query.trim();
  if (!wanted) return conversations;
  // Only letters with a case need the slower way: this runs over every chat while the visitor types.
  const cased = wanted.toLowerCase() !== wanted.toUpperCase() && new RegExp(wanted.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "i");
  const has = (words: string) => cased ? cased.test(words) : words.includes(wanted);
  return conversations.filter(item => has(item.title) || item.messages.some(message => has(message.text)));
}

/**
 * The request for the picked conversations. What does not fit is left out from the oldest end; the
 * messages of one conversation stay together, so an answer still follows its question.
 */
export function aiChatInput(name: string, picked: readonly AiConversation[], limit = AI_CHAT_BODY_BYTES): AiChatImportInput {
  const kept: AiChatMessage[][] = [];
  let room = limit;
  for (const conversation of [...picked].sort((a, b) => (b.to ?? 0) - (a.to ?? 0))) {
    const part = conversation.bytes <= room ? conversation : newest(conversation.messages, room);
    kept.unshift(part.messages);
    room -= part.bytes;
    if (part.messages.length < conversation.total) break;
  }
  const sources = new Set(picked.map(item => item.source));
  return { source: sources.size === 1 ? [...sources][0] : "OTHER", name: name.trim(), messages: kept.flat() };
}
