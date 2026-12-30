import { contentHash } from "../base/canonical.ts";
import type { FindingSeverity, FindingType, ImportFinding } from "./types.ts";
import { injectionPatterns, activeContentPatterns, hasCredential, hasPii } from "../base/private-text.ts";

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
/** A persona kept in separate fields is told to the models with each field cut to this many characters (PERSONA_CHARS in chat/prompt/persona.ts). */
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
