/**
 * 八字排盘: the four pillars of a birth moment, computed, as text for a model to explain.
 *
 * A model asked for a chart makes the pillars up. So they are computed here (the calendar work is
 * lunar-typescript's) and the model is handed facts only: nothing in the text says what a chart means.
 *
 * The conventions, which the text states at its end: the time is taken as given (Beijing time), with
 * no true-solar-time correction; the year pillar changes at 立春 and the month pillar at each 节, to
 * the minute; from 23:00 on, the day pillar is still that day's and the hour pillar is the next
 * day's 子 hour (晚子时, the library's default, its "sect 2"). Ages are 虚岁 by calendar year, as the
 * library counts them.
 */
import { Lunar, LunarMonth, LunarYear, Solar, SolarUtil } from "lunar-typescript";
import type { ToolSpec } from "./box.ts";

export const BAZI_TOOL: ToolSpec = {
  name: "bazi_chart",
  description: "八字排盘：按出生的年月日时和性别，算出四柱干支、十神、藏干、纳音、五行、大运和今年的流年。只给算出来的事实，不做解读。主人要看八字时调用，不要自己推算干支。",
  parameters: {
    type: "object",
    properties: {
      year: { type: "integer", description: "出生年，1900 到 2100" },
      month: { type: "integer", description: "出生月，1 到 12" },
      day: { type: "integer", description: "出生日" },
      hour: { type: "integer", description: "出生的小时，0 到 23（北京时间）。不知道就不填，时柱不排" },
      minute: { type: "integer", description: "出生的分钟，0 到 59。不知道就不填" },
      calendar: { type: "string", enum: ["solar", "lunar"], description: "year、month、day 是公历（solar，不填就是它）还是农历（lunar）" },
      leapMonth: { type: "boolean", description: "农历闰月出生填 true（只在 calendar 是 lunar 时用）" },
      gender: { type: "string", enum: ["male", "female"], description: "性别。大运顺行还是逆行由它定" },
    },
    required: ["year", "month", "day", "gender"],
  },
};

interface Birth { year: number; month: number; day: number; hour: number | null; minute: number; lunar: boolean; leap: boolean; male: boolean }

/** The arguments as a birth moment, or what is wrong with them. An optional one left out may also be null. */
function birthOf(input: unknown): Birth | string {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return "参数要是一个 JSON 对象。";
  const given = input as Record<string, unknown>;
  const whole = (key: string, min: number, max: number): number | undefined => {
    const value = given[key];
    return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;
  };
  const left = (key: string): boolean => given[key] === undefined || given[key] === null;
  const year = whole("year", 1900, 2100), month = whole("month", 1, 12), day = whole("day", 1, 31);
  if (year === undefined) return "year（出生年）要是 1900 到 2100 之间的整数。";
  if (month === undefined) return "month（出生月）要是 1 到 12 的整数。";
  if (day === undefined) return "day（出生日）要是 1 到 31 的整数。";
  const hour = left("hour") ? null : whole("hour", 0, 23), minute = left("minute") ? 0 : whole("minute", 0, 59);
  if (hour === undefined) return "hour（出生的小时）要是 0 到 23 的整数；不知道出生时间就不要填。";
  if (minute === undefined) return "minute（出生的分钟）要是 0 到 59 的整数。";
  if (!left("calendar") && given.calendar !== "solar" && given.calendar !== "lunar") return "calendar 只能是 solar（公历）或 lunar（农历）。";
  if (!left("leapMonth") && typeof given.leapMonth !== "boolean") return "leapMonth 只能是 true 或 false。";
  if (given.gender !== "male" && given.gender !== "female") return "gender（性别）要填 male 或 female：大运顺行还是逆行由性别定，先向主人问清楚。";
  const lunar = given.calendar === "lunar", leap = given.leapMonth === true;
  if (!lunar) {
    if (leap) return "公历没有闰月。农历闰月出生的，calendar 要填 lunar。";
    if (day > SolarUtil.getDaysOfMonth(year, month)) return `公历 ${year} 年 ${month} 月没有 ${day} 日。`;
  } else {
    const leapMonth = LunarYear.fromYear(year).getLeapMonth();
    if (leap && leapMonth !== month) return `农历 ${year} 年没有闰 ${month} 月（${leapMonth === 0 ? "这一年没有闰月" : `这一年闰的是 ${leapMonth} 月`}）。`;
    const days = LunarMonth.fromYm(year, leap ? -month : month)!.getDayCount();
    if (day > days) return `农历 ${year} 年${leap ? "闰" : ""} ${month} 月只有 ${days} 天。`;
  }
  return { year, month, day, hour, minute, lunar, leap, male: given.gender === "male" };
}

const two = (n: number): string => String(n).padStart(2, "0");
/** "1998-03-06 02:57" */
const minuteOf = (solar: Solar): string => solar.toYmdHms().slice(0, 16);

const SHANGHAI = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", timeZoneName: "longOffset" });
/**
 * In the summers of 1986 to 1991 the clocks in China were an hour ahead, and a birth certificate says what the clock
 * said. Nobody knows which of the two times was given, so the chart stays as asked for and this line says what it
 * would be by the other. None on any other day.
 */
function summerTime(clock: Solar, fourPillars: string): string[] {
  const moment = new Date(Date.UTC(clock.getYear(), clock.getMonth() - 1, clock.getDay(), clock.getHour() - 9, clock.getMinute()));
  if (clock.getYear() < 1986 || clock.getYear() > 1991 || !SHANGHAI.format(moment).endsWith("GMT+09:00")) return [];
  const standard = clock.nextHour(-1), chart = standard.getLunar().getEightChar().toString();
  return [`夏令时：1986 到 1991 年的夏天全国的钟拨快了一小时，这一天在内。所给的如果是当时钟表上（出生证上）的时间，标准时间就是 ${minuteOf(standard)}，`
    + (chart === fourPillars ? "四柱不变。" : `四柱是 ${chart}。先问清楚所给的是哪一种，再讲解。`)];
}

/**
 * The chart of the birth moment in `input` (the arguments of bazi_chart, parsed), as the model
 * reads it; or one sentence saying what is wrong with the arguments. `now` picks the current 流年.
 */
export function baziChart(input: unknown, now: Date): string {
  const birth = birthOf(input);
  if (typeof birth === "string") return `排不了盘：${birth}`;
  const at = (hour: number, minute: number): Lunar => (birth.lunar
    ? Lunar.fromYmdHms(birth.year, birth.leap ? -birth.month : birth.month, birth.day, hour, minute, 0).getSolar()
    : Solar.fromYmdHms(birth.year, birth.month, birth.day, hour, minute, 0)).getLunar();
  // Without an hour the other three pillars are those of noon: the day pillar holds for the whole day (see 晚子时 above).
  const known = birth.hour !== null;
  const lunar = at(birth.hour ?? 12, birth.minute), solar = lunar.getSolar(), chart = lunar.getEightChar();
  type Pillar = [label: string, ganZhi: string, elements: string, god: string, hidden: string[], hiddenGods: string[], naYin: string];
  const pillars: Pillar[] = [
    ["年柱", chart.getYear(), chart.getYearWuXing(), chart.getYearShiShenGan(), chart.getYearHideGan(), chart.getYearShiShenZhi(), chart.getYearNaYin()],
    ["月柱", chart.getMonth(), chart.getMonthWuXing(), chart.getMonthShiShenGan(), chart.getMonthHideGan(), chart.getMonthShiShenZhi(), chart.getMonthNaYin()],
    ["日柱", chart.getDay(), chart.getDayWuXing(), chart.getDayShiShenGan(), chart.getDayHideGan(), chart.getDayShiShenZhi(), chart.getDayNaYin()],
    ...(known ? [["时柱", chart.getTime(), chart.getTimeWuXing(), chart.getTimeShiShenGan(), chart.getTimeHideGan(), chart.getTimeShiShenZhi(), chart.getTimeNaYin()] as Pillar] : []),
  ];
  const elements = pillars.map(pillar => pillar[2]).join("");
  const byLiChun = lunar.getYearShengXiaoExact(), byNewYear = lunar.getYearShengXiao();
  const before = lunar.getPrevJie(), after = lunar.getNextJie();
  // A 节 on the birth day itself: without the hour nobody knows which side of it the birth was.
  const sameDay = known ? undefined : [before, after].find(jie => jie.getSolar().toYmd() === solar.toYmd());
  const side = (hour: number, minute: number): string => { const then = at(hour, minute).getEightChar(); return `${then.getYear()}年${then.getMonth()}月`; };

  const luck = chart.getYun(birth.male ? 1 : 0);
  const steps = luck.getDaYun(13).slice(1), first = steps[0]!;
  // The current 流年, in Beijing time; it too changes at 立春, so in January it is still last year's.
  const beijing = new Date(now.getTime() + 8 * 3_600_000);
  const today = Solar.fromYmdHms(beijing.getUTCFullYear(), beijing.getUTCMonth() + 1, beijing.getUTCDate(), beijing.getUTCHours(), beijing.getUTCMinutes(), 0);
  const yearNow = today.getLunar().getYearInGanZhiExact();
  const yearNumber = Solar.fromYmd(today.getYear(), 6, 1).getLunar().getYearInGanZhiExact() === yearNow ? today.getYear() : today.getYear() - 1;
  const age = yearNumber - solar.getYear() + 1;
  const stepNow = steps.find(step => yearNumber >= step.getStartYear() && yearNumber <= step.getEndYear());

  return [
    "八字排盘（程序按历法算出来的，下面都是事实；讲解时照这些说，不要改动干支）",
    `出生：公历 ${solar.toYmd()} ${known ? `${two(solar.getHour())}:${two(solar.getMinute())}` : "时间不详"}（星期${solar.getWeekInChinese()}）；`
      + `农历${lunar.toString()}${known ? ` ${lunar.getTimeZhi()}时` : ""}；${birth.male ? "男" : "女"}`,
    `四柱：${pillars.map(pillar => pillar[1]).join(" ")}${known ? "" : "（时柱不详）"}`,
    ...pillars.map(([label, ganZhi, wuXing, god, hidden, hiddenGods, naYin]) =>
      `${label} ${ganZhi}：天干${ganZhi[0]}（${wuXing[0]}）${god}；地支${ganZhi[1]}（${wuXing[1]}），藏干 ${hidden.map((gan, i) => `${gan}${hiddenGods[i]}`).join("、")}；纳音${naYin}`),
    `日主：${chart.getDayGan()}，五行属${chart.getDayWuXing()[0]}`,
    `五行（${known ? "八" : "六"}个字里各有几个，地支按本气算）：${Array.from("木火土金水").map(element => `${element}${elements.split(element).length - 1}`).join(" ")}`,
    `生肖：${byLiChun}${byLiChun === byNewYear ? "" : `（八字按立春算；按农历年算属${byNewYear}）`}`,
    `节气：生在${before.getName()}（${minuteOf(before.getSolar())}）之后、${after.getName()}（${minuteOf(after.getSolar())}）之前`,
    `大运（${luck.isForward() ? "顺行" : "逆行"}）：出生后 ${luck.getStartYear()} 年 ${luck.getStartMonth()} 个月 ${luck.getStartDay()} 天起运（约 ${luck.getStartSolar().toYmd()}），`
      + `虚岁 ${first.getStartAge()} 岁交第一步，每步十年：`,
    steps.slice(0, 8).map(step => `${step.getStartAge()}岁/${step.getStartYear()}年 ${step.getGanZhi()}`).join("，"),
    `流年：今天是公历 ${today.toYmd()}，流年${yearNow}（${yearNumber} 年，从立春算起）`
      + (age < 1 ? "" : `，虚岁 ${age} 岁${stepNow !== undefined ? `，正在「${stepNow.getGanZhi()}」大运里（${stepNow.getStartYear()}–${stepNow.getEndYear()} 年）`
        : age < first.getStartAge() ? "，还没起运" : ""}`),
    ...(known ? [] : [`出生时间不详：时柱没有排；其余按当天中午 12 点算，起运时间可能差一两个月。${sameDay === undefined ? ""
      : `注意这一天 ${minuteOf(sameDay.getSolar()).slice(11)} 交${sameDay.getName()}：在那之前出生是${side(0, 0)}，之后是${side(23, 59)}，要问清大概的出生时间才能定。`}`]),
    ...(known ? summerTime(solar, pillars.map(pillar => pillar[1]).join(" ")) : []),
    "说明：按所给的时间（当作北京时间）排，没有做真太阳时校正；年柱以立春、月柱以节的交接时刻为界；23 点以后出生按晚子时算：日柱还是当天的，时柱用次日的子时。",
  ].join("\n");
}
