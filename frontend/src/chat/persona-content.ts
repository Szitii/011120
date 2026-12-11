import type { CompanionPersona, PersonaBodyInput } from "../../../contracts/chat.ts";

export type PersonaField = keyof Omit<PersonaBodyInput, "version">;
const legacyFields = [
  ["identitySummary", "简介"], ["personaTraits", "性格"], ["speakingStyle", "说话风格"],
  ["values", "在意的事"], ["boundaries", "边界"], ["aspirations", "向往"],
] as const;

export function readPersonaText(persona: Partial<CompanionPersona>): Record<PersonaField, string> {
  return {
    body: persona.body ?? legacyFields.flatMap(([field, label]) => {
      const text = persona[field]?.trim();
      return text ? [`【${label}】\n${text}`] : [];
    }).join("\n\n"),
    dialogueExamples: persona.dialogueExamples ?? "",
  };
}

export const personaCount = (text: string) => Array.from(text.trim()).length;
export const personaLimit = (field: PersonaField) => field === "body" ? 3000 : 1500;

export function personaPatch(field: PersonaField, draft: string, version: number): PersonaBodyInput | undefined {
  const value = draft.trim();
  if (personaCount(value) <= personaLimit(field)) return { version, [field]: value };
}

export function personaConflict(latest: CompanionPersona, field: PersonaField, draft: string, previousVersion: number) {
  if (readPersonaText(latest)[field] === draft.trim()) return { kind: "saved" } as const;
  if (latest.version !== previousVersion) return { kind: "new-version", version: latest.version } as const;
  return { kind: "rate-limited" } as const;
}
