import type { CompanionDays } from "../../../contracts/chat.ts";

function dateValue(iso: string) {
  const value = Date.parse(iso + "T00:00:00Z");
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === iso ? value : NaN;
}

/** Days from `today` until `date` comes round: a date still to come is itself, one gone by comes back every year. */
export function daysUntil(date: string, today: string): number | undefined {
  if (!Number.isFinite(dateValue(date)) || !Number.isFinite(dateValue(today))) return;
  let target = date;
  if (date < today) {
    const suffix = date.slice(4);
    let year = Number(today.slice(0, 4));
    if (suffix < today.slice(4)) year++;
    target = year + suffix;
    // 2 月 29 日在平年按当月最后一天纪念。
    if (suffix === "-02-29" && !Number.isFinite(dateValue(target))) target = year + "-02-28";
  }
  return (dateValue(target) - dateValue(today)) / 86400000;
}

function occasions(data?: CompanionDays) {
  if (!data) return [];
  const entries = data.items.filter(item => !item.endedOn && item.kind === "CUSTOM")
    .map(item => ({ date: item.date, title: item.title?.trim() || "纪念日" }));
  if (data.together) entries.push({ date: data.together, title: "相伴纪念日" });
  return entries.flatMap(({ date, title }) => {
    const days = daysUntil(date, data.today);
    return days === undefined ? [] : [{ title, days }];
  }).sort((a, b) => a.days - b.days);
}

export function upcomingDays(data?: CompanionDays) {
  return occasions(data).map(item => item.days);
}

export function nextOccasion(data: CompanionDays) {
  const [first, second] = occasions(data);
  if (!first) return;
  const name = second?.days === first.days ? first.title + "等" : first.title;
  return { name, countdown: countdown(first.days) };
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
