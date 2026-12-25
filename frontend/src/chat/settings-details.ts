import type { CompanionPersona, CompanionSkills, VoiceInfo, WorldEntryInput } from "../../../contracts/chat.ts";
import { readPersonaText } from "./persona-content.ts";

export const FREQUENCY_OPTIONS = [
  { key: "OFF", label: "关" },
  { key: "SOMETIMES", label: "偶尔" },
  { key: "OFTEN", label: "经常" },
] as const;
export type SettingsFrequency = typeof FREQUENCY_OPTIONS[number]["key"];

export function frequencyLabel(value: SettingsFrequency): string {
  return FREQUENCY_OPTIONS.find(item => item.key === value)?.label ?? "关";
}

export function countSummary(count?: number, empty = "0 条"): string | undefined {
  return count === undefined ? undefined : count === 0 ? empty : `${count} 条`;
}

export function memorySummary(frequency: SettingsFrequency, count?: number): string {
  return [frequencyLabel(frequency), countSummary(count)].filter(Boolean).join(" · ");
}

export function personaSummary(persona?: Partial<CompanionPersona>): string | undefined {
  if (persona) return `已填 ${Object.values(readPersonaText(persona)).filter(text => text.trim()).length} 项`;
}

export function skillSummary(skills?: CompanionSkills) {
  if (!skills) return undefined;
  const enabled = [...skills.official, ...skills.own].filter(skill => skill.enabled).length + (skills.shared?.length ?? 0);
  return { enabled, max: skills.maxEnabled };
}

export const OWN_SKILL_LIMIT = 10;

/** Why the server did not take a skill (409 INVALID_STATE): one more switched on, or one more of the user's own. `adding`: a new one of their own. */
export function skillLimitMessage(skills: CompanionSkills | undefined, adding = false): string {
  if (adding && skills && skills.own.length >= OWN_SKILL_LIMIT) return `自己写的技能最多 ${OWN_SKILL_LIMIT} 个，先删掉一个。`;
  const max = skills?.maxEnabled;
  return `${max ? `最多同时打开 ${max} 个技能` : "同时打开的技能已达上限"}，先关掉一个${adding ? "，或者先不启用，存好再说" : ""}。`;
}

export function groupVoices(voices: readonly VoiceInfo[]) {
  return [
    { label: "女声", voices: voices.filter(voice => voice.gender === "FEMALE") },
    { label: "男声", voices: voices.filter(voice => voice.gender === "MALE") },
  ].filter(group => group.voices.length > 0);
}

export const MEMORY_LIMIT = 200;
export const MEMORY_TEXT_LIMIT = 500;
export const WORLD_LIMIT = 100;
export const WORLD_TEXT_LIMIT = 1000;
const unicodeLength = (text: string) => Array.from(text).length;

/** `was`: the words of the one that is changed; a new one needs a free place among the `count` there are. */
export function memoryInput(text: string, count: number, was?: string): string | undefined {
  const body = text.trim();
  if ((was === undefined ? count < MEMORY_LIMIT : body !== was) && body && unicodeLength(body) <= MEMORY_TEXT_LIMIT) return body;
}

/** One word a line, or several with a comma between them. A line that is one of the entry's words already (`kept`) stays whole: an imported word may hold a comma. */
export function worldTriggers(triggerText: string, kept: readonly string[] = []) {
  const keys = [...new Set(triggerText.split(/[\r\n]/).flatMap(line => kept.includes(line.trim()) ? line : line.split(/[,，、;；]/))
    .map(key => key.trim()).filter(Boolean))];
  if (keys.length >= 1 && keys.length <= 8 && keys.every(key => unicodeLength(key) <= 40
    && !/[\p{Cc}\u2028\u2029]/u.test(key))) return keys;
}

export function worldEntryInput(triggerText: string, text: string, enabled: boolean, kept?: readonly string[]): WorldEntryInput | undefined {
  const keys = worldTriggers(triggerText, kept);
  const body = text.trim();
  if (keys && body && unicodeLength(body) <= WORLD_TEXT_LIMIT) return { keys, body, enabled };
}

export function knowledgeCapacity(kind: "memory" | "world", count: number) {
  const max = kind === "memory" ? MEMORY_LIMIT : WORLD_LIMIT;
  const label = kind === "memory" ? "长期记忆" : "世界书";
  return count >= max ? `${label}已满（${max} 条），删除一条后可继续添加。` : `${label} · ${count}/${max} 条`;
}

export function phraseIssue(phrase: string, meaning: string) {
  if (unicodeLength(phrase.trim()) > 40) return "暗号最多 40 字。";
  if (unicodeLength(meaning.trim()) > 200) return "含义最多 200 字。";
  if (!phrase.trim() && meaning.trim()) return "请先填写暗号。";
  return "";
}
