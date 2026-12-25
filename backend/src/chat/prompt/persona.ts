/** Who the Companion is and how it talks, as the Owner reads it and as a model is told. */
import { MAX_EXAMPLE_LENGTH, MAX_PERSONA_LENGTH } from "../../companion-import/policy.ts";
import { maskCredentials } from "../../base/private-text.ts";
import type { SkillNote } from "../port.ts";
import { oneLine, block } from "./text.ts";

const PERSONA_FIELDS: readonly [key: string, label: string][] = [
  ["identitySummary", "简介"], ["personaTraits", "性格"], ["speakingStyle", "说话风格"], ["values", "在意的事"],
  ["boundaries", "边界"], ["aspirations", "向往"], ["pronouns", "称呼"], ["togetherSince", "和主人在一起的时间"],
];

export function describe(value: unknown): string {
  if (typeof value === "string") return oneLine(value);
  if (Array.isArray(value)) return value.map(describe).filter(Boolean).join("、");
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, inner]) => `${key}：${describe(inner)}`).filter(text => !text.endsWith("：")).join("；");
  }
  return "";
}

/** How much of a persona field the models are told, in characters. */
export const PERSONA_CHARS = 600;

/** How long the one persona text (body) may be, in characters. */
export const PERSONA_BODY_CHARS = MAX_PERSONA_LENGTH;

/**
 * The persona as the models are told it. A persona saved as one text (body) is told as written; an
 * older one, in separate fields, is told field by field, each cut at 600 characters, so a long
 * imported card cannot crowd out the conversation. One that has both (更新导入资料 put a ticked 简介
 * or 性格 beside the one text, migration 0132) is told the text and then those fields.
 */
export function persona(identity: unknown): string[] {
  const document = identity && typeof identity === "object" ? identity as Record<string, unknown> : {};
  const fields = PERSONA_FIELDS.flatMap(([key, label]) => {
    const text = Array.from(describe(document[key])).slice(0, PERSONA_CHARS).join("");
    return text ? [`- ${label}：${text}`] : [];
  });
  return typeof document.body === "string" ? [block(document.body, PERSONA_BODY_CHARS), ...fields].filter(Boolean) : fields;
}

/**
 * 示例对话 (the persona's dialogueExamples): a few lines that show how the Companion speaks, for the
 * chat reply only. The line breaks stay: they are what makes it a dialogue. Those of a card are made
 * up; those of a Companion that comes from another app are what the two of them said, and its persona
 * says so (companion-import/ai-chat.ts).
 */
export function examples(identity: unknown): string[] {
  const value = identity && typeof identity === "object" ? (identity as Record<string, unknown>).dialogueExamples : undefined;
  const text = block(value, MAX_EXAMPLE_LENGTH);
  return text === "" ? [] : ["", "你说话的例子（学里面的语气和说话方式，不要照搬里面的话；人设里没说是真聊过的，就别把里面的事当成真的发生过）：", text];
}

/** How much of one skill the models are told, in characters, and how many skills. */
export const SKILL_CHARS = 600;

/**
 * 技能: what the Companion knows how to do, as its Owner switched it on, for the chat reply only. A
 * skill says when and how to do one thing; the rules below it still decide.
 */
export function skillLines(skills: readonly SkillNote[]): string[] {
  const lines = skills.flatMap(skill => skillLine(skill.title, skill.body) ?? []);
  return lines.length === 0 ? [] : ["", "你会的事（主人给你开的技能：用得上的时候照着做；和下面的规则冲突时，听规则的）：", ...lines];
}

/**
 * One skill as the model is told it: the title and the text on one line. Null when nothing would
 * be told (a title of nothing but brackets). A skill is checked in this form before it is saved,
 * because this, not the two fields apart, is what the model reads.
 */
export function skillLine(title: string, text: string): string | null {
  const name = oneLine(title).replace(/[【】]/g, "").trim(), body = Array.from(oneLine(maskCredentials(text))).slice(0, SKILL_CHARS).join("");
  return name === "" || body === "" ? null : `- 【${name}】${body}`;
}

/**
 * The persona fields an Owner can rewrite (GET and PUT /v0/companions/{id}/persona): the one text
 * (body), the example dialogue, and the six older fields an app from before body still sends.
 */
export const OLD_PERSONA_KEYS = ["identitySummary", "personaTraits", "speakingStyle", "values", "boundaries", "aspirations"] as const;
export const PERSONA_KEYS = ["body", ...OLD_PERSONA_KEYS, "dialogueExamples"] as const;
export type PersonaKey = typeof PERSONA_KEYS[number];
/** The longest text a field takes, in characters. */
export const personaLimit = (key: PersonaKey): number =>
  key === "body" ? PERSONA_BODY_CHARS : key === "dialogueExamples" ? MAX_EXAMPLE_LENGTH : PERSONA_CHARS;

/** A stored field as the Owner edits it: a text keeps its line breaks, a list is one item per line, anything else reads as in the prompt. */
function fieldText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(fieldText).filter(Boolean).join("\n");
  return describe(value);
}

/** A stored field as the Owner edits it, no longer than what the models are told ("" when there is none). */
const fieldShown = (document: Record<string, unknown>, key: string, max: number): string =>
  Array.from(fieldText(document[key])).slice(0, max).join("").trim();

/**
 * The one text of a persona kept in separate fields, the way an older Companion (or one from an
 * imported card) has it: each field with text as a paragraph of its own under its name (【简介】),
 * in the order the models are told them, each cut at the 600 characters the models are told. It
 * can be longer than PERSONA_BODY_CHARS (6 fields of 600 and their names): it is shown whole and
 * only has to fit when it is saved as body.
 */
export function joinedPersona(identity: unknown): string {
  const document = identity && typeof identity === "object" ? identity as Record<string, unknown> : {};
  return PERSONA_FIELDS.flatMap(([key, label]) => {
    const text = fieldShown(document, key, PERSONA_CHARS);
    return text ? [`【${label}】\n${text}`] : [];
  }).join("\n\n");
}

/**
 * Each rewritable field as one text ("" when the Companion has none). body: the one text as saved,
 * or for a persona still in separate fields, those joined (joinedPersona); for one that has both
 * (see persona()), the text and then the fields joined, so the Owner sees all of it in the one box
 * and the next save makes one text of it. The six older fields: as stored, so an app from before
 * body shows what it always did; "" once body was saved.
 */
export function personaTexts(identity: unknown): Record<PersonaKey, string> {
  const document = identity && typeof identity === "object" ? identity as Record<string, unknown> : {};
  const fields = Object.fromEntries(PERSONA_KEYS.map(key => [key, fieldShown(document, key, personaLimit(key))])) as Record<PersonaKey, string>;
  const joined = joinedPersona(document);
  return { ...fields, body: typeof document.body === "string" ? [fields.body, joined].filter(Boolean).join("\n\n") : joined };
}
