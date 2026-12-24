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

// The server never uses these, but it counts them: one long script or opening scene and it refuses the whole card.
const UNUSED = /^(?:extensions|assets|first_mes|(?:alternate|group_only)_greetings|creator_notes(?:_multilingual)?|system_prompt|post_history_instructions)$/;

/** The card as it can be sent, without what comes along nowhere anyway. Undefined: too large. */
export function sendableCard(card: Card): Card | undefined {
  const lighter = without(card, UNUSED);
  return oversizedCard(JSON.stringify(lighter)) ? undefined : lighter;
}

export function prepareImportCard(value: unknown, suppliedName = ""): { card: Card; partial?: string } | undefined {
  const root = record(value);
  if (!root) return;
  const data = record(root.data);
  const identity = record(root.identity);
  const character = record(root.character);
  const name = firstText(data?.name, root.name, identity?.display_name, root.displayName, character?.name, suppliedName);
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
  return { card: withoutVault(standard
    ? { ...root, spec: "chara_card_v2", spec_version: "2.0", data: { ...data, ...selected } }
    : { ...root, ...selected }) };
}

export function normalizeImportCard(value: unknown, suppliedName = "") {
  return prepareImportCard(value, suppliedName)?.card;
}

export function importCardName(card: Card): string {
  return firstText(record(card.data)?.name, card.name);
}

const cutLabels: Record<string, string> = { description: "描述", personality: "性格", scenario: "场景", persona: "人设", mes_example: "示例对话" };

interface Finding { sourcePath: string; keptCharacters?: number; totalCharacters?: number; safePreview?: string }

/** How much of a text the server kept; NaN for any other finding. Servers before 0.10.0 say it only in the preview. */
export function keptOf({ keptCharacters, safePreview }: Finding): number {
  return keptCharacters ?? Number(/^Cut to (\d+) characters$/.exec(safePreview ?? "")?.[1]);
}

/** What the server shortened, in the reader's words: "描述共 4200 字，带入前 1400 字。" */
export function cutNotes(findings: readonly Finding[]): string[] {
  let entries = 0;
  const notes = findings.flatMap(finding => {
    const { sourcePath, totalCharacters } = finding;
    const kept = keptOf(finding);
    if (Number.isNaN(kept)) return [];
    if (sourcePath.includes(".character_book.")) { entries++; return []; }
    const label = cutLabels[sourcePath.split(".").at(-1)!] ?? "这份资料";
    return [totalCharacters ? `${label}共 ${totalCharacters} 字，带入前 ${kept} 字。` : `${label}较长，只带入前 ${kept} 字。`];
  });
  return entries ? [...notes, `${entries} 条世界书内容较长，只带入每条的开头。`] : notes;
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
