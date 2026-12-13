const DAY_MS = 86_400_000;
export const CUSTOM_LIMIT = 20;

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
