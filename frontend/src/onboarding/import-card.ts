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

// V2 extensions and world-book entries may contain nested vaults. Preserve
// other fields for server review without modifying the original JSON.
function withoutVault(card: Card): Card {
  function clean(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(clean);
    const child = record(value);
    return child ? withoutVault(child) : value;
  }
  return Object.fromEntries(Object.entries(card)
    .filter(([key]) => !/^private[ _-]*memory[ _-]*vault/i.test(key))
    .map(([key, value]) => [key, clean(value)]));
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
  const standard = root.spec === "chara_card_v2" && data;
  const legacy = root.spec !== "chara_card_v3" && !data && !identity && !character && !Object.hasOwn(root, "raw_persona_text");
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
  return { card: withoutVault(standard
    ? { ...root, data: { ...data, ...selected } }
    : { ...root, ...selected }) };
}

export function normalizeImportCard(value: unknown, suppliedName = "") {
  return prepareImportCard(value, suppliedName)?.card;
}

export function importCardName(card: Card): string {
  return firstText(record(card.data)?.name, card.name);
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
