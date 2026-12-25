type Card = Record<string, unknown>;

function record(value: unknown): Card | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Card : undefined;
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** What the server takes. A card file can be larger: a picture around it, and settings the server leaves out. */
export const CARD_SIZE_LIMIT = 256 * 1024;

export function oversizedCard(text: string) {
  if (text.length > CARD_SIZE_LIMIT) return true;
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes > CARD_SIZE_LIMIT) return true;
  }
  return false;
}

function without(card: Card, unwanted: RegExp): Card {
  function clean(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(clean);
    const child = record(value);
    return child ? without(child, unwanted) : value;
  }
  return Object.fromEntries(Object.entries(card)
    .filter(([key]) => !unwanted.test(key))
    .map(([key, value]) => [key, clean(value)]));
}

// V2 extensions and world-book entries may contain nested vaults. Preserve
// other fields for server review without modifying the original JSON.
const withoutVault = (card: Card) => without(card, /^private[ _-]*memory[ _-]*vault/i);

function only(card: Card, keys: readonly string[]): Card {
  return Object.fromEntries(keys.flatMap(key => card[key] === undefined ? [] : [[key, card[key]]]));
}

const entriesOf = (card: Card): unknown[] | undefined => {
  const entries = record(card.character_book)?.entries;
  return Array.isArray(entries) ? entries : undefined;
};

/** What the server reads of a card. The rest it would count against its limits and then leave out: one long script and the whole card is refused. */
function readable(card: Card): Card {
  const entries = entriesOf(card);
  return { ...only(card, ["name", "nickname", "persona", "description", "personality", "scenario", "mes_example", "memories"]),
    ...(entries && { character_book: { entries: entries.map(value => {
      const entry = record(value);
      return entry ? only(entry, ["keys", "content", "enabled", "constant"]) : value;
    }) } }) };
}

/** The limits of backend/src/companion-import/policy.ts, as those below. */
function fits(card: Card): boolean {
  let nodes = 0, characters = 0;
  const within = (value: unknown): boolean => {
    nodes++;
    if (typeof value === "string") {
      characters += value.length;
      return value.length <= 32_000;
    }
    return value === null || typeof value !== "object" || Object.values(value).every(within);
  };
  return within(card) && nodes <= 10_000 && characters <= 128_000 && !oversizedCard(JSON.stringify(card));
}

const lengthOf = (text: string) => Array.from(text).length;
/** Never inside a character: a character is at most two units, so only that much is looked at. */
const cutTo = (text: string, max: number) => Array.from(text.slice(0, 2 * max)).slice(0, max).join("");

// A little more than the server keeps of each, so that it is the one who cuts them to fit.
const LONG_TEXT = 4000;
const MEMORIES = 50;
const WORLD_ENTRIES = 100;
/** What a server before 0.11.0 took. */
const FEWER_WORLD_ENTRIES = 50;
const WORLD_BODY = 1000;
/** Entries that are always on and have no trigger words share what is left of the persona. */
const ALWAYS_ROOM = 3000;

const hasKeys = (entry: Card) => Array.isArray(entry.keys) && entry.keys.some(key => typeof key === "string" && key.trim());

export interface SendableCard {
  card: Card;
  /** What was left out here, before the server saw it. */
  notes: string[];
  /** How long the texts really are that were cut here: the server only sees what came. */
  lengths: Readonly<Record<string, number>>;
  /** Made of a world book alone: its entries are what the user came for. */
  book?: true;
}

/**
 * The card as it can be sent. One that is too much for the server goes with what it would have kept of it. Undefined:
 * too large even so. `recent`: the server is 0.11.0 or later.
 */
export function sendableCard(card: Card, recent = true): SendableCard | undefined {
  const data = record(card.data), kept = readable(data ?? card);
  const whole = (): Card => data ? { ...only(card, ["spec", "spec_version"]), data: kept } : kept;
  const notes: string[] = [], lengths: Record<string, number> = {};
  if (fits(whole())) return { card: whole(), notes, lengths };

  for (const key of ["persona", "description", "personality", "scenario", "mes_example"]) {
    const text = kept[key];
    if (typeof text !== "string" || lengthOf(text) <= LONG_TEXT) continue;
    lengths[key] = lengthOf(text);
    kept[key] = cutTo(text, LONG_TEXT);
  }
  if (Array.isArray(kept.memories) && kept.memories.length > MEMORIES) {
    notes.push(`记忆共 ${kept.memories.length} 条，带入前 ${MEMORIES} 条。`);
    kept.memories = kept.memories.slice(0, MEMORIES);
  }
  const usable = (entriesOf(kept) ?? []).flatMap(value => {
    const entry = record(value);
    return entry && entry.enabled !== false && typeof entry.content === "string" && entry.content.trim()
      && (hasKeys(entry) || entry.constant === true) ? [{ ...entry, content: entry.content }] : [];
  });
  let keyed = 0, always = 0;
  const chosen = usable.filter(entry => {
    if (hasKeys(entry)) return ++keyed <= (recent ? WORLD_ENTRIES : FEWER_WORLD_ENTRIES);
    const fitting = always < ALWAYS_ROOM;
    always += entry.content.length;
    return fitting;
  });
  const entries = chosen.map(entry => ({ ...entry, content: cutTo(entry.content, WORLD_BODY) }));
  if (kept.character_book) kept.character_book = { entries };
  while (!fits(whole())) if (!entries.pop()) return;
  if (entries.length < usable.length) notes.push(`世界书里能用的共 ${usable.length} 条，带入前 ${entries.length} 条。`);
  const cut = chosen.slice(0, entries.length).filter(entry => lengthOf(entry.content) > WORLD_BODY).length;
  if (cut) notes.push(`${cut} 条世界书内容较长，只带入每条的开头。`);
  return { card: whole(), notes, lengths };
}

/**
 * The entries of a world book kept in a file of its own: SillyTavern's (`entries` by number, `key`, `disable`), a
 * V3 lorebook, or the book out of a card. Undefined: not one.
 */
export function worldBookEntries(value: unknown): Card[] | undefined {
  const root = record(value);
  const book = root?.spec === "lorebook_v3" ? record(root.data) : root;
  const list = Array.isArray(book?.entries) ? book.entries : record(book?.entries);
  if (!book || !list || ["data", "identity", "character", "personality", "persona", "raw_persona_text", "scenario", "first_mes", "mes_example"]
    .some(key => book[key] !== undefined)) return;
  return Object.values(list).flatMap(item => {
    const entry = record(item), keys = entry?.keys ?? entry?.key;
    return entry ? [{ keys: Array.isArray(keys) ? keys : [], content: entry.content, enabled: entry.enabled !== false && entry.disable !== true }] : [];
  });
}

/** Such a book for a Companion that is here already. What has no trigger words would have to replace its persona, so it stays out. */
export function worldBookCard(entries: readonly Card[], name: string, recent = true): SendableCard | undefined {
  const keyed = entries.filter(hasKeys);
  const ready = sendableCard({ spec: "chara_card_v2", spec_version: "2.0", data: { name, character_book: { entries: keyed } } }, recent);
  const left = entries.length - keyed.length;
  return ready && { ...ready, book: true, notes: left ? [...ready.notes, `有 ${left} 条没有触发词，没有带入。`] : ready.notes };
}

export function prepareImportCard(value: unknown, suppliedName = ""): { card: Card; partial?: string } | undefined {
  const root = record(value);
  if (!root) return;
  const data = record(root.data);
  const identity = record(root.identity);
  const character = record(root.character);
  // What the user typed is there because the file has no name or a wrong one.
  const typed = suppliedName.trim();
  const name = firstText(typed, data?.name, root.name, identity?.display_name, root.displayName, character?.name);
  const rawPersona = firstText(root.raw_persona_text);
  const explicitDescription = firstText(data?.description, root.description);
  const personality = firstText(data?.personality, root.personality, explicitDescription ? rawPersona : "");
  const interestInput = identity?.public_interests;
  const interests = (Array.isArray(interestInput) ? interestInput : [interestInput])
    .flatMap(value => typeof value === "string" && value.trim() ? [value.trim()] : []);
  const description = [explicitDescription || rawPersona, interests.length ? `公开兴趣：${interests.join("、")}` : ""]
    .filter(Boolean).join("\n");

  const selected = { name, description, personality };
  // Standard cards keep their metadata for the firewall. Structured exports use an allowlist.
  const standard = (root.spec === "chara_card_v2" || root.spec === "chara_card_v3") && data;
  const legacy = !data && !identity && !character && !Object.hasOwn(root, "raw_persona_text");
  if (!standard && !legacy) {
    const memories = Array.isArray(data?.memories) ? data.memories : root.memories;
    const texts = Array.isArray(memories) ? memories.filter(item => typeof item === "string" && item.trim()) : [];
    const fields = ["名字", (explicitDescription || rawPersona) && "描述", interests.length && "公开兴趣", personality && "性格",
      texts.length && `${texts.length} 条文字记忆`].filter(Boolean).join("、");
    return {
      card: Array.isArray(memories) ? { ...selected, memories: texts } : selected,
      partial: `将提交审核的内容包括${fields}。世界书、示例对话、私密记忆库和其他扩展字段不会带入。原文件会保留。`,
    };
  }
  // V3 keeps the V2 fields in the same place and adds some; servers before 0.10.0 know only the V2 name.
  // Its nickname is what the placeholders in the texts are filled with, before the name.
  const nickname = typed && (standard ? data : root).nickname !== undefined && { nickname: typed };
  return { card: withoutVault(standard
    ? { ...root, spec: "chara_card_v2", spec_version: "2.0", data: { ...data, ...selected, ...nickname } }
    : { ...root, ...selected, ...nickname }) };
}

export function importCardName(card: Card): string {
  return firstText(record(card.data)?.name, card.name);
}

const cutLabels: Record<string, string> = { description: "描述", personality: "性格", scenario: "场景", persona: "人设", mes_example: "示例对话" };

interface Finding { id?: string; type?: string; sourcePath: string; keptCharacters?: number; totalCharacters?: number; safePreview?: string }

/** How much of a text the server kept; NaN for any other finding. Servers before 0.10.0 say it only in the preview. */
export function keptOf({ keptCharacters, safePreview }: Finding): number {
  return keptCharacters ?? Number(/^Cut to (\d+) characters$/.exec(safePreview ?? "")?.[1]);
}

/** How many entries of a list came along (servers from 0.11.0). */
function listNote({ safePreview = "" }: Finding): string | undefined {
  const unused = /^World book: (\d+) entries not used/.exec(safePreview)?.[1];
  if (unused) return `世界书有 ${unused} 条没有带入：在卡里关着，或者没有触发词、没有内容。`;
  const [, list, kept, total, always] = /^(World book|Memories): (\d+) of (\d+)( always-on)?/.exec(safePreview) ?? [];
  if (!list) return;
  return always ? `常驻设定共 ${total} 条，放得下 ${kept} 条。` : `${list === "Memories" ? "记忆" : "世界书"}共 ${total} 条，带入前 ${kept} 条。`;
}

/** Whether cutNotes says it; what is left was taken out for another reason. */
export const isCutNote = (finding: Finding) => !Number.isNaN(keptOf(finding)) || listNote(finding) !== undefined;

/** What the server shortened, in the reader's words: "描述共 4200 字，带入前 1400 字。" `lengths`: see SendableCard. */
export function cutNotes(findings: readonly Finding[], lengths: SendableCard["lengths"] = {}): string[] {
  let entries = 0;
  const notes = findings.flatMap(finding => {
    const { sourcePath } = finding;
    const list = listNote(finding);
    if (list) return [list];
    const kept = keptOf(finding);
    if (Number.isNaN(kept)) return [];
    if (sourcePath.includes(".character_book.")) { entries++; return []; }
    const field = sourcePath.split(".").at(-1)!, label = cutLabels[field] ?? "这份资料";
    const total = lengths[field] ?? finding.totalCharacters;
    return [total ? `${label}共 ${total} 字，带入前 ${kept} 字。` : `${label}较长，只带入前 ${kept} 字。`];
  });
  return entries ? [...notes, `${entries} 条世界书内容较长，只带入每条的开头。`] : notes;
}

const blockedWords: Record<string, string> = {
  POSSIBLE_PROMPT_INJECTION: "有像系统指令的句子", CREDENTIAL: "像是有密码或密钥", ACTIVE_CONTENT: "有链接或网页代码", PII: "有邮箱、电话这类联系方式",
};
const tooLong: readonly (readonly [RegExp, string])[] = [
  [/^Display name exceeds (\d+)/, "名字超过 $1 个字"], [/^A memory exceeds (\d+)/, "一条记忆最多 $1 字"],
  [/^A trigger word exceeds (\d+)/, "有触发词超过 $1 个字"], [/^A trigger word written as a pattern/, "触发词是一段匹配规则，这里用不了"],
];

/** Why a part of the card cannot be ticked. */
export function blockedReason({ blockedByFindingIds }: { blockedByFindingIds?: readonly string[] }, findings: readonly Finding[]): string {
  const reasons = findings.flatMap(({ id, type = "", safePreview = "" }) => {
    if (!id || !blockedByFindingIds?.includes(id)) return [];
    if (blockedWords[type]) return [blockedWords[type]];
    return tooLong.flatMap(([pattern, words]) => {
      const found = pattern.exec(safePreview);
      return found ? [words.replace("$1", found[1] ?? "")] : [];
    });
  });
  return reasons.length ? `这项带不进来：${[...new Set(reasons)].join("，")}。` : "该项未通过检查，无法带入。";
}

/**
 * What TA reads calls the user 主人, and these pages show it word for word: put any other way, the list
 * would not be what is kept. Where the word is on the page, this says who it is. A 主人公 or the 女主人 of
 * an inn is somebody in the card's own story.
 */
export function ownerWordNote(texts: readonly string[]): string | undefined {
  return texts.some(text => /(?:^|[^男女])主人(?!公)/.test(text)) ? "这里的「主人」指的是你，这是写给 TA 看的说法。" : undefined;
}

export function formatCandidatePreview(field: string, value: unknown): string {
  if (field === "worldEntry") {
    const entry = record(value);
    if (typeof entry?.body === "string") {
      const keys = Array.isArray(entry.keys) ? entry.keys.filter((key): key is string => typeof key === "string") : [];
      return keys.length ? `触发词：${keys.join("、")}
${entry.body}` : entry.body;
    }
  }
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string").join("、");
  return "这项资料暂时无法预览。";
}
