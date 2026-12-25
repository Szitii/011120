import assert from "node:assert/strict";
import { it } from "node:test";
import { Solar } from "lunar-typescript";
import { ChatCatalog, type CatalogFile } from "../src/chat/models.ts";
import { PlatformChatModel } from "../src/chat/platform.ts";
import type { ChatClaim, ChatPort, ChatReservation, SkillNote } from "../src/chat/port.ts";
import { skillLine } from "../src/chat/prompt/persona.ts";
import type { CallModel, ModelRequest } from "../src/chat/providers.ts";
import type { ModelResult } from "../src/connections/completion.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import type { ReplyTrace } from "../src/chat/trace.ts";
import { BAZI_TOOL, baziChart } from "../src/tools/bazi.ts";
import type { Toolbox } from "../src/tools/box.ts";
import { builtinTools, joinTools } from "../src/tools/builtin.ts";

const now = new Date("2026-11-28T08:00:00Z");
const signal = new AbortController().signal;
type Args = Record<string, unknown>;
const born = (year: number, month: number, day: number, hour?: number, more: Args = {}): Args =>
  ({ year, month, day, ...(hour === undefined ? {} : { hour }), gender: "male", ...more });
/** The line of a chart that starts with `label`. */
const line = (text: string, label: string): string => text.split("\n").find(row => row.startsWith(label)) ?? "";
const pillars = (args: Args): string => line(baziChart(args, now), "四柱：").slice(3);

it("computes the four pillars of a birth moment, and says only facts", () => {
  // Two charts known from elsewhere, and the library asked directly.
  assert.equal(pillars(born(2000, 1, 1, 12)), "己卯 丙子 戊午 戊午");
  assert.equal(pillars(born(1990, 1, 1, 12, { minute: 0, calendar: "solar", leapMonth: false })), "己巳 丙子 丙寅 甲午");
  assert.equal(pillars(born(1998, 3, 5, 8)), Solar.fromYmdHms(1998, 3, 5, 8, 0, 0).getLunar().getEightChar().toString());
  // The whole text of one chart: every line a fact, the conventions at the end.
  assert.equal(baziChart(born(1998, 3, 5, 8, { minute: 0, gender: "female" }), now), [
    "八字排盘（程序按历法算出来的，下面都是事实；讲解时照这些说，不要改动干支）",
    "出生：公历 1998-03-05 08:00（星期四）；农历一九九八年二月初七 辰时；女",
    "四柱：戊寅 甲寅 辛亥 壬辰",
    "年柱 戊寅：天干戊（土）正印；地支寅（木），藏干 甲正财、丙正官、戊正印；纳音城头土",
    "月柱 甲寅：天干甲（木）正财；地支寅（木），藏干 甲正财、丙正官、戊正印；纳音大溪水",
    "日柱 辛亥：天干辛（金）日主；地支亥（水），藏干 壬伤官、甲正财；纳音钗钏金",
    "时柱 壬辰：天干壬（水）伤官；地支辰（土），藏干 戊正印、乙偏财、癸食神；纳音长流水",
    "日主：辛，五行属金",
    "五行（八个字里各有几个，地支按本气算）：木3 火0 土2 金1 水2",
    "生肖：虎",
    "节气：生在立春（1998-02-04 08:56）之后、惊蛰（1998-03-06 02:57）之前",
    "大运（逆行）：出生后 9 年 8 个月 0 天起运（约 2007-11-05），虚岁 10 岁交第一步，每步十年：",
    "10岁/2007年 癸丑，20岁/2017年 壬子，30岁/2027年 辛亥，40岁/2037年 庚戌，50岁/2047年 己酉，60岁/2057年 戊申，70岁/2067年 丁未，80岁/2077年 丙午",
    "流年：今天是公历 2026-11-28，流年丙午（2026 年，从立春算起），虚岁 29 岁，正在「壬子」大运里（2017–2026 年）",
    "说明：按所给的时间（当作北京时间）排，没有做真太阳时校正；年柱以立春、月柱以节的交接时刻为界；23 点以后出生按晚子时算：日柱还是当天的，时柱用次日的子时。",
  ].join("\n"));

  // The summers of 1986 to 1991, when the clocks were an hour ahead: the chart as asked for, and what it is by standard time.
  const summer = (hour: number, minute: number, month = 7, year = 1988) => { const text = baziChart(born(year, month, 15, hour, { minute, gender: "female" }), now); return [line(text, "四柱：").slice(3), line(text, "夏令时：")]; };
  assert.deepEqual(summer(9, 20)[0], "戊辰 己未 辛未 癸巳");
  assert.match(summer(9, 20)[1]!, /标准时间就是 1988-07-15 08:20，四柱是 戊辰 己未 辛未 壬辰。先问清楚/);
  assert.match(summer(10, 20)[1]!, /标准时间就是 1988-07-15 09:20，四柱不变。$/);
  assert.match(summer(0, 30)[1]!, /标准时间就是 1988-07-14 23:30，四柱是 戊辰 己未 庚午 戊子。/, "past midnight it is the day before");
  assert.deepEqual([summer(9, 20, 1)[1], summer(9, 20, 7, 1985)[1], summer(9, 20, 7, 1992)[1], line(baziChart(born(1988, 7, 15), now), "夏令时：")], ["", "", "", ""], "not in winter, not before or after, not without an hour");

  // The year pillar changes at 立春 (2024: 4 February, 16:27), not on 1 January and not at the lunar new year (10 February).
  assert.deepEqual([pillars(born(2024, 1, 1, 12)), pillars(born(2024, 2, 4, 16)), pillars(born(2024, 2, 4, 17)), pillars(born(2024, 2, 10, 12))],
    ["癸卯 甲子 甲子 庚午", "癸卯 乙丑 戊戌 庚申", "甲辰 丙寅 戊戌 辛酉", "甲辰 丙寅 甲辰 庚午"]);
  const between = baziChart(born(2024, 2, 7, 9), now);
  assert.deepEqual([line(between, "四柱："), line(between, "生肖："), line(between, "出生：")],
    ["四柱：甲辰 丙寅 辛丑 癸巳", "生肖：龙（八字按立春算；按农历年算属兔）", "出生：公历 2024-02-07 09:00（星期三）；农历二〇二三年腊月廿八 巳时；男"]);

  // A date of the lunar calendar is the same chart as its day in the solar one; a leap month is a month of its own.
  const newYear = baziChart(born(2000, 1, 1, 12, { calendar: "lunar" }), now);
  assert.equal(line(newYear, "出生："), "出生：公历 2000-02-05 12:00（星期六）；农历二〇〇〇年正月初一 午时；男");
  assert.equal(newYear, baziChart(born(2000, 2, 5, 12), now));
  assert.equal(line(newYear, "四柱："), "四柱：庚辰 戊寅 癸巳 戊午");
  const plain = baziChart(born(2023, 2, 1, 12, { calendar: "lunar" }), now), leap = baziChart(born(2023, 2, 1, 12, { calendar: "lunar", leapMonth: true }), now);
  assert.deepEqual([line(plain, "出生："), line(plain, "四柱："), line(leap, "出生："), line(leap, "四柱：")], [
    "出生：公历 2023-02-20 12:00（星期一）；农历二〇二三年二月初一 午时；男", "四柱：癸卯 甲寅 己酉 庚午",
    "出生：公历 2023-03-22 12:00（星期三）；农历二〇二三年闰二月初一 午时；男", "四柱：癸卯 乙卯 己卯 庚午"]);
  assert.match(baziChart(born(2023, 2, 30, 12, { calendar: "lunar" }), now), /公历 2023-03-21/, "a lunar month of 30 days");

  // 大运: forward for a man born in a yang year and a woman born in a yin year, backward for the other two.
  const luck = (args: Args) => { const rows = baziChart(args, now).split("\n"); const at = rows.findIndex(row => row.startsWith("大运")); return `${rows[at]!.slice(0, 6)} ${rows[at + 1]!.split("，").slice(0, 2).join("，")}`; };
  assert.deepEqual([luck(born(1998, 3, 5, 8)), luck(born(1998, 3, 5, 8, { gender: "female" })), luck(born(1999, 6, 15, 10)), luck(born(1999, 6, 15, 10, { gender: "female" }))],
    ["大运（顺行） 1岁/1998年 乙卯，11岁/2008年 丙辰", "大运（逆行） 10岁/2007年 癸丑，20岁/2017年 壬子", "大运（逆行） 4岁/2002年 己巳，14岁/2012年 戊辰",
      "大运（顺行） 8岁/2006年 辛未，18岁/2016年 壬申"]);
  assert.equal(baziChart(born(1998, 3, 5, 8), now).split("\n").find(row => row.includes("岁/"))!.split("，").length, 8, "eight steps");

  // From 23:00 the day pillar is still that day's, and the hour pillar is the next day's 子 hour.
  assert.deepEqual([pillars(born(2000, 1, 1, 23, { minute: 30 })), pillars(born(2000, 1, 2, 0, { minute: 30 }))], ["己卯 丙子 戊午 甲子", "己卯 丙子 己未 甲子"]);
});

it("leaves the hour pillar out when the hour is not known, and says what then hangs on the hour", () => {
  const chart = baziChart(born(1998, 3, 5, undefined, { hour: null, minute: 30, gender: "female" }), now);
  assert.deepEqual([line(chart, "出生："), line(chart, "四柱："), line(chart, "五行"), chart.includes("时柱 ")], [
    "出生：公历 1998-03-05 时间不详（星期四）；农历一九九八年二月初七；女", "四柱：戊寅 甲寅 辛亥（时柱不详）", "五行（六个字里各有几个，地支按本气算）：木3 火0 土1 金1 水1", false]);
  assert.equal(line(chart, "出生时间不详"), "出生时间不详：时柱没有排；其余按当天中午 12 点算，起运时间可能差一两个月。");
  // A day on which a 节 falls: the month pillar (at 立春 the year pillar too) depends on the hour nobody gave.
  assert.match(line(baziChart(born(1998, 3, 6), now), "出生时间不详"), /注意这一天 02:57 交惊蛰：在那之前出生是戊寅年甲寅月，之后是戊寅年乙卯月，要问清大概的出生时间才能定。$/);
  const liChun = baziChart(born(2024, 2, 4), now);
  assert.match(line(liChun, "出生时间不详"), /注意这一天 16:27 交立春：在那之前出生是癸卯年乙丑月，之后是甲辰年丙寅月/);
  assert.equal(line(liChun, "四柱："), "四柱：癸卯 乙丑 戊戌（时柱不详）");
  assert.ok(!baziChart(born(2024, 2, 4, 9), now).includes("注意这一天"), "with the hour there is nothing to warn of");
});

it("tells the current 流年 in Beijing time and where the person is in the 大运", () => {
  const args = born(1998, 3, 5, 8, { gender: "female" });
  const year = (at: string) => line(baziChart(args, new Date(at)), "流年：");
  assert.equal(year("2026-12-31T16:30:00Z"), "流年：今天是公历 2027-01-01，流年丙午（2026 年，从立春算起），虚岁 29 岁，正在「壬子」大运里（2017–2026 年）",
    "past midnight in Beijing, and before 立春 it is still last year's");
  assert.equal(year("2027-02-04T20:00:00Z"), "流年：今天是公历 2027-02-05，流年丁未（2027 年，从立春算起），虚岁 30 岁，正在「辛亥」大运里（2027–2036 年）");
  assert.equal(year("2005-06-01T00:00:00Z"), "流年：今天是公历 2005-06-01，流年乙酉（2005 年，从立春算起），虚岁 8 岁，还没起运");
  assert.equal(year("1990-06-01T00:00:00Z"), "流年：今天是公历 1990-06-01，流年庚午（1990 年，从立春算起）", "not born yet: no age");
  assert.equal(line(baziChart(born(1900, 1, 1, 0, { gender: "female" }), now), "流年："), "流年：今天是公历 2026-11-28，流年丙午（2026 年，从立春算起），虚岁 127 岁", "past the twelve steps");
});

it("agrees with the pillars worked out by hand from the rules, across two centuries", () => {
  const STEMS = "甲乙丙丁戊己庚辛壬癸", BRANCHES = "子丑寅卯辰巳午未申酉戌亥";
  const name = (stem: number, branch: number) => STEMS[((stem % 10) + 10) % 10]! + BRANCHES[((branch % 12) + 12) % 12]!;
  let longest = 0;
  for (let year = 1900; year <= 2100; year += 3) {
    for (let month = 1; month <= 12; month += 1) {
      // The 15th is well inside its 节 month (January: 丑, February: 寅, ...), and hours 1 to 22 keep clear of 晚子时.
      const hour = 1 + (year * 7 + month * 5) % 22;
      // The year: 1984 is 甲子; January belongs to the year before. The month: 寅 follows the year's stem (甲己 → 丙寅, ...).
      const yearIndex = year - 1984 - (month === 1 ? 1 : 0);
      const monthStem = ((((yearIndex % 5) + 5) % 5) * 2 + 2) + ((month - 2 + 12) % 12);
      // The day: counted from 2000-01-01, a 戊午 day. The hour: 子 follows the day's stem (甲己 → 甲子, ...).
      const dayIndex = 54 + Math.round((Date.UTC(year, month - 1, 15) - Date.UTC(2000, 0, 1)) / 86_400_000);
      const hourBranch = Math.floor((hour + 1) / 2);
      const expected = [name(yearIndex, yearIndex), name(monthStem, month), name(dayIndex, dayIndex),
        name(((((dayIndex % 10) + 10) % 10) % 5) * 2 + hourBranch, hourBranch)].join(" ");
      const chart = baziChart(born(year, month, 15, hour, { gender: year % 2 === 0 ? "female" : "male" }), now);
      assert.equal(line(chart, "四柱：").slice(3), expected, `${year}-${month}-15 ${hour}:00`);
      longest = Math.max(longest, Array.from(chart).length);
    }
  }
  assert.ok(longest > 500 && longest < 1200, `the longest chart is ${longest} characters`);
  // The ends of what is taken: the calendar library answers for them too.
  assert.match(baziChart(born(2100, 12, 29, 23, { minute: 59, calendar: "lunar" }), now), /公历 2101-01-28 23:59/);
  assert.match(baziChart(born(2100, 12, 31, 23, { minute: 59 }), now), /^四柱：庚申 /m);
});

it("says what is wrong with the arguments instead of charting a guess", () => {
  const refused = (args: unknown) => { const text = baziChart(args, now); assert.ok(text.startsWith("排不了盘："), text); return text.slice(5); };
  for (const nothing of [null, undefined, "1998-03-05", [1998, 3, 5]]) assert.equal(refused(nothing), "参数要是一个 JSON 对象。");
  for (const year of [undefined, null, "1998", 1998.5, 1899, 2101]) assert.equal(refused({ ...born(1998, 3, 5), year }), "year（出生年）要是 1900 到 2100 之间的整数。");
  for (const month of [undefined, 0, 13, "3"]) assert.equal(refused({ ...born(1998, 3, 5), month }), "month（出生月）要是 1 到 12 的整数。");
  for (const day of [undefined, 0, 32, 5.5]) assert.equal(refused({ ...born(1998, 3, 5), day }), "day（出生日）要是 1 到 31 的整数。");
  for (const hour of [24, -1, 8.5, "8"]) assert.equal(refused(born(1998, 3, 5, undefined, { hour })), "hour（出生的小时）要是 0 到 23 的整数；不知道出生时间就不要填。");
  for (const minute of [60, -1, "30"]) assert.equal(refused(born(1998, 3, 5, 8, { minute })), "minute（出生的分钟）要是 0 到 59 的整数。");
  for (const calendar of ["农历", "LUNAR", 1]) assert.equal(refused(born(1998, 3, 5, 8, { calendar })), "calendar 只能是 solar（公历）或 lunar（农历）。");
  for (const leapMonth of ["true", 1]) assert.equal(refused(born(1998, 3, 5, 8, { calendar: "lunar", leapMonth })), "leapMonth 只能是 true 或 false。");
  for (const gender of [undefined, null, "女", "FEMALE"]) assert.equal(refused(born(1998, 3, 5, 8, { gender })), "gender（性别）要填 male 或 female：大运顺行还是逆行由性别定，先向主人问清楚。");
  // A date that does not exist, in either calendar.
  assert.equal(refused(born(2023, 2, 29, 8)), "公历 2023 年 2 月没有 29 日。");
  assert.equal(refused(born(1900, 2, 29, 8)), "公历 1900 年 2 月没有 29 日。");
  assert.equal(refused(born(1998, 4, 31)), "公历 1998 年 4 月没有 31 日。");
  assert.ok(!baziChart(born(2024, 2, 29, 8), now).startsWith("排不了盘"));
  assert.equal(refused(born(1998, 3, 5, 8, { leapMonth: true })), "公历没有闰月。农历闰月出生的，calendar 要填 lunar。");
  assert.equal(refused(born(2023, 3, 1, 8, { calendar: "lunar", leapMonth: true })), "农历 2023 年没有闰 3 月（这一年闰的是 2 月）。");
  assert.equal(refused(born(2024, 3, 1, 8, { calendar: "lunar", leapMonth: true })), "农历 2024 年没有闰 3 月（这一年没有闰月）。");
  assert.equal(refused(born(2023, 2, 30, 8, { calendar: "lunar", leapMonth: true })), "农历 2023 年闰 2 月只有 29 天。");
  assert.equal(refused(born(2100, 12, 30, 8, { calendar: "lunar" })), "农历 2100 年 12 月只有 29 天。");
  // What may be left out may also be null; a minute without an hour means nothing and is not held against the call.
  assert.equal(pillars(born(1998, 3, 5, 8, { minute: null, calendar: null, leapMonth: null })), "戊寅 甲寅 辛亥 壬辰");
  assert.equal(pillars(born(1998, 3, 5, undefined, { minute: 30 })), "戊寅 甲寅 辛亥（时柱不详）");
  assert.deepEqual([BAZI_TOOL.name, (BAZI_TOOL.parameters as { required: string[] }).required], ["bazi_chart", ["year", "month", "day", "gender"]]);
});

// ---------- the built-in toolbox, and a platform model that uses it ----------

const companion = "00000000-0000-0000-0000-0000000002a1";
type Line = ChatClaim["history"][number];
const said = (body: string | null, companionId: string | null = null): Line => ({ companionId, body, action: null, mentions: [], sentAt: "2026-11-28T08:00:00Z" });
const turn = (history: Line[], overrides: Partial<ChatClaim> = {}): ChatClaim => ({
  chatId: "chat", replyId: "reply", claimId: "claim", replyTo: "OWNER", optional: false, direct: true,
  companion: { companionId: companion, displayName: "小光", identity: {}, settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } },
  members: [{ companionId: companion, displayName: "小光" }], history, ...overrides,
});
const skill: SkillNote = { title: "八字排盘", body: "主人想看八字时，调用排盘工具 bazi_chart，只根据工具返回的内容来讲。", tool: "bazi" };
const asking = '{"year":1998,"month":3,"day":5,"hour":8,"gender":"female"}';

it("offers a built-in tool while a skill carries it and the talk is about it", async () => {
  const about = (history: Line[], skills: SkillNote[] = [skill]) => builtinTools(skills, { history })?.specs.map(spec => spec.name);
  assert.deepEqual(about([said("帮我排个八字")]), ["bazi_chart"]);
  assert.deepEqual(about([said("帮我排个八字")], [{ title: "睡前故事", body: "讲故事" }, skill, { ...skill, title: "又一个" }]), ["bazi_chart"], "declared once");
  assert.equal(about([said("今天吃什么")]), undefined, "the talk is about something else");
  assert.equal(about([said("帮我排个八字")], [{ title: "八字排盘", body: skill.body }]), undefined, "a skill of the same words that carries no tool");
  assert.equal(about([said("帮我排个八字")], [{ ...skill, tool: "tarot" }]), undefined, "a tool this server does not have");
  assert.equal(about([]), undefined);
  // Either side's words count, an action has none, and only the last eight messages are the talk.
  const filler = Array.from({ length: 7 }, (_, i) => said(i === 3 ? null : `第 ${i} 句`, i % 2 === 0 ? companion : null));
  assert.deepEqual(about([said("告诉我出生时间和性别，我来排盘", companion), ...filler]), ["bazi_chart"]);
  assert.equal(about([said("告诉我出生时间和性别，我来排盘", companion), ...filler, said("好")]), undefined);
  for (const words of ["给我算算命", "看看我的命盘", "今年流年怎么样", "我的生辰是这个"]) assert.deepEqual(about([said(words)]), ["bazi_chart"], words);

  let calls = 0;
  const box = builtinTools([skill], { history: [said("排盘")] }, () => { calls += 1; }, () => now)!;
  assert.match(await box.call("bazi_chart", asking, signal), /^八字排盘（[^]*四柱：戊寅 甲寅 辛亥 壬辰\n[^]*流年：今天是公历 2026-11-28/);
  assert.equal(await box.call("bazi_chart", "{not json", signal), "排不了盘：参数要是一个 JSON 对象。");
  assert.equal(await box.call("mcdonalds-cn__query-meals", "{}", signal), "没有这个工具。只能用这次给你的工具。");
  assert.deepEqual([calls, box.used], [2, { calls: 0, asked: false }], "each call is told; `used` counts tool servers only");
  // Without the stand-in clock it charts for today; whatever goes wrong inside is an answer, not an error.
  assert.match(await builtinTools([skill], { history: [said("排盘")] })!.call("bazi_chart", asking, signal), /四柱：戊寅 甲寅 辛亥 壬辰/);
  const broken = builtinTools([skill], { history: [said("排盘")] }, undefined, () => { throw new Error("no clock"); })!;
  assert.equal(await broken.call("bazi_chart", asking, signal), "这个工具现在用不了。请照实告诉主人，不要自己编结果。");

  // Joined with the Owner's tool servers: a built-in name is answered here, any other goes to the servers' box.
  const made: string[] = [];
  const servers: Toolbox = { specs: [{ name: "mcdonalds-cn__query-meals", description: "查菜单", parameters: { type: "object" } }], used: { calls: 3, asked: true },
    call: async name => { made.push(name); return "巨无霸 25 元"; } };
  const both = joinTools(box, servers)!;
  assert.deepEqual([both.specs.map(spec => spec.name), both.used], [["bazi_chart", "mcdonalds-cn__query-meals"], servers.used]);
  assert.match(await both.call("bazi_chart", asking, signal), /四柱：戊寅/);
  assert.deepEqual([await both.call("mcdonalds-cn__query-meals", "{}", signal), await both.call("nobody__knows", "{}", signal), made],
    ["巨无霸 25 元", "巨无霸 25 元", ["mcdonalds-cn__query-meals", "nobody__knows"]]);
  assert.deepEqual([joinTools(box, undefined), joinTools(undefined, servers), joinTools(undefined, undefined)], [box, servers, undefined]);
});

const file: CatalogFile = {
  defaultModel: "hands", decisionModel: null,
  providers: { other: { kind: "openai-compatible", baseUrl: "https://llm.example/v1", apiKeyEnv: "OTHER_KEY" } },
  models: [
    { id: "hands", name: "Hands", provider: "other", model: "other-tools", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true, options: { tools: true, webTools: "deepseek" } },
    { id: "plain", name: "Plain", provider: "other", model: "other-plain", tier: "STANDARD", inputPerMTok: 1, outputPerMTok: 1, enabled: true, options: { webTools: "deepseek" } },
  ],
};

/** A platform model over a scripted provider, and a port that books its calls and has the given skills on. */
function scripted(skills: unknown[]) {
  const requests: ModelRequest[] = [];
  const script: Partial<ModelResult>[] = [];
  const call: CallModel = async (_model, request) => {
    requests.push(request);
    return { text: "", inputTokens: 300, outputTokens: 10, refused: false, cutOff: false, ...(script.shift() ?? { text: "好的" }) };
  };
  const reserved: ChatReservation[] = [];
  const port = {
    reserve: async (input: ChatReservation) => { reserved.push(input); return { decision: "RESERVED", transactionId: `tx${reserved.length}` }; },
    settle: async () => undefined, memories: async () => ({ items: [] }), worldEntries: async () => ({ items: [] }), skillTexts: async () => skills,
    promptTexts: async () => ({}),
  } as unknown as ChatPort;
  return { platform: new PlatformChatModel(new ChatCatalog(file, { OTHER_KEY: "ok" }), call), port, requests, script, reserved };
}
const stored = { title: skill.title, body: skill.body, tool: "bazi" };
const wants = (name = "bazi_chart", args = asking): Partial<ModelResult> => ({ toolCalls: [{ id: `c-${name}`, name, arguments: args }] });

it("lets a platform model call the chart tool its skill carries, and explain what came back", async () => {
  const { platform, port, requests, script, reserved } = scripted([{ title: "睡前故事", body: "讲一个短故事" }, stored]);
  // The switch for tool servers is off for this turn (canUseTools is not set): the built-in tool does not ask it.
  const asked = turn([said("帮我看看八字，1998年3月5日早上8点，女"), said("好，我来排一下", companion), said("排好了吗")], { canBrowse: true });
  let told = 0;
  script.push(wants(), { text: "你是辛金日主，生在寅月" });
  assert.deepEqual(await platform.reply(asked, { port, signal, builtin: () => { told += 1; } }), { messages: ["你是辛金日主，生在寅月"] });
  assert.deepEqual(requests.map(request => [request.tools?.map(tool => tool.name), request.exchange?.length, request.web]),
    [[["bazi_chart"], 0, undefined], [["bazi_chart"], 1, undefined]], "declared, and then no web search with it");
  const round = requests[1]!.exchange![0]!;
  assert.deepEqual([round.calls, round.results.length], [[{ id: "c-bazi_chart", name: "bazi_chart", arguments: asking }], 1]);
  assert.match(round.results[0]!, /^八字排盘（[^]*四柱：戊寅 甲寅 辛亥 壬辰\n[^]*大运（逆行）[^]*说明：按所给的时间/, "the model's call is answered with the chart");
  assert.deepEqual([reserved.map(r => r.step), told], [[undefined, "tool:1"], 1], "its second answer is booked by its round; the call is told for the trace");
  // The skill's own words are the instruction: the rules for an Owner's tool servers (orders, confirm cards) are not told.
  assert.ok(requests[0]!.system.includes(skillLine(skill.title, skill.body)!) && !requests[0]!.system.includes("这一轮你有工具可以用"));
  assert.ok(reserved[1]!.inputTokens > reserved[0]!.inputTokens, "the chart is booked as input of the second answer");

  // The talk is about something else: no functions, and the web search is offered as before.
  requests.length = 0; reserved.length = 0;
  await platform.reply(turn([said("今天有什么新闻")], { canBrowse: true }), { port, signal });
  assert.deepEqual([requests.map(request => [request.tools, request.web !== undefined]), reserved.map(r => r.step)], [[[undefined, true]], [undefined]]);
  // A model that calls no functions answers without (its skill tells it to say it cannot chart).
  requests.length = 0;
  await platform.reply({ ...asked, companion: { ...asked.companion, settings: { ...asked.companion.settings, model: "plain" } } }, { port, signal });
  assert.deepEqual(requests.map(request => [request.tools, request.web !== undefined]), [[undefined, true]]);
  // A Companion without the skill, or with a skill of the same words that carries nothing.
  for (const skills of [[], [{ title: skill.title, body: skill.body }], [{ ...stored, tool: 7 }]]) {
    const without = scripted(skills);
    await without.platform.reply(asked, { port: without.port, signal });
    assert.deepEqual(without.requests.map(request => request.tools), [undefined]);
  }
});

it("declares the built-in tool next to the tools of an Owner's servers, and sends each call where it belongs", async () => {
  const { platform, port, requests, script, reserved } = scripted([stored]);
  const made: string[] = [];
  const servers: Toolbox = { specs: [{ name: "mcdonalds-cn__query-meals", description: "（麦当劳）查菜单", parameters: { type: "object" } }], used: { calls: 0, asked: false },
    call: async (name, args) => { made.push(`${name} ${args}`); return "工具返回：巨无霸 25 元"; } };
  script.push({ toolCalls: [...wants().toolCalls!, ...wants("mcdonalds-cn__query-meals", '{"store":"S1"}').toolCalls!] }, { text: "排好了，顺便看了菜单" });
  let told = 0;
  assert.deepEqual(await platform.reply(turn([said("排个八字，再看看麦当劳有什么")], { canUseTools: true }), { port, signal, tools: servers, builtin: () => { told += 1; } }),
    { messages: ["排好了，顺便看了菜单"] });
  assert.deepEqual(requests[0]!.tools?.map(tool => tool.name), ["bazi_chart", "mcdonalds-cn__query-meals"]);
  const results = requests[1]!.exchange![0]!.results;
  assert.deepEqual([results.length, results[0]!.startsWith("八字排盘（"), results[1], made, told, reserved.map(r => r.step)],
    [2, true, "工具返回：巨无霸 25 元", ['mcdonalds-cn__query-meals {"store":"S1"}'], 1, [undefined, "tool:1"]]);
  assert.match(requests[0]!.system, /这一轮你有工具可以用[^]*主人点了确认才执行/, "with tool servers, their rules are told");
  // Only the servers' tools while the talk is not about a chart.
  requests.length = 0;
  await platform.reply(turn([said("看看麦当劳有什么")], { canUseTools: true }), { port, signal, tools: servers });
  assert.deepEqual(requests[0]!.tools?.map(tool => tool.name), ["mcdonalds-cn__query-meals"]);
});

it("notes the built-in calls of a turn in its trace", async () => {
  const run = async (history: Line[], ...answers: Partial<ModelResult>[]) => {
    const { platform, port, script } = scripted([stored]);
    script.push(...answers);
    const queue = [turn(history)]; const traces: ReplyTrace[] = [];
    const whole = { ...port, claim: async () => queue.shift() ?? null, finish: async () => true, memoryBegin: async () => ({ status: "OFF" }) } as unknown as ChatPort;
    assert.equal(await new ChatReplies(platform, undefined, undefined, undefined, trace => traces.push(trace as ReplyTrace)).drain("chat", whole), 1);
    return traces[0]!;
  };
  const charted = await run([said("帮我排个八字")], wants(), wants("bazi_chart", "{}"), { text: "排好了" });
  assert.deepEqual([charted.outcome, charted.builtin, "tools" in charted], ["SENT", 2, false], "two calls, one of them refused for its arguments; no tool server was used");
  assert.equal("builtin" in await run([said("你好")]), false);
});
