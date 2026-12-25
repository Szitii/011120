/** Time as the Owner has it: what a prompt says of when something was. */

/** "12月15日" for "2026-12-15". */
export const monthDay = (date: string): string => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;

/** A pause this long between two messages gets a time line; so does a new day. */
export const PAUSE_MS = 30 * 60_000;
const DEFAULT_ZONE = "Asia/Shanghai";

/** A moment on the Owner's clock: `day` "11月26日", `text` "11月26日 周四 10:50". */
/** `stamp`: the moment as a reminder mark writes it and the database reads it, "2026-11-27 08:00". */
export type Clock = (at: Date) => { year: string; day: string; text: string; stamp: string };

/** The clock of a time zone; of Asia/Shanghai for a zone this server does not know. */
export function clockOf(zone: string = DEFAULT_ZONE): Clock {
  const format = (timeZone: string) => new Intl.DateTimeFormat("zh-CN", {
    timeZone, year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  let clock: Intl.DateTimeFormat;
  try { clock = format(zone); } catch { clock = format(DEFAULT_ZONE); }
  return at => {
    const part = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, value]));
    const day = `${part.month}月${part.day}日`;
    return { year: part.year!, day, text: `${day} ${part.weekday} ${part.hour}:${part.minute}`,
      stamp: `${part.year}-${part.month!.padStart(2, "0")}-${part.day!.padStart(2, "0")} ${part.hour}:${part.minute}` };
  };
}

export const pause = (ms: number): string => ms < 3_600_000 ? `${Math.round(ms / 60_000)} 分钟`
  : ms < 2 * 86_400_000 ? `${Math.round(ms / 3_600_000)} 小时` : `${Math.round(ms / 86_400_000)} 天`;

/**
 * For each message, the time to show before it, or null: the first one, one that came after a
 * pause (with how long), and the first of a new day. A message without a readable time gets none.
 */
export function timeMarks(sent: readonly (string | undefined)[], clock: Clock): (string | null)[] {
  let last = NaN;
  let lastDay = "";
  return sent.map(value => {
    const at = Date.parse(value ?? "");
    if (Number.isNaN(at)) return null;
    const { day, text } = clock(new Date(at));
    const waited = at - last;
    const mark = Number.isNaN(last) || waited >= PAUSE_MS || day !== lastDay
      ? `${text}${waited >= PAUSE_MS ? `，隔了 ${pause(waited)}` : ""}` : null;
    last = at;
    lastDay = day;
    return mark;
  });
}

/** A moment as a reminder mark writes it: "2026-11-27 08:00" on the clock of `zone`. */
export const localStamp = (at: Date, zone?: string): string => clockOf(zone)(at).stamp;

/** Whole days from date a to date b (YYYY-MM-DD). */
export const daysFrom = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** "今天是…" when today is a whole number of years after the date. */
export const yearsOn = (date: string, today: string): number => date.slice(5) === today.slice(5) ? Number(today.slice(0, 4)) - Number(date.slice(0, 4)) : 0;
