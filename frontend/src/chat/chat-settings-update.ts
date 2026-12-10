import type { ChatSettings, ReplyRule } from "../../../contracts/chat.ts";

export type ChatSettingsPatch = Partial<Omit<ChatSettings, "revision">>;

export function settingsPayload(current: ChatSettings, patch: ChatSettingsPatch): ChatSettings {
  const { groupActivity, companionInteraction, model, revision } = current;
  // PUT requires the three base fields and the latest revision. Missing optional fields are preserved.
  return { groupActivity, companionInteraction, model, revision, ...patch };
}

export function preferredTitle(value: string): string | null {
  return Array.from(value.replace(/[\r\n]+/g, "").trim()).slice(0, 20).join("") || null;
}

function canonicalRules(rules: ReplyRule[] | undefined) {
  return (rules ?? []).map(rule => [rule.pattern, rule.flags ?? "g", rule.replacement ?? "", rule.enabled !== false]);
}

export function settingsPatchConfirmed(patch: ChatSettingsPatch, result: ChatSettings): boolean {
  return (Object.keys(patch) as (keyof ChatSettingsPatch)[]).every(key => {
    if (key === "replyRules") return JSON.stringify(canonicalRules(patch.replyRules)) === JSON.stringify(canonicalRules(result.replyRules));
    return patch[key] === result[key];
  });
}
