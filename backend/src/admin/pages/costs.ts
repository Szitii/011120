/** 花费: a month, a year, and the fixed costs. */
import { flyMonthCents, type Hosts } from "../fly.ts";
import type { VendorStatus } from "../vendors.ts";
import type { Models } from "./models.ts";
import { Safe, html, time, money, usd, count, mb } from "./html.ts";
import { page, panel, edit, bar, meter, percent, hidden, act, toggle, ownerLink } from "./shell.ts";
import { INK, lineChart, spark, daysOf, fromFirst, compact } from "./charts.ts";
import { VENDOR_NAMES, billingLink, balanceText, vendorColor, vendorName } from "./companies.ts";

export interface Spend {
  from: string; to: string;
  totals: { currency: string; calls: number; costMinor: number }[];
  byDay: { day: string; provider: string; model: string; currency: string; calls: number; failed: number;
    inputTokens: number; outputTokens: number; costMinor: number;
    /** Input the company read from its cache, and the input of the calls it is known for (since 0.11.0). */
    cachedTokens?: number; cacheKnownTokens?: number }[];
  byCompanion: { companionId: string; ownerId: string; displayName: string | null; currency: string; calls: number; costMinor: number }[];
}
/** One month of everything the platform paid for (companion_admin.costs, migration 0058). Money in USD cents. */
export interface Costs {
  month: string; from: string; to: string;
  totals: { modelCents: number; hearCents: number; speakPoints: number; speakOverCents: number; fixedCents: number };
  prices: { planPoints: number; speakCentsPerMillion: number; hearCentsPerHour: number; updatedAt: string };
  fixed: { item: string; cents: number; note: string | null; updatedAt: string }[];
  days: { day: string; modelCents: number; modelCalls: number; hearSeconds: number; hears: number; hearCents: number;
    speakPoints: number; speaks: number }[];
  models: Spend;
}

/** The months of a year from the first one anything was used in (fixed bills alone do not count: they are filled in for every month). */
export const usedMonths = (months: readonly Costs[]) => fromFirst(months, c => c.days.length > 0 || c.models.byDay.length > 0);

/** Which company a fixed bill belongs to, from its name ("Fly 服务器" → fly), or other. */
export function billVendor(item: string): string {
  const lower = item.toLowerCase();
  return Object.keys(VENDOR_NAMES).find(k => lower.includes(k) || lower.includes(VENDOR_NAMES[k]!.toLowerCase())) ?? "other";
}

export interface ModelMonth {
  provider: string; model: string; currency: string; calls: number; failed: number; inputTokens: number; outputTokens: number;
  cachedTokens: number; cacheKnownTokens: number; costMinor: number; perDay: Map<string, number>;
}
export interface Vendor {
  key: string; name: string; cents: number; usageCents: number; fixedCents: number;
  lines: { label: string; cents: number; fixed: boolean; note: string | null }[];
  models: ModelMonth[]; perDay: Map<string, number>;
}
const addTo = (map: Map<string, number>, key: string, n: number) => map.set(key, (map.get(key) ?? 0) + n);

/** What each day's speech cost beyond the plan, in USD cents: the days add up to totals.speakOverCents. */
export function speakOverByDay(c: Costs): Map<string, number> {
  const over = (points: number) => Math.max(0, points - c.prices.planPoints), days = new Map<string, number>();
  let sum = 0;
  for (const d of [...c.days].sort((a, b) => a.day < b.day ? -1 : 1)) {
    const cents = (over(sum + d.speakPoints) - over(sum)) / 1_000_000 * c.prices.speakCentsPerMillion;
    sum += d.speakPoints;
    if (cents > 0) days.set(d.day, cents);
  }
  return days;
}

/** One month's money per company, biggest first. MiniMax, Supabase and Fly are always there. Money in USD cents. */
export function vendorsOf(c: Costs): Vendor[] {
  const all = new Map<string, Vendor>();
  const of = (key: string): Vendor => {
    if (!all.has(key)) all.set(key, { key, name: vendorName(key), cents: 0, usageCents: 0, fixedCents: 0, lines: [], models: [], perDay: new Map() });
    return all.get(key)!;
  };
  for (const key of ["minimax", "supabase", "fly"]) of(key);
  const models = new Map<string, ModelMonth>();
  for (const d of c.models.byDay) {
    const key = `${d.provider}/${d.model} ${d.currency}`;
    const m = models.get(key) ?? { provider: d.provider, model: d.model, currency: d.currency, calls: 0, failed: 0, inputTokens: 0,
      outputTokens: 0, cachedTokens: 0, cacheKnownTokens: 0, costMinor: 0, perDay: new Map<string, number>() };
    m.calls += d.calls; m.failed += d.failed; m.inputTokens += d.inputTokens; m.outputTokens += d.outputTokens; m.costMinor += d.costMinor;
    m.cachedTokens += d.cachedTokens ?? 0; m.cacheKnownTokens += d.cacheKnownTokens ?? 0;
    addTo(m.perDay, d.day, d.costMinor);
    models.set(key, m);
  }
  for (const m of [...models.values()].sort((a, b) => b.costMinor - a.costMinor)) {
    const v = of(m.provider);
    v.models.push(m);
    if (m.currency !== "USD") continue;
    v.usageCents += m.costMinor;
    for (const [day, cents] of m.perDay) addTo(v.perDay, day, cents);
  }
  for (const v of all.values()) if (v.models.length > 0) v.lines.push({ label: "AI 模型(按用量)", cents: v.usageCents, fixed: false, note: null });
  const minimax = of("minimax");
  minimax.lines.push({ label: "语音转文字(按时长)", cents: c.totals.hearCents, fixed: false, note: null },
    { label: "文字转语音 · 超出包月", cents: c.totals.speakOverCents, fixed: false, note: null });
  minimax.usageCents += c.totals.hearCents + c.totals.speakOverCents;
  for (const d of c.days) if (d.hearCents > 0) addTo(minimax.perDay, d.day, d.hearCents);
  for (const [day, cents] of speakOverByDay(c)) addTo(minimax.perDay, day, cents);
  for (const f of c.fixed) {
    const v = of(billVendor(f.item));
    v.lines.push({ label: f.item, cents: f.cents, fixed: true, note: f.note });
    v.fixedCents += f.cents;
  }
  for (const v of all.values()) v.cents = v.usageCents + v.fixedCents;
  return [...all.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
}

// ---------- 花费 ----------

/** Month or year, and the export of what is shown. */
/** The App's first month: nothing was used before it, so there is no month before it to pick. */
const FIRST_MONTH = "2026-11";
/** ← last month · next month →, only between the first month and this one. */
export function monthNav(path: string, month: string, now: Date): Safe {
  const shift = (n: number) => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
  const prev = shift(-1), next = shift(1), hasPrev = month > FIRST_MONTH, hasNext = next <= now.toISOString().slice(0, 7);
  return !hasPrev && !hasNext ? html`` : html`<span class="seg">${hasPrev ? html`<a class="btn" href="${path}?month=${prev}">← ${prev}</a>` : ""}${
    hasNext ? html`<a class="btn" href="${path}?month=${next}">${next} →</a>` : ""}</span>`;
}
const costsTabs = (year: boolean, month: string) => html`<span class="seg"><a class="btn ${year ? "" : "on"}" href="/costs?month=${month}">按月</a><a class="btn ${
  year ? "on" : ""}" href="/costs?year=${month.slice(0, 4)}">按年</a></span>`;

/** The Fly estimate under its card: a month at today's machine sizes, from Fly's list prices. Not in any total. */
export const FLY_ESTIMATE_NOTE = "按现在的机器配置和 Fly 单价算,不含流量和免费额度;以 Fly 账单为准。";
function flyEstimate(h: Hosts): Safe {
  return h.ok ? html`<div class="sub"><div>估算:按现在的配置,一整月约 <b>${usd(flyMonthCents(h))}</b> <span class="tag">估算</span></div>
<div class="muted">${FLY_ESTIMATE_NOTE}不计入总花费。</div></div>` : html`<div class="sub muted">估算不出:${h.why}</div>`;
}

function vendorCard(v: Vendor, total: number, c: Costs, days: readonly string[], fly: Hosts | null, status: VendorStatus | undefined): Safe {
  const p = c.prices, used = p.planPoints > 0 ? c.totals.speakPoints / p.planPoints : 0;
  return html`<div class="card vendor"><div class="vhead"><span><i style="background:${vendorColor(v.key)}"></i><b>${v.name}</b></span>
<span class="muted">占 ${percent(v.cents, total)}</span></div><div class="big">${usd(v.cents)}</div>
${v.lines.length === 0 ? html`<p class="muted">这个月没有花费。${v.key === "supabase" ? "免费版没有月费。" : html`有月费的话,去 <a href="/costs/settings">费用设置</a> 里填。`}</p>`
    : html`<table class="lines">${v.lines.map(l => html`<tr><td>${l.label}${l.fixed ? html` <span class="tag">固定月费</span>` : ""}${
      l.note ? html` <span class="muted">${l.note}</span>` : ""}</td><td class="num">${usd(l.cents)}</td></tr>`)}</table>`}
${v.key === "minimax" ? html`<div class="sub"><div>语音包月点数:已用 ${count(c.totals.speakPoints)} / ${count(p.planPoints)}(${Math.round(used * 100)}%)</div>${meter(used)}
${used > 0.8 ? html`<div class="muted">${used > 1 ? "已经超出包月,超出部分按量收费。" : "快用完了,用完后按量收费。"}</div>` : ""}</div>` : ""}
${v.models.map(m => html`<div class="sub model"><div class="mhead"><b>${m.model}</b><b>${m.currency === "USD" ? usd(m.costMinor) : money(m.costMinor, m.currency)}</b></div>
${spark(days.map(d => m.perDay.get(d) ?? 0), vendorColor(v.key))}
<div class="muted">调用 ${count(m.calls)} 次${m.failed > 0 ? ` · 未成功 ${count(m.failed)}` : ""} · 输入 ${compact(m.inputTokens)} token · 输出 ${compact(m.outputTokens)} token</div>
${m.cacheKnownTokens > 0 ? html`<div class="muted">输入里 ${percent(m.cachedTokens, m.cacheKnownTokens)} 命中厂商的缓存(这部分便宜得多)</div>` : ""}</div>`)}
${status?.balance ? html`<div class="sub">${v.name} 账户余额:${balanceText(status.balance)}</div>` : ""}
${v.key === "fly" && fly !== null ? flyEstimate(fly) : ""}
<p class="muted links">${billingLink(v.key)}${v.key === "supabase" || v.key === "fly" ? html`<a href="/system">${v.key === "supabase" ? "数据库" : "主机"}状态 →</a>` : ""}</p></div>`;
}

/**
 * Everything the platform paid for in one month: the total and today first, then a chart, then each company.
 * `cap` is today's platform spend and its ceiling, shown (and changed) only for the running month.
 * `fly` is the servers as they are now, for an estimate under Fly's card; `statuses`, what each model company says is left
 * (both for the running month only).
 */
/** companion_admin.cost_checks (migration 0094): storage now, the Owners that cost most this month, wallets against their history. */
export interface CostChecks {
  storage: { files: number; bytes: number };
  byOwner: { ownerId: string; displayName: string | null; modelCents: number; modelCalls: number; hearSeconds: number; speakPoints: number; cents: number }[];
  wallets: { checked: number; mismatched: { ownerId: string; freeCredits: number; paidCredits: number; owedCredits: number; ledgerFree: number; ledgerPaid: number; ledgerOwed: number }[] };
}
/** Supabase's free plan: what the database and Storage may hold (another plan: ADMIN_DATABASE_LIMIT_MB, ADMIN_STORAGE_LIMIT_MB). */
export const FREE_DATABASE_MB = 500, FREE_STORAGE_MB = 1024;

/** Warnings (voice past 80 % of its plan, storage past 80 % of `storageMb`; null: how much there is room for is not known), the wallet check, and the Owners that cost most. */
function checksPanel(c: Costs, k: CostChecks, storageMb: number | null): Safe {
  const voiceShare = c.prices.planPoints > 0 ? c.totals.speakPoints / c.prices.planPoints : 0;
  const storageShare = storageMb === null ? 0 : k.storage.bytes / (storageMb * 1024 * 1024);
  const warn = (share: number) => share >= 1 ? "bad" : share >= 0.8 ? "warn" : "";
  return html`${panel("预警与对账", html`<div class="cards">
<div class="card ${warn(voiceShare)}"><div class="muted">语音合成(本月)</div><div class="mid">${percent(c.totals.speakPoints, c.prices.planPoints)}</div>
${meter(voiceShare)}<div class="muted">套餐 ${count(c.prices.planPoints)} 点,已用 ${count(c.totals.speakPoints)} 点${voiceShare >= 1 ? html`,超出部分按量计费约 ${usd(c.totals.speakOverCents)}` : voiceShare >= 0.8 ? ",快用完了" : ""}</div></div>
<div class="card ${warn(storageShare)}"><div class="muted">图片存储(现在)</div><div class="mid">${mb(k.storage.bytes)}</div>
${storageMb === null ? "" : meter(storageShare)}<div class="muted">${storageMb === null ? "" : storageMb === FREE_STORAGE_MB ? "免费版上限 1 GB · " : `上限 ${count(storageMb)} MB · `}${count(k.storage.files)} 个文件${storageShare >= 0.8 ? ",快满了" : ""}</div></div>
<div class="card ${k.wallets.mismatched.length > 0 ? "bad" : ""}"><div class="muted">积分对账(现在)</div>
<div class="mid">${k.wallets.mismatched.length === 0 ? "一致" : `${k.wallets.mismatched.length} 个不一致`}</div>
<div class="muted">查了 ${count(k.wallets.checked)} 个钱包:余额应等于流水之和</div></div></div>
${k.wallets.mismatched.length === 0 ? "" : html`<div class="scroll"><table><tr><th>主人</th><th class="num">赠送(余额/流水)</th><th class="num">购买(余额/流水)</th><th class="num">欠(余额/流水)</th></tr>${
    k.wallets.mismatched.map(w => html`<tr><td>${ownerLink(w.ownerId, null)}</td><td class="num">${count(w.freeCredits)} / ${count(w.ledgerFree)}</td>
<td class="num">${count(w.paidCredits)} / ${count(w.ledgerPaid)}</td><td class="num">${count(w.owedCredits)} / ${count(w.ledgerOwed)}</td></tr>`)}</table></div>`}`)}
${k.byOwner.length === 0 ? "" : panel("按主人:花费最多的主人(前 20)", html`<div class="scroll"><table><tr><th>主人</th><th class="num">模型调用</th>
<th class="num">模型花费</th><th class="num">语音识别</th><th class="num">语音合成</th><th class="num">估算合计</th></tr>${k.byOwner.map(o => html`
<tr><td>${ownerLink(o.ownerId, o.displayName)}</td><td class="num">${count(o.modelCalls)}</td><td class="num">${usd(o.modelCents)}</td>
<td class="num">${count(o.hearSeconds)} 秒</td><td class="num">${count(o.speakPoints)} 点</td><td class="num">${usd(o.cents)}</td></tr>`)}</table></div>
<p class="muted">估算合计 = 模型花费 + 语音识别按时长 + 语音合成按点数单价(套餐内的点数也按单价算,用来比较谁用得多)。</p>`)}`;
}

export function costsPage(now: Date, c: Costs, cap: Models["cap"] | null, done: boolean, fly: Hosts | null = null,
  statuses: readonly VendorStatus[] = [], checks?: CostChecks, storageMb: number | null = FREE_STORAGE_MB): string {
  const t = c.totals, self = `/costs?month=${c.month}`;
  const used = new Set([...c.days.map(d => d.day), ...c.models.byDay.map(d => d.day)]);
  const vendors = vendorsOf(c), days = fromFirst(daysOf(c.from, c.to, now), d => used.has(d));
  const usage = t.modelCents + t.hearCents + t.speakOverCents, total = usage + t.fixedCents;
  const thisMonth = c.month === now.toISOString().slice(0, 7);
  const capShare = cap !== null && cap.dailyCostMinor > 0 ? cap.spentTodayMinor / cap.dailyCostMinor : 0;
  const daily = vendors.filter(v => v.perDay.size > 0).map(v => ({ name: v.name, color: vendorColor(v.key), values: days.map(d => v.perDay.get(d) ?? 0) }));
  const series = daily.length > 1 ? [{ name: "合计", color: INK, values: days.map((_, i) => daily.reduce((n, s) => n + s.values[i]!, 0)) }, ...daily] : daily;
  const m = c.models;
  const tools = html`${costsTabs(false, c.month)}${monthNav("/costs", c.month, now)}
<a class="btn" href="/costs/export.xlsx?month=${c.month}">导出 xlsx</a>`;
  // A past month with no use at all is before the App started: nothing was paid, not even the fixed bills.
  if (!thisMonth && usedMonths([c]).length === 0) {
    return page(`花费 · ${c.month}`, "/costs", html`<p class="empty">${c.month} 还没有任何用量,也不算固定月费。</p>`, done, bar(tools));
  }
  return page(`花费 · ${c.month}`, "/costs", html`
<div class="card total spend"><div><div class="muted">${thisMonth ? "本月到今天" : "这个月"}总花费</div><div class="big">${usd(total)}</div>
<div class="muted">按用量 ${usd(usage)} + 固定月费 ${usd(t.fixedCents)}</div></div>
${cap === null ? "" : html`<div class="today ${cap.enabled && capShare > 1 ? "over" : cap.enabled && capShare > 0.8 ? "near" : ""}">
<div class="muted">其中今天(UTC)平台模型和语音</div><div class="mid">${money(cap.spentTodayMinor, cap.currency)}${cap.enabled ? html` <span class="muted">/ 上限 ${money(cap.dailyCostMinor, cap.currency)}</span>` : ""}</div>
${cap.enabled ? meter(capShare) : ""}
<div>${toggle("/costs/cap", cap.enabled, "每天花费上限", self, hidden("dollars", ((cap.dailyCostMinor > 0 ? cap.dailyCostMinor : 500) / 100).toString()),
    cap.enabled ? "每天上限开着" : `每天上限关着${cap.dailyCostMinor > 0 ? "" : ",打开时是每天 5 美元"}`)}</div>
${edit("改上限", html`${act("/costs/cap", "保存", self, html`${hidden("enabled", cap.enabled ? "on" : "off")}
<label>每天(美元)<input name="dollars" required inputmode="decimal" size="6" value="${(cap.dailyCostMinor / 100).toString()}"></label>`)}
<p class="muted">算平台模型的调用和语音(按“费用设置”里的单价,套餐里的点数也算钱),不含存储、流量和固定月费。到 90% 先停语音、日记和自动发帖,家机只打字;到了上限,平台模型当天不再回复,不扣主人额度。</p>`)}</div>`}
</div>
${panel("每天按用量的花费", html`${series.length === 0 ? html`<p class="muted">这个月还没有按用量的花费。</p>` : lineChart(days, series, usd, d => d.slice(5))}
<p class="muted">固定月费不在图里。家机说话的钱从包月点数用完那天起才有。</p>`)}
<h2>按厂商</h2>
<div class="vendors">${vendors.map(v => vendorCard(v, total, c, days, fly, statuses.find(s => s.key === v.key)))}</div>
${checks === undefined ? "" : checksPanel(c, checks, storageMb)}
${m.byCompanion.length === 0 ? "" : panel("AI 模型:花费最多的家机(前 20)", html`<div class="scroll"><table><tr><th>家机</th><th class="num">调用</th><th class="num">花费</th></tr>${
    m.byCompanion.map(x => html`
<tr><td>${ownerLink(x.ownerId, x.displayName)}</td><td class="num">${x.calls}</td><td class="num">${x.currency === "USD" ? usd(x.costMinor) : money(x.costMinor, x.currency)}</td></tr>`)}</table></div>`)}
<p class="muted">按 UTC 日期。主人自带 Key 和自己的 Agent 不花平台的钱,不在这里。固定月费和语音单价在 <a href="/costs/settings">费用设置</a> 里改。</p>`, done, bar(tools));
}

/** A year of months (oldest first), each company's share, like a ledger. */
export function costsYearPage(now: Date, year: string, months: readonly Costs[]): string {
  const rows = usedMonths(months).map(c => ({ c, vendors: vendorsOf(c) }));
  const keys = [...new Set(rows.flatMap(r => r.vendors.filter(v => v.cents > 0).map(v => v.key)))];
  const cents = (r: (typeof rows)[number], key: string) => r.vendors.find(v => v.key === key)?.cents ?? 0;
  const sum = (r: (typeof rows)[number]) => r.vendors.reduce((n, v) => n + v.cents, 0);
  const total = rows.reduce((n, r) => n + sum(r), 0);
  const series = [...(keys.length > 1 ? [{ name: "合计", color: INK, values: rows.map(sum) }] : []),
    ...keys.map(k => ({ name: vendorName(k), color: k === "supabase" || k === "fly" || k === "other" ? "#9ca3af" : vendorColor(k), values: rows.map(r => cents(r, k)) }))];
  const y = Number(year);
  const tools = html`${costsTabs(true, `${year}-${months.at(-1)?.month.slice(5) ?? "01"}`)}
<span class="seg">${rows.length > 0 && rows.length === months.length ? html`<a class="btn" href="/costs?year=${y - 1}">← ${y - 1}</a>` : ""}${y < now.getUTCFullYear() ? html`<a class="btn" href="/costs?year=${y + 1}">${y + 1} →</a>` : ""}</span>
<a class="btn" href="/costs/export.xlsx?year=${year}">导出 xlsx</a>`;
  return page(`花费 · ${year} 年`, "/costs", html`
<div class="cards hero"><div class="card total"><div class="muted">${year} 年${y === now.getUTCFullYear() ? "到今天" : ""}总花费</div><div class="big">${usd(total)}</div>
<div class="muted">${rows.length} 个月 · 平均每月 ${usd(rows.length > 0 ? total / rows.length : 0)}</div></div></div>
${rows.length === 0 ? html`<p class="muted">${year} 年还没有任何用量。</p>` : html`${panel("每月花费(含固定月费)", lineChart(rows.map(r => r.c.month), series.length > 8 ? series.slice(0, 8) : series, usd, d => `${Number(d.slice(5))}月`))}
${panel("账本", html`<div class="scroll"><table><tr><th>月份</th>${keys.map(k => html`<th class="num">${vendorName(k)}</th>`)}<th class="num">合计</th></tr>
${[...rows].reverse().map(r => html`<tr><td><a href="/costs?month=${r.c.month}">${r.c.month}</a></td>${keys.map(k => html`<td class="num">${usd(cents(r, k))}</td>`)}
<td class="num"><b>${usd(sum(r))}</b></td></tr>`)}
<tr><td><b>全年</b></td>${keys.map(k => html`<td class="num"><b>${usd(rows.reduce((n, r) => n + cents(r, k), 0))}</b></td>`)}<td class="num"><b>${usd(total)}</b></td></tr></table></div>
<p class="muted">点月份看明细。固定月费按现在填的数算,改了以后以前的月份也跟着变。</p>`)}`}`, false, bar(tools));
}

/** The numbers the costs page is worked out from: fixed monthly bills and voice prices. */
export function costSettingsPage(zone: string, c: Costs, done: boolean): string {
  const p = c.prices, back = "/costs/settings";
  return page("费用设置", "/costs", html`<p><a href="/costs">← 回到花费</a></p>
${panel("固定月费", html`${c.fixed.length === 0 ? html`<p class="muted">还没有填。</p>` : html`<div class="scroll"><table>
<tr><th>项目</th><th>归到</th><th class="num">每月</th><th>备注</th><th>更新时间</th></tr>${c.fixed.map(f => html`
<tr><td>${f.item}</td><td>${vendorName(billVendor(f.item))}</td><td class="num">${usd(f.cents)}</td><td>${f.note}</td><td>${time(zone, f.updatedAt)}</td></tr>`)}</table></div>`}
${act("/costs/fixed", "保存", back, html`<input name="item" required maxlength="60" placeholder="项目,如 Fly 服务器" list="fixed-items">
<datalist id="fixed-items">${c.fixed.map(f => html`<option value="${f.item}">`)}</datalist>
<label>每月(美元)<input name="dollars" required inputmode="decimal" size="8" placeholder="0.00"></label>
<input name="note" maxlength="200" placeholder="备注(可不填)">`)}
<p class="muted">项目名里带上厂商名(Fly、Supabase、MiniMax……),花费页就把它归到那家下面;都不带的归到“其他”。
同名项目会被改成新金额;金额填 <b>删除</b> 就删掉这一项。</p>`)}
${panel("语音单价", html`
<p>包月每月 ${count(p.planPoints)} 点;超出后每百万字符 ${usd(p.speakCentsPerMillion)};语音转文字每小时 ${usd(p.hearCentsPerHour)}。
<span class="muted">更新于 ${time(zone, p.updatedAt)}</span></p>
${act("/costs/prices", "修改单价", back, html`<label>包月点数 <input name="points" type="number" min="0" required value="${p.planPoints}"></label>
<label>超出后每百万字符(美元)<input name="speak" required inputmode="decimal" size="8" value="${(p.speakCentsPerMillion / 100).toString()}"></label>
<label>转文字每小时(美元)<input name="hear" required inputmode="decimal" size="8" value="${(p.hearCentsPerHour / 100).toString()}"></label>`)}`)}`, done);
}
