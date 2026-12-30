/** 系统: the machines, the database and the push service. */
import { machineCents, volumeCents, type Hosts } from "../fly.ts";
import { Safe, html, word, time, usd, count, mb } from "./html.ts";
import { page, panel, meter, percent } from "./shell.ts";
import { billingLink } from "./companies.ts";
import { FLY_ESTIMATE_NOTE, FREE_DATABASE_MB } from "./costs.ts";

/** companion_admin.system (migration 0059). */
export interface SystemInfo {
  databaseBytes: number; connections: number; maxConnections: number; startedAt: string; version: string;
  /** Since migration 0156: the connections of the API server's own login. */
  apiConnections?: number;
  tables: { name: string; bytes: number; rows: number | null }[];
}
/** What Supabase's session pooler gives one login: the API server answers 503 when these are used up, long before the database has none left. */
const LOGIN_CONNECTIONS = 15;
const MACHINE_STATE: Readonly<Record<string, string>> = { started: "运行中", stopped: "已停止", suspended: "已休眠", starting: "正在启动",
  stopping: "正在停止", replacing: "正在更新", destroyed: "已删除", failed: "失败" };

/** What became of the notifications of the last 7 days, as companion_admin.push_results() counts them (migration 0148). */
export interface PushResults {
  readonly on: boolean; readonly phones: number; readonly waiting: number;
  readonly results: readonly { readonly platform: string; readonly stage: string; readonly result: string; readonly n: number }[];
}
/** Expo's words for what went wrong with a notification. */
const PUSH_FAULTS: Readonly<Record<string, string>> = {
  DeviceNotRegistered: "这台手机收不到了(卸载了 App,或者关掉了通知),已经不再发给它",
  MessageTooBig: "内容太长", MessageRateExceeded: "短时间内发给同一台手机太多",
  MismatchSenderId: "安卓的推送凭证不对,要前端重新配置", InvalidCredentials: "推送凭证不对或过期了,要前端重新配置",
  InvalidProviderToken: "苹果的推送凭证不对,要前端重新配置", "unknown reason": "没说原因",
};

function pushPanel(p: PushResults): Safe {
  const sum = (stage: string, result: string) => p.results.filter(r => r.stage === stage && r.result === result).reduce((all, r) => all + r.n, 0);
  const faults = new Map<string, number>();
  for (const r of p.results) if (r.result !== "OK" && r.result !== "NONE") faults.set(r.result, (faults.get(r.result) ?? 0) + r.n);
  const taken = sum("SEND", "OK"), delivered = sum("RECEIPT", "OK");
  const late = p.results.filter(r => r.stage === "RECEIPT" && r.result !== "OK" && r.result !== "NONE").reduce((all, r) => all + r.n, 0);
  return panel("系统推送(最近 7 天)", html`<p>开关现在${p.on ? "开着" : "关着"},登记过的手机 ${count(p.phones)} 台。</p>${p.results.length === 0 ? html`<p class="muted">这 7 天没有发过推送。</p>`
    : html`<div class="scroll"><table><tr><th>结果</th><th class="num">条数</th></tr>
<tr><td>交给推送服务(Expo)了</td><td class="num">${count(taken)}</td></tr>
<tr><td>苹果或谷歌收下了</td><td class="num">${count(delivered)}</td></tr>
<tr><td>还在等回执(要等约 15 分钟)</td><td class="num">${count(p.waiting)}</td></tr>
<tr><td>没有等到回执</td><td class="num">${count(Math.max(0, taken - delivered - late - p.waiting))}</td></tr>
${[...faults].map(([fault, n]) => html`<tr><td>没发成:${PUSH_FAULTS[fault] ?? fault}</td><td class="num">${count(n)}</td></tr>`)}</table></div>`}
<p class="muted">“收下了”不等于用户看到了:手机可能关机、没网,或者在免打扰。</p>`);
}

export function systemPage(zone: string, s: SystemInfo, h: Hosts, push: PushResults, databaseMb = FREE_DATABASE_MB): string {
  const limit = databaseMb * 1024 * 1024, free = databaseMb === FREE_DATABASE_MB;
  const space = s.databaseBytes / limit, conns = s.apiConnections === undefined ? 0 : s.apiConnections / LOGIN_CONNECTIONS;
  const running = h.ok ? h.machines.filter(m => m.state === "started").length : 0;
  const level = (share: number) => share > 0.9 ? "alarm" : share > 0.7 ? "warn" : "";
  return page("系统", "/system", html`
<div class="cards">
<div class="card ${level(space)}"><div class="muted">数据库空间</div><div class="big">${mb(s.databaseBytes)}</div>${meter(space)}
<div class="muted">${free ? "免费版上限" : "上限"} ${count(databaseMb)} MB · 用了 ${percent(s.databaseBytes, limit)}</div></div>
<div class="card ${level(conns)}"><div class="muted">API 服务器的数据库连接</div><div class="big">${s.apiConnections ?? "—"} / ${LOGIN_CONNECTIONS}</div>${meter(conns)}
<div class="muted">用满了 App 就会连不上。整个数据库现在开着 ${s.connections} 条,最多 ${s.maxConnections} 条。</div></div>
<div class="card ${h.ok && running < h.machines.length ? "warn" : ""}"><div class="muted">主机</div>
<div class="big">${h.ok ? `${running} / ${h.machines.length}` : "—"}</div><div class="muted">${h.ok ? "在运行的机器 / 全部机器" : "读不到"}</div></div>
</div>
${panel(html`主机(Fly.io) <span class="muted links">${billingLink("fly")}</span>`, h.ok ? html`<div class="scroll"><table class="hosts"><tr><th>应用</th><th>状态</th><th>配置</th><th class="num">每月约</th><th>最近一次停止</th></tr>
${h.machines.map(m => html`<tr><td><b>${m.app}</b></td>
<td><span class="tag ${m.state === "started" ? "good" : "bad"}">${word(MACHINE_STATE, m.state)}</span></td>
<td>${[m.cpus === null ? "" : `${m.cpus} 核`, m.memoryMb === null ? "" : `${m.memoryMb} MB`, m.region].filter(x => x !== "").join(" · ")}</td>
<td class="num">${machineCents(m) === null ? html`<span class="muted">只收磁盘</span>` : usd(machineCents(m)!)}</td>
<td>${m.lastExit === null ? html`<span class="muted">—</span>` : html`${time(zone, m.lastExit.at)}${
    m.lastExit.oom ? html` <span class="tag bad">内存不够被杀掉</span>` : ""}`}</td></tr>`)}
${h.volumes.map(v => html`<tr><td><b>${v.app}</b> <span class="muted">磁盘 ${v.name}</span></td><td></td><td>${v.sizeGb} GB · ${v.region}</td>
<td class="num">${usd(volumeCents(v))}</td><td></td></tr>`)}</table></div>
<p class="muted">费用是估算:${FLY_ESTIMATE_NOTE}</p>`
    : html`<p class="err">${h.why}</p>`)}
${panel(html`数据库(Supabase${free ? " 免费版" : ""}) <span class="muted links">${billingLink("supabase")}</span>`, html`<p>PostgreSQL ${s.version} · 上次重启 ${time(zone, s.startedAt)}</p>
<div class="scroll"><table><tr><th>最大的表</th><th class="num">占用</th><th class="num">大约行数</th></tr>${s.tables.map(t => html`
<tr><td>${t.name}</td><td class="num">${mb(t.bytes)}</td><td class="num">${t.rows === null ? "—" : count(t.rows)}</td></tr>`)}</table></div>
<p class="muted">${free ? "免费版的限制:数据库 500 MB(满了只能读不能写)、每月流出流量 5 GB、文件存储 1 GB;\n连续 7 天没有任何请求,项目会被暂停。"
    : `上限 ${count(databaseMb)} MB 是后台的环境变量 ADMIN_DATABASE_LIMIT_MB 写的,换了套餐要一起改。`}流量和文件存储只能在 <a href="https://supabase.com/dashboard">Supabase 控制台</a> 的 Usage 里看。</p>`)}
${pushPanel(push)}`,
  false);
}
