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
