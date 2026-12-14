import { contentHash } from "./canonical.ts";
import type { FindingSeverity, FindingType, ImportFinding } from "./types.ts";

export const IMPORT_POLICY_VERSION = "companion-import-policy/0.1.0";
export const IMPORT_PARSER_VERSION = "character-card-json/0.3.0";
export const MAX_IMPORT_BYTES = 256 * 1024;
export const MAX_DEPTH = 12;
export const MAX_NODES = 10_000;
export const MAX_STRING_LENGTH = 32_000;
export const MAX_TOTAL_STRING_LENGTH = 128_000;
export const MAX_DISPLAY_NAME_LENGTH = 200;
/** Memories offered by a card (our `memories` field): at most this many, each at most this many characters. */
export const MAX_MEMORIES = 50;
export const MAX_MEMORY_LENGTH = 500;
/** The one persona text (our `persona` field, the Companion's `body`) is offered cut to this many characters: what the models are told of it. */
export const MAX_PERSONA_LENGTH = 3000;
/** A card's example dialogue (`mes_example`) is offered cut to this many characters. */
export const MAX_EXAMPLE_LENGTH = 1500;
/**
 * World book entries offered by a card (`character_book.entries`): at most this many; each text cut
 * to this many characters; up to 8 trigger words of up to 40 characters each.
 */
export const MAX_WORLD_ENTRIES = 50;
export const MAX_WORLD_BODY_LENGTH = 1000;
export const MAX_WORLD_KEYS = 8;
export const MAX_WORLD_KEY_LENGTH = 40;

export const PROMPT_ONLY_FIELDS = new Set([
  "system_prompt",
  "post_history_instructions",
  "first_mes",
  "scenario",
  "creator_notes",
  "alternate_greetings",
  "extensions",
]);

export const KNOWN_CARD_FIELDS = new Set([
  "name",
  "description",
  "personality",
  "creator",
  "character_version",
  "tags",
  "memories",
  "persona",
  "mes_example",
  "character_book",
  ...PROMPT_ONLY_FIELDS,
]);

const credentialPatterns = [
  /\b(?:sk|pk)-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[opurs]_[A-Za-z0-9]{20,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:api[_ -]?key|access[_ -]?token|password)\s*[:=]\s*\S+/i,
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

/** The text with every credential replaced, e.g. before it is sent to an outside model. */
export function maskCredentials(value: string): string {
  return credentialPatterns.reduce((text, pattern) => text.replace(new RegExp(pattern.source, `${pattern.flags}g`), "[REDACTED_CREDENTIAL]"), value);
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

export function makeFinding(input: {
  id: string;
  type: FindingType;
  severity: FindingSeverity;
  sourcePath: string;
  action: ImportFinding["action"];
  evidence: unknown;
  safePreview?: string;
}): ImportFinding {
  return Object.freeze({
    id: input.id,
    type: input.type,
    severity: input.severity,
    sourcePath: input.sourcePath,
    action: input.action,
    evidenceHash: contentHash(input.evidence),
    ...(input.safePreview === undefined ? {} : { safePreview: input.safePreview }),
  });
}

export function safePreview(value: string): string {
  if (hasCredential(value) || hasPii(value)) {
    return "[REDACTED]";
  }

  // Cutting inside a surrogate pair would leave a lone surrogate, which PostgreSQL jsonb rejects.
  return value.replace(/\s+/g, " ").slice(0, 80).replace(/[\uD800-\uDBFF]$/, "");
}
