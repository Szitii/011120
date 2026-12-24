import type { CompanionDay, CompanionDayChange } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client.ts";

const DAY_MS = 86_400_000;
export const CUSTOM_LIMIT = 20;

export type DayScale = "days" | "hours" | "monthsDays";

export interface DayAttribution {
  kind: "OWNER" | "COMPANION";
  id?: string;
  name?: string;
  avatar?: string | null;
}

export function normalizeDay(value: string) {
  return value.trim().replace(/^(\d{4})[/.\-]?(\d{2})[/.\-]?(\d{2})$/, "$1-$2-$3");
}

export function offsetDay(today: string, days: number) {
  const time = Date.parse(today);
  return Number.isFinite(time) ? new Date(time + days * DAY_MS).toISOString().slice(0, 10) : "";
}

export function dayIssue(kind: "add" | "marry", date: string, today: string, customCount: number) {
  if (kind === "add" && customCount >= CUSTOM_LIMIT) return "已存满 20 个重要日子。删除一个后可再添加。";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || offsetDay(date, 0) !== date) return "请填写有效日期，例如 20260228。";
  if (date < "1900-01-01") return "最早可选 1900-01-01。";
  if (kind === "marry" && date > today) return "登记日期不能晚于今天。";
  const last = offsetDay(today, 3650);
  return date > last ? `最晚可选 ${last}。` : "";
}

export function nextDayScale(scale: DayScale): DayScale {
  if (scale === "days") return "hours";
  if (scale === "hours") return "monthsDays";
  return "days";
}

export function formatAnniversaryScale(days: number, startDate: string, scale: DayScale): { primary: string; unit: string } {
  if (scale === "hours") {
    return { primary: String(Math.max(0, days) * 24), unit: "小时" };
  }
  if (scale === "monthsDays") {
    const safeDays = Math.max(0, days);
    const months = Math.floor(safeDays / 30);
    const remDays = safeDays % 30;
    if (months <= 0) return { primary: String(remDays), unit: "天" };
    return { primary: `${months} 个月 ${remDays}`, unit: "天" };
  }
  return { primary: String(Math.max(0, days)), unit: "天" };
}

export function formatDayDotDate(dateStr: string): string {
  return dateStr.replace(/-/g, ".");
}

export function resolveDayAttribution(item: { createdBy?: DayAttribution }): DayAttribution {
  if (item.createdBy?.kind === "COMPANION") {
    return {
      kind: "COMPANION",
      id: item.createdBy.id,
      name: item.createdBy.name || "家机",
      avatar: item.createdBy.avatar ?? null,
    };
  }
  return { kind: "OWNER", name: "你" };
}

export function findNearestUpcomingKey(rows: readonly { key: string; diffDays?: number }[]): string | undefined {
  let bestKey: string | undefined;
  let bestDiff = Infinity;
  for (const row of rows) {
    if (row.diffDays !== undefined && row.diffDays >= 0 && row.diffDays < bestDiff) {
      bestDiff = row.diffDays;
      bestKey = row.key;
    }
  }
  return bestKey;
}

// Unknown milestone kinds must survive updates from older clients.
export function readHiddenFirsts(raw: string | null): string[] {
  if (raw === null) return [];
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || !value.every(item => typeof item === "string")) {
    throw new Error("无法读取纪念日显示偏好");
  }
  return [...new Set<string>(value)];
}

export function setFirstHidden(current: readonly string[], kind: string, hidden: boolean) {
  const next = new Set(current);
  if (hidden) next.add(kind);
  else next.delete(kind);
  return [...next];
}

/**
 * Changes a day where it is. A 404 means one of two things, and only the list tells them apart:
 * "unsupported", the server is older than this route (the day is still there), or "gone", the day was
 * deleted on another device.
 */
export async function changeDay(client: Pick<ChatClient, "updateCompanionDay" | "companionDays">,
  companionId: string, dayId: string, change: CompanionDayChange): Promise<CompanionDay | "unsupported" | "gone"> {
  if (!client.updateCompanionDay || !client.companionDays) return "unsupported";
  try {
    return await client.updateCompanionDay(companionId, dayId, change);
  } catch (error) {
    if ((error as { status?: number } | null)?.status !== 404) throw error;
    const { items } = await client.companionDays(companionId);
    return items.some(day => day.id === dayId) ? "unsupported" : "gone";
  }
}

// Reflect confirmed server writes even if the follow-up list request fails.
export function applyDayChange(items: CompanionDay[], removedId?: string, saved?: CompanionDay) {
  const next = items.filter(day => day.id !== removedId && day.id !== saved?.id);
  if (saved) next.push(saved);
  return next.sort((a, b) => a.date.localeCompare(b.date));
}
