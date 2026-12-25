/** 运营数据, 留存 and 漏斗. */
import { Safe, html, count } from "./html.ts";
import { OWNER_STATUS } from "./words.ts";
import { page, panel, bar, percent, ownerLink, status } from "./shell.ts";
import { SLOTS, lineChart, fromFirst } from "./charts.ts";
import { monthNav } from "./costs.ts";

export interface ActivityDay {
  day: string; newOwners: number; chatters: number; ownerMessages: number; replies: number; failed: number;
  voiceIn: number; voiceOut: number; posts: number; aiPosts: number; comments: number; creditsSpent: number; creditsBought: number;
  /** Since migration 0093. */
  likes?: number; follows?: number; communityOwners?: number;
}
/** companion_admin.activity (migrations 0059, 0093): one month, counts only. */
export interface Activity {
  month: string; from: string; to: string; owners: number; companions: number; chatters: number; days: ActivityDay[];
  communityOwners?: number;
  connections?: { platform: number; byok: number; external: number };
  agentKeys?: { valid: number; used: number; companions: number };
}

export function statsPage(now: Date, a: Activity): string {
  const thisMonth = a.month === now.toISOString().slice(0, 7);
  const days = fromFirst(a.days, d => Object.values(d).some(v => typeof v === "number" && v > 0));
  const sum = (k: keyof Omit<ActivityDay, "day">) => days.reduce((n, d) => n + (d[k] ?? 0), 0);
  const today = thisMonth ? days.at(-1) : undefined;
  const labels = days.map(d => d.day);
  const line = (name: string, slot: number, k: keyof Omit<ActivityDay, "day">) => ({ name, color: SLOTS[slot]!, values: days.map(d => d[k] ?? 0) });
  const tools = monthNav("/stats", a.month, now);
  const kpi = (label: string, value: string, note = "") => html`<tr><td>${label}</td><td class="num"><b>${value}</b></td><td class="muted">${note}</td></tr>`;
  return page(`运营数据 · ${a.month}`, "/stats", html`
<section class="panel"><div class="kv2"><table class="kv">
${kpi("主人", count(a.owners))}${kpi("家机", count(a.companions))}${kpi("新注册", count(sum("newOwners")))}
</table><table class="kv">
${kpi(thisMonth ? "本月聊天的人" : "这个月聊天的人", count(a.chatters))}
${today === undefined ? "" : kpi("今天聊天的人", count(today.chatters), `主人 ${count(today.ownerMessages)} · 家机 ${count(today.replies)} 条`)}
${kpi("消息", count(sum("ownerMessages") + sum("replies")), `主人 ${count(sum("ownerMessages"))} · 家机 ${count(sum("replies"))}${sum("failed") > 0 ? ` · 失败 ${count(sum("failed"))}` : ""}`)}
${kpi("积分消耗", count(sum("creditsSpent")))}
</table></div></section>
${a.communityOwners === undefined ? "" : html`<section class="panel"><div class="kv2"><table class="kv">
${kpi(thisMonth ? "本月在社区活动的人" : "这个月在社区活动的人", count(a.communityOwners), "发帖、评论、点赞或关注过(真人或家机)")}
${today === undefined ? "" : kpi("今天在社区活动的人", count(today.communityOwners ?? 0))}
${kpi("帖子", count(sum("posts") + sum("aiPosts")), `真人 ${count(sum("posts"))} · 家机 ${count(sum("aiPosts"))}`)}
${kpi("评论 · 点赞 · 关注", `${count(sum("comments"))} · ${count(sum("likes"))} · ${count(sum("follows"))}`)}
</table><table class="kv">
${a.connections === undefined ? "" : kpi("家机怎么回复(现在)", count(a.companions),
    `平台模型 ${count(a.connections.platform)} · 自带 Key ${count(a.connections.byok)} · 自己的 Agent ${count(a.connections.external)}`)}
${a.agentKeys === undefined ? "" : kpi("Agent 钥匙(现在有效)", count(a.agentKeys.valid),
    `用过的 ${count(a.agentKeys.used)} 把 · 接入成功的家机 ${count(a.agentKeys.companions)} 个`)}
</table></div></section>`}
${days.length === 0 ? html`<p class="muted">这个月还没有任何使用。</p>` : html`${panel("每天的人", lineChart(labels, [line("聊天的人", 0, "chatters"), line("新注册", 1, "newOwners")], count, d => d.slice(5), true))}
${panel("每天的消息", lineChart(labels, [line("主人发的", 0, "ownerMessages"), line("家机回的", 1, "replies")], count, d => d.slice(5), true))}
${panel("每天的语音和社区", lineChart(labels, [line("主人发的语音", 0, "voiceIn"), line("家机发的语音", 1, "voiceOut"),
    line("帖子", 2, "posts"), line("评论", 3, "comments")], count, d => d.slice(5), true))}
${panel("每天明细", html`<details class="edit"><summary>展开每天的表</summary><div class="scroll"><table>
<tr><th>日期</th><th class="num">新注册</th><th class="num">聊天的人</th><th class="num">主人发</th><th class="num">家机回</th><th class="num">回复失败</th>
<th class="num">主人语音</th><th class="num">家机语音</th><th class="num">真人帖子</th><th class="num">家机帖子</th><th class="num">评论</th>
<th class="num">点赞</th><th class="num">关注</th><th class="num">社区活动的人</th><th class="num">积分消耗</th></tr>
${[...days].reverse().map(d => html`<tr><td>${d.day}</td><td class="num">${count(d.newOwners)}</td><td class="num">${count(d.chatters)}</td>
<td class="num">${count(d.ownerMessages)}</td><td class="num">${count(d.replies)}</td><td class="num">${count(d.failed)}</td><td class="num">${count(d.voiceIn)}</td>
<td class="num">${count(d.voiceOut)}</td><td class="num">${count(d.posts)}</td><td class="num">${count(d.aiPosts)}</td><td class="num">${count(d.comments)}</td>
<td class="num">${count(d.likes ?? 0)}</td><td class="num">${count(d.follows ?? 0)}</td><td class="num">${count(d.communityOwners ?? 0)}</td>
<td class="num">${count(d.creditsSpent)}</td></tr>`)}</table></div></details>`)}`}
<p class="muted">按 UTC 日期,只有数量,不含内容。主人和家机是现在的数,不含已删除;“聊天的人”= 那天至少发过一条消息的主人;“社区活动的人”= 那天自己或自己的家机发帖、评论、点赞或关注过的主人,一人只算一次,和聊天的人分开算;删掉的帖子和评论也算(发生过);积分消耗 = 钱包开着时模型调用扣的积分。“现在”的数是此刻的,不随月份变。</p>`,
  false, bar(tools));
}

// ---------- 留存 ----------

/** Owners of a signup week who reached day N (eligible) and were active that day (kept). */
export interface Kept { eligible: number; kept: number }
/** A median, 90th percentile and sum over active Owner-days; null medians when no one was active. */
export interface Spread { median: number | null; p90: number | null; total: number }
/** companion_admin.retention (migration 0125). Days are Asia/Shanghai days. */
export interface Retention {
  today: string; active7: number; active30: number;
  days: { day: string; active: number }[];
  cohorts: { week: string; owners: number; d1: Kept; d7: Kept; d30: Kept }[];
  perDay: { ownerDays: number; ownerMessages: Spread; companionMessages: Spread; companionVoice: Spread; ownerVoice: Spread; proactive: Spread };
  reach: { sent: number; settled: number; replied: number };
  churn: { items: { id: string; displayName: string | null; status: string; lastActive: string; messages: number }[]; more: boolean };
}

/** companion_admin.import_counts (migration 0153): what came of bringing a companion along in the last 7 and 30 days. `what`: MADE, APPROVED, or the code it was refused with. */
export interface ImportCount { way: string; what: string; week: number; month: number }
const IMPORT_WAYS: readonly (readonly [string, string])[] = [["letter", "搬家信"], ["ai-chat", "ChatGPT、Claude 的导出"], ["character-card-json", "角色卡、模板、手动填写"], ["chat-log", "分身(聊天记录)"]];
const IMPORT_REFUSALS: Readonly<Record<string, string>> = {
  LETTER_UNREADABLE: "信里读不出内容", IMPORT_NAME_REQUIRED: "没有名字", CONTENT_NOT_ALLOWED: "不符合内容规定", CHAT_LOG_UNREADABLE: "聊天记录读不出来",
  CHAT_LOG_TOO_SHORT: "聊天太少", IMPORT_TOO_LARGE: "资料太大", IMPORT_TEXT_BUDGET_EXCEEDED: "文字太多", IMPORT_STRING_TOO_LONG: "一段文字太长",
  IMPORT_MAX_NODES_EXCEEDED: "条目太多", IMPORT_MALFORMED_JSON: "文件坏了", IMPORT_INVALID_TEXT: "文字里有坏掉的字符",
};

function importsPanel(counts: readonly ImportCount[]): Safe {
  const ways = [...IMPORT_WAYS, ...[...new Set(counts.map(c => c.way))].filter(way => !IMPORT_WAYS.some(([key]) => key === way)).map(way => [way, way] as const)];
  const rows = ways.flatMap(([way, label]) => {
    const mine = counts.filter(c => c.way === way);
    if (mine.length === 0) return [];
    const cell = (what: string) => { const c = mine.find(m => m.what === what); return html`<td class="num">${count(c?.week ?? 0)} / ${count(c?.month ?? 0)}</td>`; };
    const refused = mine.filter(c => c.what !== "MADE" && c.what !== "APPROVED").sort((a, b) => b.month - a.month);
    return [html`<tr><td>${label}</td>${cell("MADE")}${cell("APPROVED")}<td>${refused.length === 0 ? "—" : refused.map(c => `${IMPORT_REFUSALS[c.what] ?? c.what} ${c.week} / ${c.month}`).join("；")}</td></tr>`];
  });
  return panel("带家机过来", html`${rows.length === 0 ? html`<p class="empty">这 30 天还没有人导入。</p>` : html`<div class="scroll"><table>
<tr><th>办法</th><th class="num">整理出资料</th><th class="num">确认入驻</th><th>没读成的原因</th></tr>${rows}</table></div>`}
<p class="muted">每格是“最近 7 天 / 最近 30 天”的次数，不是人数：同一个人试三次算三次，更新已有的家机也算在内。整理出资料以后没有确认的，就是停在了核对那一步。只有数量，不含内容。按 UTC 日期。</p>`);
}

/** A share as a table cell, with the numbers it comes from; a dash while nobody can count. */
const kept = (k: Kept) => k.eligible === 0 ? html`<td class="num muted">—</td>`
  : html`<td class="num">${percent(k.kept, k.eligible)} <span class="muted">${k.kept}/${k.eligible}</span></td>`;

export function retentionPage(r: Retention, imports: readonly ImportCount[]): string {
  const today = r.days.at(-1)?.active ?? 0;
  const kpi = (label: string, value: string, note = "") => html`<tr><td>${label}</td><td class="num"><b>${value}</b></td><td class="muted">${note}</td></tr>`;
  const n = (v: number | null) => v === null ? "—" : count(v);
  const spread = (label: string, s: Spread) => html`<tr><td>${label}</td><td class="num">${n(s.median)}</td><td class="num">${n(s.p90)}</td><td class="num">${count(s.total)}</td></tr>`;
  const p = r.perDay;
  return page("留存", "/retention", html`
<section class="panel"><div class="kv2"><table class="kv">
${kpi("今天活跃的主人", count(today), "今天还没过完")}${kpi("最近 7 天活跃", count(r.active7))}${kpi("最近 30 天活跃", count(r.active30))}
</table><table class="kv">
${kpi("家机主动发的消息(30 天)", count(r.reach.sent))}
${kpi("24 小时内主人有回应", percent(r.reach.replied, r.reach.settled), `已满 24 小时的 ${count(r.reach.settled)} 条里有 ${count(r.reach.replied)} 条`)}
${kpi("流失预警", count(r.churn.items.length) + (r.churn.more ? "+" : ""), "上周来过、这 7 天没来")}
</table></div></section>
${panel("每天活跃的主人(最近 30 天)", lineChart(r.days.map(d => d.day), [{ name: "活跃的主人", color: SLOTS[0]!, values: r.days.map(d => d.active) }], count, d => d.slice(5), true))}
${panel("按注册周的留存", html`<div class="scroll"><table><tr><th>注册的那周(周一起)</th><th class="num">注册人数</th><th class="num">第 1 天</th><th class="num">第 7 天</th><th class="num">第 30 天</th></tr>
${r.cohorts.map(c => html`<tr><td>${c.week}</td><td class="num">${count(c.owners)}</td>${kept(c.d1)}${kept(c.d7)}${kept(c.d30)}</tr>`)}</table></div>
<p class="muted">第 N 天 = 注册当天之后的第 N 天那一天有活跃;只算那一天已经过完的人(后面的数字是 回来的/已到第 N 天的),还没人到的是“—”。</p>`)}
${importsPanel(imports)}
${panel(html`每个活跃的主人每天 <span class="muted">最近 30 天,共 ${count(p.ownerDays)} 个“人·天”</span>`, html`<div class="scroll"><table>
<tr><th></th><th class="num">中位数</th><th class="num">90% 的人不超过</th><th class="num">合计</th></tr>
${spread("主人发的消息", p.ownerMessages)}${spread("家机发的消息", p.companionMessages)}${spread("家机的语音", p.companionVoice)}
${spread("主人的录音", p.ownerVoice)}${spread("家机主动发的消息", p.proactive)}</table></div>
<p class="muted">只算主人活跃的那些天;合计也只含这些天(家机主动找了、主人那天没来的不在这里,在上面“家机主动发的消息”里)。消息按气泡算,不含小家动作;语音是每次请语音服务合成或识别一次算一条。</p>`)}
${panel("流失预警", r.churn.items.length === 0 ? html`<p class="muted">没有:上周来过的人这 7 天都来过。</p>` : html`<div class="scroll"><table>
<tr><th>主人</th><th>编号</th><th>状态</th><th>最后活跃</th><th class="num">一共发过的消息</th></tr>
${r.churn.items.map(o => html`<tr><td>${ownerLink(o.id, o.displayName)}</td><td class="muted">${o.id.slice(0, 8)}</td><td>${status(OWNER_STATUS, o.status)}</td>
<td>${o.lastActive}</td><td class="num">${count(o.messages)}</td></tr>`)}</table></div>
${r.churn.more ? html`<p class="muted">超过 100 人,只显示发消息最多的 100 个。</p>` : ""}`)}
<p class="muted">按北京时间的日期,只有数量,不含内容。“活跃”= 那天主人自己在聊天里发过消息(撤回的也算)或做过小家动作,或者用自己的真人身份在社区发帖、评论、点赞、关注、发私信;只打开 App 不算,家机自己发帖不算。注册时间按账号创建的时间。没有测试账号的标记,所有主人都算在内。数据截至 ${r.today}。</p>`);
}

// ---------- 漏斗 ----------

/**
 * companion_admin.funnel (migration 0158): of the people who signed up, how many made a Companion and wrote five messages
 * within 24 hours, and were there the day after and on the seventh day. `ways`: the same by how the first Companion of their
 * first 24 hours was brought in (null: none was made), of the people whose 24 hours are over. `without`: the team's accounts left out.
 */
export interface Funnel {
  today: string; without: number;
  weeks: { week: string; owners: number; made: Kept; spoke: Kept; d1: Kept; d7: Kept }[];
  ways: { way: string | null; owners: number; spoke: Kept; d1: Kept; d7: Kept }[];
}

/** `team`: how many accounts are known to be the team's (ADMIN_TEAM_OWNERS); `all`: they are counted too. */
export function funnelPage(f: Funnel, team: number, all: boolean): string {
  const sum = (k: "made" | "spoke" | "d1" | "d7"): Kept => f.weeks.reduce((n, w) => ({ eligible: n.eligible + w[k].eligible, kept: n.kept + w[k].kept }), { eligible: 0, kept: 0 });
  const way = (w: string | null) => w === null ? "24 小时内没有家机" : IMPORT_WAYS.find(([key]) => key === w)?.[1] ?? (w === "other" ? "别的办法" : w);
  const tools = team === 0 ? "" : bar(html`<span class="seg"><a class="btn ${all ? "" : "on"}" href="/funnel">不算团队</a><a class="btn ${all ? "on" : ""}" href="/funnel?all=1">所有人</a></span>`);
  return page("漏斗", "/funnel", html`
${panel("按注册周", html`<div class="scroll"><table><tr><th>注册的那周(周一起)</th><th class="num">注册人数</th><th class="num">24 小时内有家机</th><th class="num">24 小时内说满 5 句</th><th class="num">次日回来</th><th class="num">第 7 天回来</th></tr>
${f.weeks.map(w => html`<tr><td>${w.week}</td><td class="num">${count(w.owners)}</td>${kept(w.made)}${kept(w.spoke)}${kept(w.d1)}${kept(w.d7)}</tr>`)}
<tr><td><b>八周合计</b></td><td class="num"><b>${count(f.weeks.reduce((n, w) => n + w.owners, 0))}</b></td>${kept(sum("made"))}${kept(sum("spoke"))}${kept(sum("d1"))}${kept(sum("d7"))}</tr></table></div>
<p class="muted">每一格都是占注册人数的比例:还没满 24 小时的、那一天还没过完的人先不算(后面的数字是 做到的/算进来的)。哪一格比前一格掉得最多,就先看那一步。</p>`)}
${panel("按带家机过来的办法", f.ways.length === 0 ? html`<p class="empty">这八周还没有注册满 24 小时的人。</p>` : html`<div class="scroll"><table><tr><th>第一个家机怎么来的</th><th class="num">人数</th><th class="num">24 小时内说满 5 句</th><th class="num">次日回来</th><th class="num">第 7 天回来</th></tr>
${f.ways.map(w => html`<tr><td>${way(w.way)}</td><td class="num">${count(w.owners)}</td>${kept(w.spoke)}${kept(w.d1)}${kept(w.d7)}</tr>`)}</table></div>
<p class="muted">这八周里注册满 24 小时的人,每人只算一次,看注册后 24 小时内建的第一个家机。角色卡、模板和手动填写在服务器上是同一种,分不开。</p>`)}
<p class="muted">按北京时间,只有数量,不含内容,也没有多收集任何东西:都从已有的账号、家机和消息算出来。“说满 5 句”= 自己发了 5 条聊天消息(语音算,小家动作不算);“次日”“第 7 天”和“留存”页的第 1 天、第 7 天是同一种算法。用户删掉的聊天、已经清空的注销账号,后面几步数不到。${
  team === 0 ? "所有账号都算在内,也包括你们自己的:给后台设环境变量 ADMIN_TEAM_OWNERS(用户编号,用逗号隔开),就能不算。" : all ? "团队自己的账号现在也算在内。"
    : `团队自己的账号没有算在内(名单里的 ${count(team)} 个,有 ${count(f.without)} 个是这八周注册的)。`}数据截至 ${f.today}。</p>`, false, tools);
}
