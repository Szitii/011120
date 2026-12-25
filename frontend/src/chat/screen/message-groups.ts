import type { ChatMessage } from "../../../../contracts/chat";

const BRACKETED_OWNER_ACTIONS: Record<string, { action: string; label: string }> = {
  "向主人挥了挥手": { action: "WAVE", label: "TA 向你挥了挥手" },
  "摸了摸主人的头": { action: "PAT_HEAD", label: "TA 摸了摸你的头" },
  "抱了抱主人": { action: "HUG", label: "TA 抱了抱你" },
  "和主人抱了抱": { action: "HUG", label: "TA 抱了抱你" },
  "和主人贴了贴": { action: "CUDDLE", label: "TA 和你贴了贴" },
  "贴了贴主人": { action: "CUDDLE", label: "TA 和你贴了贴" },
};

const BRACKETED_ACTION_RE = /^[（(]\s*(向主人挥了挥手|摸了摸主人的头|抱了抱主人|和主人抱了抱|和主人贴了贴|贴了贴主人)\s*[）)]$/;

export function normalizeBracketedOwnerAction(body?: string | null): { action: string; label: string } | undefined {
  const trimmed = body?.trim();
  if (!trimmed) return undefined;
  const match = BRACKETED_ACTION_RE.exec(trimmed);
  return match ? BRACKETED_OWNER_ACTIONS[match[1]!] : undefined;
}

export function sameMessageGroup(a?: ChatMessage, b?: ChatMessage): boolean {
  if (!a || !b || a.action || b.action || a.status === "RECALLED" || b.status === "RECALLED") return false;
  if (a.companionId !== b.companionId) return false;
  if (normalizeBracketedOwnerAction(a.body) || normalizeBracketedOwnerAction(b.body)) return false;
  const ta = Date.parse(a.sentAt);
  const tb = Date.parse(b.sentAt);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return Math.abs(ta - tb) <= 3 * 60_000;
}
