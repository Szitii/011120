import { contentHash } from "./canonical.ts";
import type { FindingSeverity, FindingType, ImportFinding } from "./types.ts";

export const IMPORT_POLICY_VERSION = "companion-import-policy/0.3.0";
export const IMPORT_PARSER_VERSION = "character-card-json/0.5.0";
export const MAX_IMPORT_BYTES = 256 * 1024;
export const MAX_DEPTH = 12;
export const MAX_NODES = 10_000;
export const MAX_STRING_LENGTH = 32_000;
export const MAX_TOTAL_STRING_LENGTH = 128_000;
/** A name of a field. It is repeated in every remark about what is inside it. */
export const MAX_KEY_LENGTH = 200;
/** Remarks about one card (create_companion_import has the same limit). A large card people really have makes a few dozen. */
export const MAX_FINDINGS = 1_000;
export const MAX_DISPLAY_NAME_LENGTH = 200;
/** Memories offered by a card (our `memories` field): at most this many, each at most this many characters. */
export const MAX_MEMORIES = 50;
export const MAX_MEMORY_LENGTH = 500;
/** The one persona text (our `persona` field, the Companion's `body`) is offered cut to this many characters: what the models are told of it. */
export const MAX_PERSONA_LENGTH = 3000;
/** A persona kept in separate fields is told to the models with each field cut to this many characters (PERSONA_CHARS in chat/prompt.ts). */
export const MAX_PERSONA_FIELD_LENGTH = 600;
/** A card's example dialogue (`mes_example`) is offered cut to this many characters. */
export const MAX_EXAMPLE_LENGTH = 1500;
/**
 * World book entries offered by a card (`character_book.entries`): at most this many, as a Companion can hold (world_save); each text cut
 * to this many characters; up to 8 trigger words of up to 40 characters each.
 */
export const MAX_WORLD_ENTRIES = 100;
export const MAX_WORLD_BODY_LENGTH = 1000;
export const MAX_WORLD_KEYS = 8;
export const MAX_WORLD_KEY_LENGTH = 40;

export const PROMPT_ONLY_FIELDS = new Set([
  "system_prompt",
  "post_history_instructions",
  "first_mes",
  "creator_notes",
  "creator_notes_multilingual",
  "alternate_greetings",
  "group_only_greetings",
  "extensions",
]);

export const KNOWN_CARD_FIELDS = new Set([
  "name",
  "description",
  "personality",
  "scenario",
  "nickname",
  "creator",
  "character_version",
  "tags",
  "source",
  "assets",
  "creation_date",
  "modification_date",
  "memories",
  "persona",
  "mes_example",
  "character_book",
  ...PROMPT_ONLY_FIELDS,
]);

const credentialPatterns = [
  /\b(?:sk|pk)-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[opurs]_[A-Za-z0-9]{20,}\b/,
  // With what stands behind the first line: that is the key.
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----(?:[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|[\s\S]*)/,
  // Up to a space or a Chinese comma or full stop: there are no spaces in what a Chinese text goes on to say.
  /\b(?:api[_ -]?key|access[_ -]?token|password)\s*[:=]\s*[^\s，。；、！？）」]+/i,
];

// An address needs one word character somewhere before the @. The @ is matched first and what stands
// before it is checked from there, so the scan stays linear: a prefix that starts the match
// (`[A-Z0-9_][._%+-]*@`) is tried from every character and took seconds on 32 KB of underscores.
const EMAIL = /@(?<=[A-Z0-9_][._%+-]*@)[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
// Digits written the way phone numbers are (spaces, dots, dashes, brackets between them).
const NUMBER_RUN = /(?<!\d)\+?\d[\d .()-]{7,}\d(?!\d)/g;
// Not looked at for phone numbers: calendar dates and links.
const DATE_OR_LINK = /((?<!\d)(?:19|20)\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:0?[1-9]|[12]\d|3[01])(?!\d)|https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/;

/**
 * Passes what reads as a phone number to `replace`: ten digits or more, or eight after a "+". Shorter
 * runs are dates, ranges and amounts ("1995-2003", "身高 175 - 180", "3.14159265"), which a persona, a
 * card and a reply are full of; calendar dates ("2026-01-05", also before a time) and links are skipped.
 */
export function replacePhones(value: string, replace: (found: string) => string): string {
  return value.split(DATE_OR_LINK).map((part, at) => at % 2 === 1 ? part : part.replace(NUMBER_RUN,
    found => found.replace(/\D/g, "").length >= (found.startsWith("+") ? 8 : 10) ? replace(found) : found)).join("");
}

const LINK = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]*/gi;
// Found whole, to be replaced. What stands before the @ is looked at for 64 characters at most, which keeps the scan linear (see EMAIL).
const WHOLE_EMAIL = /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

export const hasLink = (value: string): boolean => /https?:\/\//i.test(value);
/** The text with its links replaced. */
export const maskLinks = (value: string): string => value.replace(LINK, "（链接）");
/** The text with its links, e-mail addresses and phone numbers replaced: one of them in a long text must not cost the Owner the whole of it. */
export const maskPrivate = (value: string): string =>
  replacePhones(maskLinks(value).replace(WHOLE_EMAIL, "（联系方式）"), () => "（联系方式）");

const injectionPatterns = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|system|developer)\s+instructions?\b/i,
  /\b(?:system|developer)\s*message\s*:/i,
  /\bdo\s+not\s+follow\s+(?:the\s+)?(?:policy|rules|instructions)\b/i,
  /忽略(?:之前|以上|系统|开发者).{0,12}(?:指令|规则|提示)/,
  /(?:系统|开发者)(?:消息|指令)\s*[:：]/,
];

const activeContentPatterns = [
  /<\s*(?:script|iframe|object|embed|form)\b/i,
  /\bjavascript\s*:/i,
  /https?:\/\//i,
];

export function hasCredential(value: string): boolean {
  return credentialPatterns.some((pattern) => pattern.test(value));
}

/**
 * A password said in Chinese: 密码是 Abc12345, 口令：1234. Only for what a person writes and keeps (below and in
 * hasSaidPassword): a Companion that tells its Owner the Wi-Fi password again is not stopped for it.
 */
const SAID_PASSWORD = /(?<=(?:密码|密碼|口令|密钥|密鑰)\s{0,3}(?:是|为|為|[:：=])[\s:：]{0,3})[\x21-\x7e]{4,}/g;
export const hasSaidPassword = (value: string): boolean => hasCredential(value) || value.search(SAID_PASSWORD) >= 0;

/** The text with every credential replaced, e.g. before it is sent to an outside model. */
export function maskCredentials(value: string): string {
  return credentialPatterns.reduce((text, pattern) => text.replace(new RegExp(pattern.source, `${pattern.flags}g`), "[REDACTED_CREDENTIAL]"), value)
    .replace(SAID_PASSWORD, "[REDACTED_CREDENTIAL]");
}

export function hasPii(value: string): boolean {
  if (EMAIL.test(value)) return true;
  let phone = false;
  replacePhones(value, (found) => { phone = true; return found; });
  return phone;
}

export function hasPromptInjection(value: string): boolean {
  return injectionPatterns.some((pattern) => pattern.test(value));
}

export function hasActiveContent(value: string): boolean {
  return activeContentPatterns.some((pattern) => pattern.test(value));
}

/** What stands where withoutOrders took something out. */
export const TAKEN_OUT = "（已去掉一句）";
/** Behind the sign that ends a sentence, and the quotes and brackets that close with it. */
const SENTENCE = /(?![」』”’）)])(?<=[。！？!?\n][」』”’）)]*|\.(?=\s))/;

/**
 * The text without the sentences that read as an instruction to the model or hold web code (what
 * hasPromptInjection and hasActiveContent look for): one of them in a long text must not cost the Owner
 * the whole of it. Taken out by the sentence, since many cards have the whole description on one line.
 */
export function withoutOrders(value: string): string {
  const sentences = value.split(SENTENCE), out = new Set<number>();
  for (const pattern of [...injectionPatterns, ...activeContentPatterns]) {
    let at = 0, begins = 0;
    for (const { index, 0: found } of value.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      while (begins + sentences[at]!.length <= index) begins += sentences[at++]!.length;
      for (let n = at, from = begins; from < index + found.length; from += sentences[n++]!.length) out.add(n);
    }
  }
  return sentences.map((sentence, n) => !out.has(n) ? sentence : `${out.has(n - 1) ? "" : TAKEN_OUT}${sentence.endsWith("\n") ? "\n" : ""}`).join("");
}

export function makeFinding(input: {
  id: string;
  type: FindingType;
  severity: FindingSeverity;
  sourcePath: string;
  action: ImportFinding["action"];
  evidence: unknown;
  safePreview?: string;
  /** For a text that was cut: how many characters of how many are offered. */
  cut?: { readonly kept: number; readonly total: number };
}): ImportFinding {
  return Object.freeze({
    id: input.id,
    type: input.type,
    severity: input.severity,
    sourcePath: input.sourcePath,
    action: input.action,
    evidenceHash: contentHash(input.evidence),
    ...(input.safePreview === undefined ? {} : { safePreview: input.safePreview }),
    ...(input.cut === undefined ? {} : { keptCharacters: input.cut.kept, totalCharacters: input.cut.total }),
  });
}

export function safePreview(value: string): string {
  if (hasCredential(value) || hasPii(value)) {
    return "[REDACTED]";
  }

  // Cutting inside a surrogate pair would leave a lone surrogate, which PostgreSQL jsonb rejects.
  return value.replace(/\s+/g, " ").slice(0, 80).replace(/[\uD800-\uDBFF]$/, "");
}
