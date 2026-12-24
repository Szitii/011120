import type { CompanionConnection } from "../../../contracts/chat.ts";
import type { OwnerCompanionSummary } from "../contracts.ts";
import type { AgentKey, AgentScope } from "../chat/client.ts";
import { getLocalAgentStatus, keyDaysLabel, keyDaysLeft } from "../chat/local-agent.ts";

export type CompanionMode = {
  base?: CompanionConnection["kind"];
  localUnknown?: true;
  local?: Exclude<ReturnType<typeof getLocalAgentStatus>, "unbound">;
  /** Days left on the key that ends first, in its last week. */
  keyDays?: number;
};
export type CompanionModes = Readonly<Record<string, CompanionMode>>;
export type AgentPermissionDraft = { bindingId?: string; original: AgentScope[]; scopes: AgentScope[] };

export function localBinding(keys: readonly AgentKey[], companionId: string) {
  return keys.find(key => key.companionId === companionId && !key.revoked && key.scopes.includes("LOCAL_BINDING"));
}

export function resolveCompanionMode(companionId: string, base: CompanionMode["base"], keys: readonly AgentKey[] | undefined, now: number): CompanionMode {
  if (!keys) return { base, localUnknown: true };
  const local = getLocalAgentStatus(localBinding(keys, companionId), now);
  const ending = keys.filter(key => key.companionId === companionId).flatMap(key => keyDaysLeft(key, now) ?? []);
  return { base, local: local === "unbound" ? undefined : local, ...(ending.length ? { keyDays: Math.min(...ending) } : {}) };
}

const baseLabels = { PLATFORM: "平台托管", BYOK: "自带 API", EXTERNAL: "外部 HTTPS" } as const;
const localLabels = {
  online: "本地 Agent · 在线",
  offline: "本地 Agent · 离线",
  waiting: "本地 Agent · 待连接",
  "missing-permissions": "本地 Agent · 未接管",
  expired: "本地 Agent · 密钥到期",
} as const;

export function companionModeLabel(mode?: CompanionMode) {
  const label = mode?.local ? localLabels[mode.local]
    : !mode?.base ? "连接方式待确认"
    : mode.localUnknown ? `${baseLabels[mode.base]} · 本地状态待确认` : baseLabels[mode.base];
  return mode?.keyDays === undefined ? label : `${label} · ${keyDaysLabel(mode.keyDays)}`;
}

export function resolveOwnedCompanion<T extends { companionId: string }>(companions: readonly T[], id?: string): T | undefined {
  return id ? companions.find(item => item.companionId === id) : undefined;
}

export function setupExit(busy: boolean, dirty: boolean) {
  if (busy) return "stay";
  return dirty ? "confirm" : "leave";
}

export function hasSetupChanges(...values: readonly (string | boolean | undefined)[]) {
  return values.some(value => typeof value === "string" ? value.trim().length > 0 : value === true);
}

export function agentScopesChanged(draft: readonly AgentScope[] | undefined, saved: readonly AgentScope[]) {
  if (!draft) return false;
  const options = (scopes: readonly AgentScope[]) => new Set(scopes.filter(scope => scope !== "LOCAL_BINDING"));
  const next = options(draft), previous = options(saved);
  return next.size !== previous.size || [...next].some(scope => !previous.has(scope));
}

export function isCurrentAgentDraft(draft: AgentPermissionDraft, binding?: AgentKey) {
  return draft.bindingId === binding?.id && !agentScopesChanged(draft.original, binding?.scopes ?? []);
}

export function updateSavedCompanion(items: readonly OwnerCompanionSummary[], saved: OwnerCompanionSummary) {
  if (!resolveOwnedCompanion(items, saved.companionId)) return [...items, saved];
  return items.map(item => item.companionId === saved.companionId ? { ...item, ...saved, socialReady: item.socialReady } : item);
}
