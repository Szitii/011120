import type { CompanionDays } from "../../../contracts/chat.ts";

function dateValue(iso: string) {
  const value = Date.parse(iso + "T00:00:00Z");
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === iso ? value : NaN;
}

export function upcomingDays(data?: CompanionDays) {
  if (!data) return [];
  const today = dateValue(data.today);
  if (!Number.isFinite(today)) return [];
  const entries = data.items.filter(item => !item.endedOn).map(item => item.date);
  if (data.together) entries.push(data.together);
  return entries.flatMap(date => {
    if (!Number.isFinite(dateValue(date))) return [];
    let target = date;
    if (date < data.today) {
      const suffix = date.slice(4);
      let year = Number(data.today.slice(0, 4));
      if (suffix < data.today.slice(4)) year++;
      target = year + suffix;
      // 2 月 29 日在平年按当月最后一天纪念。
      if (suffix === "-02-29" && !Number.isFinite(dateValue(target))) target = year + "-02-28";
    }
    return [(dateValue(target) - today) / 86400000];
  }).sort((a, b) => a - b);
}

export function countdown(days?: number) {
  if (days === undefined || !Number.isInteger(days) || days < 0) return "";
  return days === 0 ? "就在今天" : days === 1 ? "就在明天" : "还有 " + days + " 天";
}

// 本地纪念日沿用原有时区下的相伴天数，避免用设备时区重新计算今天。
export function localCountdown(startDate?: string, togetherDays?: number) {
  if (!startDate || !togetherDays) return "";
  const start = dateValue(startDate);
  if (!Number.isFinite(start)) return "";
  const today = new Date(start + (togetherDays - 1) * 86400000).toISOString().slice(0, 10);
  return countdown(upcomingDays({ today, together: startDate, items: [], firsts: [] })[0]);
}
