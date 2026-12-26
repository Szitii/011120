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
  maskCredentials,
  maskLinks,
  maskPrivate,
  MAX_DEPTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_EXAMPLE_LENGTH,
  MAX_FINDINGS,
  MAX_IMPORT_BYTES,
  MAX_KEY_LENGTH,
  MAX_MEMORIES,
  MAX_MEMORY_LENGTH,
  MAX_PERSONA_FIELD_LENGTH,
  MAX_PERSONA_LENGTH,
  MAX_WORLD_BODY_LENGTH,
  MAX_WORLD_ENTRIES,
  MAX_WORLD_KEY_LENGTH,
  MAX_WORLD_KEYS,
  MAX_NODES,
  MAX_STRING_LENGTH,
  MAX_TOTAL_STRING_LENGTH,
  PROMPT_ONLY_FIELDS,
  safePreview,
  TAKEN_OUT,
  withoutOrders,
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
const OFFERED_FIELDS = new Set(["description", "personality", "scenario", "persona", "mes_example", "character_book", "memories"]);
/** What stands where a key or password was. */
const MASKED_KEY = "（密钥）";
/** The beginning of a world book entry that is always on is worth telling from this many characters on. */
const MIN_ALWAYS_LENGTH = 50;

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
 * The name is put in as it is written: a `$` in it means nothing, and it is no longer than a name may be.
 * Once the names alone are twice what is kept of any text, those further on are only counted (`unsaid`: how
 * many characters they would be): nothing behind them is kept, and a short text must not grow without end.
 */
function filledIn(text: string, name: string): { text: string; unsaid: number } {
  const shown = cutTo(name, MAX_DISPLAY_NAME_LENGTH), length = lengthOf(shown);
  let said = 0, unsaid = 0;
  const filled = text.replace(/\r\n?/g, "\n").replace(/^[ \t]*<START>[ \t]*$/gim, "")
    .replace(/\{\{char\}\}|<BOT>|<CHAR>/gi, () => {
      if (said > 2 * MAX_PERSONA_LENGTH) { unsaid += length; return ""; }
      said += length;
      return shown;
    }).replace(/\{\{user\}\}|<USER>/gi, "主人").replace(/\n{3,}/g, "\n\n").trim();
  return { text: filled, unsaid };
}

/**
 * The trigger words of a world book entry as plain words, which is how they are looked for in the talk
 * (worldLines in chat/prompt.ts). A pattern that only lists words (/苏晚|晚晚/i) is those words; `patterns`:
 * how many others there are, which nothing can be made of.
 */
function triggerWords(keys: unknown): { words: string[]; patterns: number } {
  const seen = new Set<string>(), words: string[] = [];
  let patterns = 0;
  for (const key of Array.isArray(keys) ? keys : []) {
    if (typeof key !== "string") continue;
    // One line of plain text, as when the Owner types one: control characters in it are spaces.
    const line = key.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim();
    const pattern = /^\/(.+)\/[a-z]*$/.exec(line)?.[1]?.replaceAll("\\b", "").replace(/^\((?:\?:)?([^()]*)\)$/, "$1");
    if (pattern !== undefined && /[\\^$.*+?()[\]{}]/.test(pattern)) { patterns += 1; continue; }
    for (const word of (pattern?.split("|") ?? [line]).map((part) => part.trim())) {
      if (word !== "" && !seen.has(word.toLowerCase())) { seen.add(word.toLowerCase()); words.push(word); }
    }
  }
  return { words, patterns };
}

/** One text of a card, ready to be offered. `blockedBy`: what is wrong with it, if anything. `unsaid`: how much longer it would be (filledIn). */
interface Offered { readonly path: string; readonly text: string; readonly unsaid: number; readonly blockedBy: readonly string[] }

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

  /** A text cut to `max` characters; a cut is reported, so the app can say how much is left out. */
  const cutText = ({ text, unsaid, path }: Offered, max: number): string => {
    const kept = cutTo(text, max);
    if (kept !== text) {
      addFinding(path, "FIELD_CONSTRAINT", "INFO", "OWNER_REVIEW", text, `Cut to ${max} characters`, { kept: lengthOf(kept), total: lengthOf(text) + unsaid });
    }
    return kept;
  };

  // The name the placeholders in the card's texts stand for: V3's nickname where it has one.
  const spokenName = [data.nickname, data.name].find((value): value is string => typeof value === "string" && value.trim() !== "")?.trim() ?? "";

  /**
   * A text of the card (nothing when it is none): placeholders filled in, keys, links and contact details
   * masked, sentences that read as an instruction or hold web code taken out. It is blocked when nothing
   * else is left of it, or something still reads that way. Looked at as it is kept: filling a name in or
   * taking a <START> line out can make an instruction out of two harmless halves.
   */
  const offered = (value: unknown, path: string): Offered | undefined => {
    if (typeof value !== "string") {
      scanStrings(value, path, "EXCLUDED");
      return undefined;
    }
    const { text: whole, unsaid } = filledIn(value, spokenName);
    if (whole === "") return undefined;
    // Keys first: a number inside one, masked as a phone number, would hide the rest of it.
    const keyless = maskCredentials(whole).replaceAll("[REDACTED_CREDENTIAL]", MASKED_KEY), masked = maskPrivate(keyless);
    const text = withoutOrders(masked).trim(), before = findings.length;
    const usable = (text === masked && keyless === whole)
      || (/[\p{L}\p{N}]/u.test(text.replaceAll(TAKEN_OUT, "").replaceAll(MASKED_KEY, "")) && !hasCredential(text) && !hasPromptInjection(text) && !hasActiveContent(text));
    const [severity, action] = usable ? ["WARNING", "OWNER_REVIEW"] as const : ["BLOCK", "CANDIDATE_BLOCKED"] as const;
    if (keyless !== whole) addFinding(path, "CREDENTIAL", severity, action, value, "[REDACTED]");
    if (hasPromptInjection(masked)) addFinding(path, "POSSIBLE_PROMPT_INJECTION", severity, action, value, value);
    if (hasActiveContent(masked)) addFinding(path, "ACTIVE_CONTENT", severity, action, value, value);
    const blockedBy = usable ? [] : findings.slice(before).map((finding) => finding.id);
    if (hasLink(whole)) addFinding(path, "ACTIVE_CONTENT", "WARNING", "OWNER_REVIEW", value, "Links are masked");
    if (hasPii(maskLinks(keyless))) addFinding(path, "PII", "WARNING", "OWNER_REVIEW", value, "[REDACTED]");
    return { path, text, unsaid, blockedBy };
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

    // The long texts, the memories and the world book, entry by entry, are looked at below (offered).
    if (!OFFERED_FIELDS.has(field)) scanStrings(value, path, field === "name" ? "CANDIDATE_BLOCKED" : "EXCLUDED");
    if (field === "name" && typeof value === "string" && value.trim().length > MAX_DISPLAY_NAME_LENGTH) {
      addFinding(path, "FIELD_CONSTRAINT", "BLOCK", "CANDIDATE_BLOCKED", value, "Display name exceeds 200 characters");
    }
  }

  // The card's world book (`character_book`): each usable entry is offered on its own, like a memory.
  // An entry needs a text and trigger words, and must not be switched off in the card. One that is always
  // on and has no trigger words we can use goes to the persona text (below). Everything else in the book
  // (its name, comments, positions, extensions) is not used.
  const worldCandidates: IdentityCandidate[] = [];
  const always: Offered[] = [];
  const book = data.character_book;
  if (book !== undefined) {
    const bookPath = `${prefix}.character_book`;
    const fields = book !== null && typeof book === "object" && !Array.isArray(book) ? book as Record<string, unknown> : undefined;
    if (fields === undefined || !Array.isArray(fields.entries)) {
      scanStrings(book, bookPath, "EXCLUDED");
      addFinding(bookPath, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", book, "character_book needs a list of entries");
    } else {
      for (const [key, nested] of Object.entries(fields)) if (key !== "entries") scanStrings(nested, `${bookPath}.${key}`, "EXCLUDED");
      const unused: unknown[] = [], over: unknown[] = [];
      fields.entries.forEach((entry, index) => {
        const path = `${bookPath}.entries[${index}]`;
        const item = entry !== null && typeof entry === "object" && !Array.isArray(entry) ? entry as Record<string, unknown> : {};
        for (const [key, nested] of Object.entries(item)) if (key !== "keys" && key !== "content") scanStrings(nested, `${path}.${key}`, "EXCLUDED");
        const { words: keys, patterns } = triggerWords(item.keys);
        const worded = keys.length > 0 || (patterns > 0 && item.constant !== true);
        const empty = typeof item.content !== "string" || filledIn(item.content, spokenName).text === "";
        if (item.enabled === false || empty || !(worded || item.constant === true)) {
          scanStrings([item.keys, item.content], path, "EXCLUDED");
          unused.push(entry);
          return;
        }
        if (!worded) {
          always.push(offered(item.content, `${path}.content`)!);
          return;
        }
        if (worldCandidates.length >= MAX_WORLD_ENTRIES) {
          scanStrings([item.keys, item.content], path, "EXCLUDED");
          over.push(entry);
          return;
        }
        const before = findings.length;
        scanStrings(item.keys, `${path}.keys`);
        const blockedBy = findings.slice(before).map((finding) => finding.id);
        const content = offered(item.content, `${path}.content`)!;
        blockedBy.push(...content.blockedBy);
        if (patterns > 0) {
          const id = addFinding(`${path}.keys`, "FIELD_CONSTRAINT", keys.length === 0 ? "BLOCK" : "INFO", keys.length === 0 ? "CANDIDATE_BLOCKED" : "OWNER_REVIEW", item.keys,
            "A trigger word written as a pattern cannot be used");
          if (keys.length === 0) blockedBy.push(id);
        }
        if (keys.some((key) => Array.from(key).length > MAX_WORLD_KEY_LENGTH)) {
          blockedBy.push(addFinding(`${path}.keys`, "FIELD_CONSTRAINT", "BLOCK", "CANDIDATE_BLOCKED", item.keys, `A trigger word exceeds ${MAX_WORLD_KEY_LENGTH} characters`));
        }
        if (keys.length > MAX_WORLD_KEYS) {
          addFinding(`${path}.keys`, "FIELD_CONSTRAINT", "INFO", "OWNER_REVIEW", item.keys, `Only the first ${MAX_WORLD_KEYS} trigger words are kept`);
        }
        worldCandidates.push(candidate(`candidate-world-${index + 1}`, "worldEntry",
          Object.freeze({ keys: Object.freeze(keys.slice(0, MAX_WORLD_KEYS)), body: cutText(content, MAX_WORLD_BODY_LENGTH) }), path, blockedBy));
      });
      // One remark for all of them, which says how many: the app tells the Owner (cutNotes).
      if (unused.length > 0) {
        addFinding(bookPath, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", unused, `World book: ${unused.length} entries not used (switched off, or without keys or content)`);
      }
      if (over.length > 0) {
        addFinding(bookPath, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", over, `World book: ${worldCandidates.length} of ${worldCandidates.length + over.length} entries`);
      }
    }
  }

  const blockingIds = new Set(findings.filter((finding) => finding.action === "CANDIDATE_BLOCKED").map((finding) => finding.id));
  const candidates: IdentityCandidate[] = [];
  // Our own `memories` field: a list of short texts. Each one is offered on its own, so the Owner
  // approves memory by memory; a blocked one (nothing but an instruction, say) cannot be approved.
  const memories = data.memories;
  if (memories !== undefined && !Array.isArray(memories)) {
    scanStrings(memories, `${prefix}.memories`, "EXCLUDED");
    addFinding(`${prefix}.memories`, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", memories, "memories must be a list of texts");
  }
  const memoryCandidates: IdentityCandidate[] = [];
  if (Array.isArray(memories)) {
    const over: unknown[] = [];
    memories.forEach((value, index) => {
      const path = `${prefix}.memories[${index}]`;
      if (memoryCandidates.length >= MAX_MEMORIES && typeof value === "string" && value.trim() !== "") {
        scanStrings(value, path, "EXCLUDED");
        over.push(value);
        return;
      }
      const memory = offered(value, path);
      if (memory === undefined) {
        addFinding(path, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", value, "Not a memory text");
        return;
      }
      const blockedBy = [...memory.blockedBy];
      if (lengthOf(memory.text) > MAX_MEMORY_LENGTH) {
        blockedBy.push(addFinding(path, "FIELD_CONSTRAINT", "BLOCK", "CANDIDATE_BLOCKED", value, `A memory exceeds ${MAX_MEMORY_LENGTH} characters`));
      }
      memoryCandidates.push(candidate(`candidate-memory-${index + 1}`, "memory", memory.text, path, blockedBy));
    });
    if (over.length > 0) {
      addFinding(`${prefix}.memories`, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", over, `Memories: ${memoryCandidates.length} of ${memoryCandidates.length + over.length}`);
    }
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
  const lasting = always.filter(usable);
  const together = usable(scenario) || long(description) || long(personality) || lasting.length > 0;
  let told = 0;
  if (together) {
    const parts = ([[persona, ""], [description, "【简介】\n"], [personality, "【性格】\n"], [scenario, "【场景】\n"]] as const)
      .flatMap(([part, heading]) => (usable(part) ? [{ ...part, heading }] : []));
    const room = MAX_PERSONA_LENGTH - parts.reduce((sum, part) => sum + part.heading.length, 0) - 2 * (parts.length - 1);
    const kept = shares(parts.map((part) => lengthOf(part.text)), room);
    let body = parts.map((part, n) => `${part.heading}${cutText(part, kept[n]!)}`).join("\n\n");
    // The world book's entries that are always on get the room these leave, in their order. (Behind a dash each: two harmless ones must not read as one instruction.)
    for (const entry of lasting) {
      const lead = `${told > 0 ? "\n" : `${body === "" ? "" : "\n\n"}【常驻设定】\n`}- `;
      const left = MAX_PERSONA_LENGTH - lengthOf(body) - lengthOf(lead);
      if (left < Math.min(MIN_ALWAYS_LENGTH, lengthOf(entry.text))) continue;
      body += `${lead}${cutText(entry, left)}`;
      told += 1;
    }
    candidates.push(candidate("candidate-body", "body", body, prefix, []));
  } else if (persona !== undefined) {
    candidates.push(candidate("candidate-body", "body", cutText(persona, MAX_PERSONA_LENGTH), persona.path, persona.blockedBy));
  }
  if (told < always.length) {
    addFinding(`${prefix}.character_book`, "FIELD_CONSTRAINT", "WARNING", "EXCLUDED", always.map((entry) => entry.text), `World book: ${told} of ${always.length} always-on entries`);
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
    candidates.push(candidate("candidate-dialogueExamples", "dialogueExamples", cutText(example, MAX_EXAMPLE_LENGTH),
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
