import type { CompanionPersona, CompanionSkills, VoiceInfo, WorldEntryInput } from "../../../contracts/chat.ts";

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

const personaFields = ["identitySummary", "personaTraits", "speakingStyle", "values", "boundaries", "aspirations", "dialogueExamples"] as const;
export function personaSummary(persona?: Pick<CompanionPersona, typeof personaFields[number]>): string | undefined {
  if (persona) return `已填 ${personaFields.filter(field => persona[field]?.trim()).length} 项`;
}

export function skillSummary(skills?: CompanionSkills) {
  if (!skills) return undefined;
  const shared = skills.shared?.length ?? 0;
  const enabled = [...skills.official, ...skills.own].filter(skill => skill.enabled).length + shared;
  return { enabled, total: skills.official.length + skills.own.length + shared };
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

export function memoryInput(text: string, count: number): string | undefined {
  const body = text.trim();
  if (count < MEMORY_LIMIT && body && unicodeLength(body) <= MEMORY_TEXT_LIMIT) return body;
}

export function worldEntryInput(triggerText: string, text: string, enabled: boolean): WorldEntryInput | undefined {
  const keys = [...new Set(triggerText.split(/\r\n?|\n/).map(key => key.trim()).filter(Boolean))];
  const body = text.trim();
  if (keys.length >= 1 && keys.length <= 8 && keys.every(key => unicodeLength(key) <= 40 && !/[\p{Cc}\u2028\u2029]/u.test(key))
    && body && unicodeLength(body) <= WORLD_TEXT_LIMIT) return { keys, body, enabled };
}
