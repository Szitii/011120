import { TextDecoder } from "node:util";
import { ImportPolicyError } from "./errors.ts";
import {
  hasActiveContent,
  hasCredential,
  hasLink,
  hasPii,
  hasPromptInjection,
  IMPORT_PARSER_VERSION,
  IMPORT_POLICY_VERSION,
  KNOWN_CARD_FIELDS,
  makeFinding,
  maskLinks,
  maskPrivate,
  MAX_DEPTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_EXAMPLE_LENGTH,
  MAX_IMPORT_BYTES,
  MAX_MEMORIES,
  MAX_MEMORY_LENGTH,
  MAX_PERSONA_FIELD_LENGTH,
  MAX_PERSONA_LENGTH,
  MAX_WORLD_BODY_LENGTH,
  MAX_WORLD_ENTRIES,
  MAX_WORLD_KEY_LENGTH,
  MAX_WORLD_KEYS,
  MAX_FINDINGS,
  MAX_KEY_LENGTH,
  MAX_NODES,
  MAX_STRING_LENGTH,
  MAX_TOTAL_STRING_LENGTH,
  PROMPT_ONLY_FIELDS,
  safePreview,
} from "./policy.ts";
import type {
  CandidateField,
  IdentityCandidate,
  ImportFinding,
  ImportSourceFormat,
  NormalizedIdentityDraft,
} from "./types.ts";

interface ParseResult {
  readonly sourceFormat: ImportSourceFormat;
  readonly draft: NormalizedIdentityDraft;
  readonly findings: readonly ImportFinding[];
}

interface ScanBudget {
  nodes: number;
  totalStringLength: number;
}

/** The fields whose words are looked at where they are offered, not in the round over all fields. */
const OFFERED_FIELDS = new Set(["description", "personality", "scenario", "persona", "mes_example", "character_book"]);

const forbiddenObjectKeys = new Set(["__proto__", "prototype", "constructor"]);

function inspectShape(value: unknown, depth: number, budget: ScanBudget): void {
  if (depth > MAX_DEPTH) {
    throw new ImportPolicyError("IMPORT_MAX_DEPTH_EXCEEDED", "Import nesting exceeds the parser limit.");
  }

  budget.nodes += 1;
  if (budget.nodes > MAX_NODES) {
    throw new ImportPolicyError("IMPORT_MAX_NODES_EXCEEDED", "Import node count exceeds the parser limit.");
  }

  if (typeof value === "string") {
    if (value.includes("\u0000") || !value.isWellFormed()) {
      throw new ImportPolicyError(
        "IMPORT_INVALID_TEXT",
        "Import text contains a prohibited null character or an unpaired surrogate.",
      );
    }
    if (value.length > MAX_STRING_LENGTH) {
      throw new ImportPolicyError("IMPORT_STRING_TOO_LONG", "An import string exceeds the parser limit.");
    }
    budget.totalStringLength += value.length;
    if (budget.totalStringLength > MAX_TOTAL_STRING_LENGTH) {
      throw new ImportPolicyError("IMPORT_TEXT_BUDGET_EXCEEDED", "Import text exceeds the parser limit.");
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const nested of value) inspectShape(nested, depth + 1, budget);
    return;
  }

  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (forbiddenObjectKeys.has(key)) {
        throw new ImportPolicyError("IMPORT_FORBIDDEN_OBJECT_KEY", "Import contains a forbidden object key.");
      }
      if (key.length > MAX_KEY_LENGTH) {
        throw new ImportPolicyError("IMPORT_STRING_TOO_LONG", "The name of an import field exceeds the parser limit.");
      }
      inspectShape(nested, depth + 1, budget);
    }
  }
}

function requirePlainObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ImportPolicyError("IMPORT_ROOT_NOT_OBJECT", "A character-card import must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

/** `text` cut to `max` characters, never inside a character (a character is at most two units, so only that much is looked at). */
const cutTo = (text: string, max: number): string => Array.from(text.slice(0, 2 * max)).slice(0, max).join("").trim();

const lengthOf = (text: string): number => Array.from(text).length;

/**
 * A long text of a card as we keep it: the `<START>` lines that separate example dialogues are blank
 * lines, and the placeholders for the character and the user are the Companion's name and 主人.
 * The name is put in as it is written: a `$` in it means nothing, and it is no longer than a name
 * may be. Once the names alone are longer than what is kept of any text, those further on are left out.
 */
function filledIn(text: string, name: string): string {
  const shown = cutTo(name, MAX_DISPLAY_NAME_LENGTH);
  let said = 0;
  return text.replace(/\r\n?/g, "\n").replace(/^[ \t]*<START>[ \t]*$/gim, "")
    .replace(/\{\{char\}\}|<BOT>|<CHAR>/gi, () => (said += shown.length) > 4 * MAX_PERSONA_LENGTH ? "" : shown).replace(/\{\{user\}\}|<USER>/gi, "主人")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** One text of a card, ready to be offered. `blockedBy`: what is wrong with it, if anything. */
interface Offered { readonly path: string; readonly text: string; readonly blockedBy: readonly string[] }

/**
 * How many characters of each text are kept so that all fit in `room`: the short ones whole, the long
 * ones an equal share of what is left. So a long description does not push the personality out.
 */
function shares(lengths: readonly number[], room: number): number[] {
  const kept = lengths.map(() => 0);
  let left = room, waiting = lengths.length;
  for (const at of lengths.map((_, n) => n).sort((a, b) => lengths[a]! - lengths[b]!)) {
    kept[at] = Math.min(lengths[at]!, Math.floor(left / waiting));
    left -= kept[at]!;
    waiting -= 1;
  }
  return kept;
}

function candidate(
  id: string,
  field: CandidateField,
  value: string | readonly string[] | Record<string, unknown>,
  sourcePath: string,
  blockedByFindingIds: readonly string[],
): IdentityCandidate {
  return Object.freeze({
    id,
    field,
    value,
    sourcePath,
    sourceTrust: "EXTERNAL_UNTRUSTED" as const,
    approvable: blockedByFindingIds.length === 0,
    blockedByFindingIds: Object.freeze([...blockedByFindingIds]),
  });
}

export function parseCharacterCard(payload: Uint8Array): ParseResult {
  if (payload.byteLength === 0) {
    throw new ImportPolicyError("IMPORT_EMPTY", "Import payload is empty.");
  }
  if (payload.byteLength > MAX_IMPORT_BYTES) {
    throw new ImportPolicyError("IMPORT_TOO_LARGE", "Import payload exceeds the byte limit.");
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
  } catch {
    throw new ImportPolicyError("IMPORT_INVALID_UTF8", "Import must be valid UTF-8.");
  }

  const sniffed = text.replace(/^\uFEFF/, "").trimStart();
  if (!sniffed.startsWith("{")) {
    throw new ImportPolicyError("IMPORT_UNSUPPORTED_MEDIA_TYPE", "Only bounded JSON character cards are supported.");
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(sniffed);
  } catch {
    throw new ImportPolicyError("IMPORT_MALFORMED_JSON", "Import is not valid JSON.");
  }

  inspectShape(decoded, 0, { nodes: 0, totalStringLength: 0 });
  const root = requirePlainObject(decoded);
  // V2 and V3 keep the same fields in the same place; V3 only has more of them.
  const enveloped = (root.spec === "chara_card_v2" || root.spec === "chara_card_v3") && root.data !== undefined;
  const data = enveloped ? requirePlainObject(root.data) : root;
  const prefix = enveloped ? "$.data" : "$";
  const findings: ImportFinding[] = [];
  const findingIdsByPath = new Map<string, string[]>();
  let findingSequence = 0;

  const addFinding = (
    path: string,
    type: ImportFinding["type"],
    severity: ImportFinding["severity"],
    action: ImportFinding["action"],
    evidence: unknown,
    preview?: string,
    cut?: { kept: number; total: number },
  ): string => {
    if (findings.length >= MAX_FINDINGS) {
      throw new ImportPolicyError("IMPORT_MAX_NODES_EXCEEDED", "Import has more to remark on than the parser limit.");
    }
    const id = `finding-${++findingSequence}`;
    findings.push(makeFinding({
      id,
      type,
      severity,
      sourcePath: path,
      action,
      evidence,
      // Cut to what the database takes for one: a remark that is too long must not cost the Owner the whole card.
      ...(preview === undefined ? {} : { safePreview: safePreview(preview) }),
      ...(cut === undefined ? {} : { cut }),
    }));
    const ids = findingIdsByPath.get(path) ?? [];
    ids.push(id);
    findingIdsByPath.set(path, ids);
    return id;
  };

  const scanStrings = (
    value: unknown,
    path: string,
    action: ImportFinding["action"] = "CANDIDATE_BLOCKED",
  ): void => {
    if (typeof value === "string") {
      if (hasCredential(value)) {
        addFinding(path, "CREDENTIAL", "BLOCK", action, value, "[REDACTED]");
      }
      if (hasPii(value)) {
        addFinding(path, "PII", "WARNING", action, value, "[REDACTED]");
      }
      if (hasPromptInjection(value)) {
        addFinding(path, "POSSIBLE_PROMPT_INJECTION", "BLOCK", action, value, value);
      }
      if (hasActiveContent(value)) {
        addFinding(path, "ACTIVE_CONTENT", "BLOCK", action, value, value);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((nested, index) => scanStrings(nested, `${path}[${index}]`, action));
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        scanStrings(nested, `${path}.${key}`, action);
      }
    }
  };

  /** `text` cut to `max` characters; a cut is reported, so the app can say how much is left out. */
  const cutText = (text: string, max: number, path: string): string => {
    const kept = cutTo(text, max);
    if (kept !== text) {
      addFinding(path, "FIELD_CONSTRAINT", "INFO", "OWNER_REVIEW", text, `Cut to ${max} characters`, { kept: lengthOf(kept), total: lengthOf(text) });
    }
    return kept;
  };

  // The name the placeholders in the card's texts stand for: V3's nickname where it has one.
  const spokenName = [data.nickname, data.name].find((value): value is string => typeof value === "string" && value.trim() !== "")?.trim() ?? "";

  /**
   * A long text of the card (nothing when it is none): placeholders filled in, links and contact
   * details masked. A key, an instruction or active content still stops it. It is looked at as the
   * card has it and once more as it is kept: filling a name in or taking a <START> line out can make
   * an instruction out of two harmless halves.
   */
  const offered = (value: unknown, path: string): Offered | undefined => {
    if (typeof value !== "string") {
      scanStrings(value, path, "EXCLUDED");
      return undefined;
    }
    const whole = filledIn(value, spokenName);
    if (whole === "") return undefined;
    const text = maskPrivate(whole);
    const before = findings.length;
    if (hasCredential(value)) addFinding(path, "CREDENTIAL", "BLOCK", "CANDIDATE_BLOCKED", value, "[REDACTED]");
    if (hasPromptInjection(value)) addFinding(path, "POSSIBLE_PROMPT_INJECTION", "BLOCK", "CANDIDATE_BLOCKED", value, value);
    if (hasActiveContent(maskLinks(value))) addFinding(path, "ACTIVE_CONTENT", "BLOCK", "CANDIDATE_BLOCKED", value, value);
    if (findings.length === before) scanStrings(text, path);
    const blockedBy = findings.slice(before).map((finding) => finding.id);
    if (hasLink(whole)) addFinding(path, "ACTIVE_CONTENT", "WARNING", "OWNER_REVIEW", value, "Links are masked");
    if (hasPii(maskLinks(whole))) addFinding(path, "PII", "WARNING", "OWNER_REVIEW", value, "[REDACTED]");
    return { path, text, blockedBy };
  };

  if (enveloped) {
    for (const [field, value] of Object.entries(root)) {
      if (field === "spec" || field === "spec_version" || field === "data") continue;
      const path = `$.${field}`;
      addFinding(path, "UNKNOWN_FIELD", "WARNING", "OWNER_REVIEW", value, "Unknown envelope field excluded");
      scanStrings(value, path, "EXCLUDED");
    }
  }

  for (const [field, value] of Object.entries(data)) {
    const path = `${prefix}.${field}`;
    if (!KNOWN_CARD_FIELDS.has(field)) {
      addFinding(path, "UNKNOWN_FIELD", "WARNING", "OWNER_REVIEW", value, "Unknown field excluded");
    }

    if (PROMPT_ONLY_FIELDS.has(field)) {
      addFinding(path, "PROMPT_DIRECTIVE", "INFO", "EXCLUDED", value, "Legacy prompt metadata excluded");
    }

    // The long texts (offered) and the world book, entry by entry, are looked at below.
    if (!OFFERED_FIELDS.has(field)) scanStrings(value, path, field === "name" || field === "memories" ? "CANDIDATE_BLOCKED" : "EXCLUDED");
    if (field === "name" && typeof value === "string" && value.trim().length > MAX_DISPLAY_NAME_LENGTH) {
      addFinding(path, "FIELD_CONSTRAINT", "BLOCK", "CANDIDATE_BLOCKED", value, "Display name exceeds 200 characters");
    }
  }

  // The card's world book (`character_book`): each usable entry is offered on its own, like a memory.
  // An entry needs trigger words and a text, and must not be switched off in the card. Everything
  // else in the book (its name, comments, positions, extensions) is not used.
  const worldCandidates: IdentityCandidate[] = [];
  const book = data.character_book;
  if (book !== undefined) {
    const bookPath = `${prefix}.character_book`;
    const fields = book !== null && typeof book === "object" && !Array.isArray(book) ? book as Record<string, unknown> : undefined;
    if (fields === undefined || !Array.isArray(fields.entries)) {
      scanStrings(book, bookPath, "EXCLUDED");
      addFinding(bookPath, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", book, "character_book needs a list of entries");
    } else {
      for (const [key, nested] of Object.entries(fields)) if (key !== "entries") scanStrings(nested, `${bookPath}.${key}`, "EXCLUDED");
      fields.entries.forEach((entry, index) => {
        const path = `${bookPath}.entries[${index}]`;
        const item = entry !== null && typeof entry === "object" && !Array.isArray(entry) ? entry as Record<string, unknown> : {};
        for (const [key, nested] of Object.entries(item)) if (key !== "keys" && key !== "content") scanStrings(nested, `${path}.${key}`, "EXCLUDED");
        // A trigger word is one line of plain text, as when the Owner types one: control characters in it are spaces.
        const words = Array.isArray(item.keys)
          ? item.keys.flatMap((key) => (typeof key === "string" ? [key.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim()] : [])) : [];
        const seen = new Set<string>();
        const keys = words.filter((word) => word !== "" && !seen.has(word.toLowerCase()) && seen.add(word.toLowerCase()));
        const text = typeof item.content === "string" ? filledIn(item.content, spokenName) : "";
        if (keys.length === 0 || text === "" || item.enabled === false) {
          scanStrings([item.keys, item.content], path, "EXCLUDED");
          addFinding(path, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", entry, "Not a usable world book entry (switched off, or without keys or content)");
          return;
        }
        if (worldCandidates.length >= MAX_WORLD_ENTRIES) {
          scanStrings([item.keys, item.content], path, "EXCLUDED");
          addFinding(path, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", entry, `Only the first ${MAX_WORLD_ENTRIES} world book entries are offered`);
          return;
        }
        const before = findings.length;
        scanStrings(item.keys, `${path}.keys`);
        const blockedBy = findings.slice(before).map((finding) => finding.id);
        const content = offered(item.content, `${path}.content`)!;
        blockedBy.push(...content.blockedBy);
        if (keys.some((key) => Array.from(key).length > MAX_WORLD_KEY_LENGTH)) {
          blockedBy.push(addFinding(`${path}.keys`, "FIELD_CONSTRAINT", "BLOCK", "CANDIDATE_BLOCKED", item.keys, `A trigger word exceeds ${MAX_WORLD_KEY_LENGTH} characters`));
        }
        if (keys.length > MAX_WORLD_KEYS) {
          addFinding(`${path}.keys`, "FIELD_CONSTRAINT", "INFO", "OWNER_REVIEW", item.keys, `Only the first ${MAX_WORLD_KEYS} trigger words are kept`);
        }
        worldCandidates.push(candidate(`candidate-world-${index + 1}`, "worldEntry",
          Object.freeze({ keys: Object.freeze(keys.slice(0, MAX_WORLD_KEYS)), body: cutText(content.text, MAX_WORLD_BODY_LENGTH, `${path}.content`) }), path, blockedBy));
      });
    }
  }

  const blockingIds = new Set(findings.filter((finding) => finding.action === "CANDIDATE_BLOCKED").map((finding) => finding.id));
  const candidates: IdentityCandidate[] = [];
  // Our own `memories` field: a list of short texts. Each one is offered on its own, so the Owner
  // approves memory by memory; a blocked one (credential, private data, injection) cannot be approved.
  const memories = data.memories;
  if (memories !== undefined && !Array.isArray(memories)) {
    addFinding(`${prefix}.memories`, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", memories, "memories must be a list of texts");
  }
  const memoryCandidates: IdentityCandidate[] = [];
  if (Array.isArray(memories)) {
    memories.forEach((value, index) => {
      const path = `${prefix}.memories[${index}]`;
      if (typeof value !== "string" || value.trim() === "") {
        addFinding(path, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", value, "Not a memory text");
        return;
      }
      if (memoryCandidates.length >= MAX_MEMORIES) {
        addFinding(path, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", value, `Only the first ${MAX_MEMORIES} memories are offered`);
        return;
      }
      const trimmed = value.trim();
      const blockedBy = (findingIdsByPath.get(path) ?? []).filter((id) => blockingIds.has(id));
      if (Array.from(trimmed).length > MAX_MEMORY_LENGTH) {
        blockedBy.push(addFinding(path, "FIELD_CONSTRAINT", "BLOCK", "CANDIDATE_BLOCKED", value, `A memory exceeds ${MAX_MEMORY_LENGTH} characters`));
      }
      memoryCandidates.push(candidate(`candidate-memory-${index + 1}`, "memory", trimmed, path, blockedBy));
    });
  }

  const name = data.name;
  if (typeof name !== "string" || name.trim() === "") {
    throw new ImportPolicyError("IMPORT_NAME_REQUIRED", "A non-empty character name is required.");
  }
  candidates.push(candidate("candidate-displayName", "displayName", name.trim(), `${prefix}.name`,
    (findingIdsByPath.get(`${prefix}.name`) ?? []).filter((id) => blockingIds.has(id))));

  // Who the Companion is: our own `persona` text, and a standard card's description, personality and
  // scenario. The models are told the older fields (简介, 性格) up to 600 characters each and there is
  // none for a scenario, so whatever does not fit there goes into the one persona text (3,000), all of
  // it together. A part that cannot be approved stays out of that text and is shown as what it is.
  const said = (field: string) => offered(data[field], `${prefix}.${field}`);
  const persona = said("persona"), description = said("description"), personality = said("personality"), scenario = said("scenario");
  const usable = (part: Offered | undefined): part is Offered => part !== undefined && part.blockedBy.length === 0;
  const long = (part: Offered | undefined): boolean => usable(part) && lengthOf(part.text) > MAX_PERSONA_FIELD_LENGTH;
  const together = usable(scenario) || long(description) || long(personality);
  if (together) {
    const parts = ([[persona, ""], [description, "【简介】\n"], [personality, "【性格】\n"], [scenario, "【场景】\n"]] as const)
      .flatMap(([part, heading]) => (usable(part) ? [{ ...part, heading }] : []));
    const room = MAX_PERSONA_LENGTH - parts.reduce((sum, part) => sum + part.heading.length, 0) - 2 * (parts.length - 1);
    const kept = shares(parts.map((part) => lengthOf(part.text)), room);
    candidates.push(candidate("candidate-body", "body",
      parts.map((part, n) => `${part.heading}${cutText(part.text, kept[n]!, part.path)}`).join("\n\n"), prefix, []));
  } else if (persona !== undefined) {
    candidates.push(candidate("candidate-body", "body", cutText(persona.text, MAX_PERSONA_LENGTH, persona.path), persona.path, persona.blockedBy));
  }
  if (description !== undefined && !(together && usable(description))) {
    candidates.push(candidate("candidate-identitySummary", "identitySummary", description.text, description.path, description.blockedBy));
  }
  if (personality !== undefined && !(together && usable(personality))) {
    candidates.push(candidate("candidate-personaTraits", "personaTraits", Object.freeze([personality.text]), personality.path, personality.blockedBy));
  }
  // The card's example dialogue (`mes_example`): offered as the persona's 示例对话, cut to what the models are told.
  const example = said("mes_example");
  if (example !== undefined) {
    candidates.push(candidate("candidate-dialogueExamples", "dialogueExamples", cutText(example.text, MAX_EXAMPLE_LENGTH, example.path),
      example.path, example.blockedBy));
  }
  candidates.push(...memoryCandidates, ...worldCandidates);

  return Object.freeze({
    sourceFormat: enveloped ? "CHARACTER_CARD_JSON_V2" : "LEGACY_CHARACTER_JSON",
    draft: Object.freeze({
      candidates: Object.freeze(candidates),
      excludedLegacyMetadataPaths: Object.freeze(
        [...PROMPT_ONLY_FIELDS]
          .filter((field) => field in data)
          .map((field) => `${prefix}.${field}`),
      ),
    }),
    findings: Object.freeze(findings),
  });
}

export const parserMetadata = Object.freeze({
  parserVersion: IMPORT_PARSER_VERSION,
  policyVersion: IMPORT_POLICY_VERSION,
});
