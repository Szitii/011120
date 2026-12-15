import type { OwnerBirthDate } from "../../../contracts/chat.ts";

const MIN_YEAR = 1900;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const shanghaiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function birthDateInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join("-");
}

export function checkBirthDate(value: string, now = new Date()): "invalid" | "minor" | "adult" {
  const match = DATE_PATTERN.exec(value);
  if (!match) return "invalid";
  const [, y, m, d] = match;
  const year = Number(y), month = Number(m), day = Number(d);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < MIN_YEAR || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day || !Number.isFinite(now.getTime())) return "invalid";
  const parts = Object.fromEntries(shanghaiDate.formatToParts(now).map(part => [part.type, part.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (value > today) return "invalid";
  // Match PostgreSQL date + interval: February 29 falls on February 28 in a non-leap anniversary year.
  const anniversaryDay = Math.min(day, new Date(Date.UTC(year + 18, month, 0)).getUTCDate());
  const eighteenth = `${year + 18}-${m}-${String(anniversaryDay).padStart(2, "0")}`;
  return eighteenth > today ? "minor" : "adult";
}

export const INVALID_BIRTH_DATE = "请输入有效的出生日期（年、月、日）。";
export const ADULTS_ONLY = "注册暂面向年满 18 周岁的用户。感谢你的理解。";

// Registration may stage a date before the first authenticated identity request.
export async function resumeRegistration(
  current: () => boolean,
  pending?: () => Promise<string | null>,
  save?: (date: string) => Promise<unknown>,
  clear?: () => Promise<void>,
): Promise<boolean> {
  if (!current() || !pending || !save) return false;
  const date = await pending().catch(() => null);
  if (!current() || !date || checkBirthDate(date) !== "adult") return false;
  try {
    await save(date);
  } catch (error) {
    // A second device may already have supplied the authoritative date.
    if ((error as { code?: string } | null)?.code !== "BIRTH_DATE_SET") throw error;
  }
  if (!current()) return false;
  await clear?.().catch(() => undefined);
  return current();
}

// Birth dates are write-once. A read started before a save may return an empty
// record later. Keep the confirmed value until the account binding changes.
export function reconcileBirthDate(previous: OwnerBirthDate | undefined, next: OwnerBirthDate) {
  return previous?.birthDate && !next.birthDate ? previous : next;
}
