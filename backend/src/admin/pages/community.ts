/** 社区约定, 协议 and 徽章: what the operators set for the community, and who agreed to the papers. */
import type { LegalDocument, LegalKey } from "../../../../contracts/legal.ts";
import { Safe, html, time, count } from "./html.ts";
import { page, panel, edit, hidden, act } from "./shell.ts";

/** The numbers a badge can count (migration 0104), and what each means. */
export const BADGE_METRICS: Readonly<Record<string, string>> = {
  TOGETHER_DAYS: "在一起的天数", DIARY_ENTRIES: "写过的日记篇数", POSTS: "发过的动态条数", LIKES_RECEIVED: "动态收到别人的赞",
  MEMORIES: "记住的事", MARRIED: "结过几次婚", MANUAL: "手动发放(活动等)",
};
/** companion_admin.badges (migration 0104). */
export interface BadgeRow {
  id: string; title: string; description: string; metric: string; threshold: number; position: number; enabled: boolean; updatedAt: string; earned: number;
}

function badgeFields(b?: BadgeRow): Safe {
  return html`${b ? hidden("id", b.id) : html`<input name="id" required maxlength="40" pattern="[a-z0-9][a-z0-9_]{0,39}" placeholder="编号(小写字母、数字、下划线;App 按它画图)">`}
<input name="title" required maxlength="20" value="${b?.title ?? ""}" placeholder="名称(最多 20 字)">
<input name="description" required maxlength="100" value="${b?.description ?? ""}" placeholder="说明(最多 100 字)">
<select name="metric" aria-label="按什么算">${Object.entries(BADGE_METRICS).map(([k, label]) =>
    html`<option value="${k}"${b?.metric === k ? new Safe(" selected") : ""}>${label}</option>`)}</select>
<label>达到<input name="threshold" inputmode="numeric" size="6" required value="${String(b?.threshold ?? 1)}"></label>
<label>排序<input name="position" inputmode="numeric" size="4" required value="${String(b?.position ?? 0)}"></label>
<label><input type="checkbox" name="enabled" value="on"${b === undefined || b.enabled ? new Safe(" checked") : ""}> 上架</label>`;
}

/** Every badge, how many earned it, editing, and giving a hand-made one to a Companion (主管 only). */
export function badgesPage(items: readonly BadgeRow[], done: boolean): string {
  const back = "/badges", manual = items.filter(b => b.metric === "MANUAL");
  return page("徽章", "/badges", html`
<p>每个家机有一面徽章墙。徽章按一个数字算(在一起的天数、日记篇数……),达到就点亮;"手动发放"的只能在下面发给某个家机(比如活动结束后)。
主人或别人打开徽章墙时才会检查有没有新点亮的,点亮了就一直留着。别人默认能看到点亮的徽章,主人可以在 App 里隐藏。</p>
<p class="muted">不要加"连续签到""连续聊天几天"这类徽章:那是在诱导主人每天回来(法规第八条)。App 按编号画徽章,新编号要先告诉前端准备图,不然显示默认图。</p>
${panel("所有徽章", html`<div class="scroll"><table><tr><th>徽章</th><th>按什么算</th><th class="num">达到</th><th class="num">点亮的家机</th><th>状态</th></tr>${items.map(b => html`
<tr><td><b>${b.title}</b> <span class="muted">${b.id}</span><br><span class="muted">${b.description}</span></td><td>${BADGE_METRICS[b.metric] ?? b.metric}</td>
<td class="num">${b.metric === "MANUAL" ? "—" : String(b.threshold)}</td><td class="num">${count(b.earned)}</td>
<td>${b.enabled ? html`<span class="tag good">上架中</span>` : html`<span class="tag bad">已下架</span>`}${edit("修改", act("/badges", "保存", back, badgeFields(b)))}</td></tr>`)}</table></div>
${edit("新增一个徽章", act("/badges", "新增", back, badgeFields()))}
<p class="muted">已经有家机点亮的徽章,不能再改"按什么算"和"达到多少"(不然点亮的意思就变了);可以改名字、说明、排序,或者下架。下架后不再点亮新的,已经点亮的还在。</p>`)}
${panel("手动发放", manual.length === 0 ? html`<p class="muted">还没有"手动发放"的徽章。先在上面新增一个,按什么算选"手动发放"。</p>`
    : html`${act("/badges/grant", "发放", back, html`<input name="companion" required pattern="[0-9a-fA-F-]{36}" size="38" placeholder="家机编号(在用户页能看到)">
<select name="badge" aria-label="徽章">${manual.map(b => html`<option value="${b.id}">${b.title}</option>`)}</select>
<label><input type="radio" name="grant" value="on" checked> 发放</label><label><input type="radio" name="grant" value="off"> 收回</label>`)}`)}`, done);
}

// ---------- 社区约定 ----------

/** companion_admin.covenant (migration 0101): every version, newest first, and how many Owners agreed. */
export interface Covenant {
  owners: number;
  versions: readonly { version: number; body: string; createdAt: string; operator: string; accepted: number }[];
}

/** The rules in force, how many agreed, and a form to publish the next version (主管 only). */
export function covenantPage(zone: string, c: Covenant, done: boolean): string {
  const [now, ...old] = c.versions;
  return page("社区约定", "/covenant", html`
${now === undefined ? "" : panel(html`现在的约定:第 ${now.version} 版`, html`<p class="muted">${time(zone, now.createdAt)} 由 ${now.operator} 发布 · ${now.accepted} 人同意了这一版(正常状态的用户共 ${c.owners} 人)</p>
<form class="reply" method="post" action="/covenant">${hidden("back", "/covenant")}
<textarea name="body" required maxlength="20000" rows="18" aria-label="约定全文">${now.body}</textarea>
<div class="row"><input name="reason" required maxlength="500" placeholder="改了什么、为什么(必填,会记入日志)">
<label><input type="checkbox" name="confirm" value="yes" required> 确认发布新版</label><button>发布为第 ${now.version + 1} 版</button></div></form>
<p class="muted">改好全文后发布。发布后所有用户下次进社区都要重新点同意;旧版本和每个人同意的记录都留着,不能删改。</p>`)}
${old.length === 0 ? "" : panel("以前的版本", html`${old.map(v => html`<details class="fb"><summary><b>第 ${v.version} 版</b><span class="peek">${v.body}</span>
<span class="muted">${time(zone, v.createdAt)} · ${v.operator} · ${v.accepted} 人同意</span></summary><pre>${v.body}</pre></details>`)}`)}`, done);
}

/** companion_admin.legal (migration 0139): how many Owners agreed to the versions in force (contracts/legal.ts). */
export interface LegalCounts { required: boolean; owners: number; accepted: Partial<Record<LegalKey, number>> }
/** The papers in force with who agreed to them. */
export function legalPage(documents: readonly LegalDocument[], counts: LegalCounts, done: boolean): string {
  return page("协议", "/legal", html`
${panel("用户协议和隐私政策", html`<p class="muted">${counts.required ? "必须同意才能用（开关开着）" : "还不强制同意（开关关着）"} · 正常状态的用户共 ${counts.owners} 人 · 开关在<a href="/models">模型与额度</a>页</p>
<div class="scroll"><table><tr><th>文件</th><th class="num">版本</th><th>写于</th><th class="num">同意了这一版</th></tr>${documents.map(d => html`
<tr><td>${d.title}</td><td class="num">${d.version}</td><td>${d.updated}</td><td class="num">${counts.accepted[d.key] ?? 0} 人</td></tr>`)}</table></div>
${documents.map(d => html`<details class="fb"><summary><b>${d.title}</b><span class="peek">${d.sections[0]?.body ?? ""}</span></summary>
${d.sections.map(section => html`<p><b>${section.heading}</b></p><pre>${section.body}</pre>`)}</details>`)}
<p class="muted">正文跟着版本一起发布（代码里的 contracts/legal.ts）。改了正文要把版本加一，所有人会重新被问一次。</p>`)}
`, done);
}
