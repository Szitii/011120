/** 数据处理: what closed accounts and deleted Companions left, and who may read or clear it. */
import { Safe, html, time, count, name } from "./html.ts";
import { TWIN_STATUS } from "./words.ts";
import { page, panel, edit, hidden, act, ownerLink, status, type DataLevel, type Me } from "./shell.ts";

/** companion_admin.data_left (migration 0144). `people` only for the controller. */
export interface DataLeft {
  keepDays: number; files: number; voices: number;
  /** Imports from before 0.10.0 that still have the texts they were reviewed with. */
  oldImports: number;
  companions: { count: number; more: boolean; items: { id: string; displayName: string | null; ownerId: string; email: string | null; ownerStatus: string;
    deletedAt: string; versions: number; avatar: boolean | null; twin: boolean }[] };
  accounts: { count: number; more: boolean; items: { id: string; displayName: string | null; email: string | null; closedAt: string; due: boolean;
    approvedAt: string | null; approvedBy: string | null; startedAt: string | null }[] };
  twins: { twinId: string; companionId: string; ownerId: string; status: string; displayName: string | null }[];
  recent: { ownerId: string; approvedBy: string; finishedAt: string; rows: number; files: number }[];
  people: { login: string; supervisor: boolean; controller: boolean; level: DataLevel; grantedAt: string | null }[] | null;
}
/** companion_admin.deleted_companion_read. The documents are as the Owner or an import left them. */
export interface DeletedCompanion {
  id: string; ownerId: string; deletedAt: string; avatar: boolean | null;
  personas: { version: number; displayName: string; createdAt: string; document: Record<string, unknown> }[];
  profiles: { version: number; displayName: string; handle: string; document: Record<string, unknown> }[];
  /** What it was imported from, when that was before 0.10.0. */
  imports: { field: string; value: unknown }[];
}
const DATA_LEVELS: Readonly<Record<DataLevel, string>> = { NONE: "没有授权", VIEW: "只能看", CLEAR: "能看也能删" };
/** A closed account's address without the mark account_close puts on it. */
const address = (email: string | null) => email?.replace(/\.closed-[0-9a-f]+\.invalid$/, "") ?? "(没有邮箱)";

/** 数据处理: what stays behind of deleted Companions and closed accounts, each dealt with by a person. */
export function dataPage(zone: string, d: DataLeft, me: Me, search: string, done: boolean): string {
  const clear = me.data === "CLEAR", more = html`<p class="muted">还有更多，只显示了 50 个。处理掉这些，或者用搜索找。</p>`;
  return page("数据处理", "/data", html`
<p class="muted">删掉的家机、注销的账号留下的内容，和有社区账号的分身。这里的东西程序不会自己动，要由人一个一个决定。只有最高控制人和 TA 授权的人能打开这一页${clear ? "" : "；你的授权只能看，不能删"}。</p>
<form method="get" action="/data" class="act"><input name="q" type="search" value="${search}" placeholder="搜索名字、邮箱,或完整的编号"><button>搜索</button></form>
${panel(html`删掉的家机（${count(d.companions.count)}）`, html`<p class="muted">主人删掉家机时，聊天、记忆、日记当时就没了；人设、社区简介（每个旧版本）、上传的头像，还有 0.10.0 以前导入时的草稿留着，App 里看不到。</p>
${d.companions.items.length === 0 ? html`<p class="empty">没有。</p>` : d.companions.items.map(c => html`<div class="item"><b>${name(c.displayName)}</b>${c.twin ? html` <span class="tag">分身</span>` : ""}
<span class="muted">${time(zone, c.deletedAt)} 删除 · 主人 <a href="/owners/${c.ownerId}">${address(c.email)}</a>${c.ownerStatus === "DELETED" ? "（已注销）" : ""} · 人设 ${c.versions} 版${c.avatar ? " · 有头像" : ""}</span>
${edit("查看人设", html`<form class="act read" method="post" action="/data/companions/${c.id}/read">${hidden("back", "/data")}
<input name="reason" required maxlength="500" placeholder="原因(必填,记入日志)" aria-label="查看这个家机的原因"><button>查看</button></form>`)}
${clear ? edit("清空…", html`${act(`/data/companions/${c.id}/clear`, "清空", "/data", "", true)}<p class="muted">人设、社区简介的每个版本、头像和导入时的草稿都会清掉，<b>找不回来</b>（备份里最多再留 30 天）。只留下名字和社区账号名。</p>`) : ""}</div>`)}
${d.companions.more ? more : ""}`)}
${panel(html`注销的账号（${count(d.accounts.count)}）`, html`<p class="muted">注销后，聊天、记忆、日记、动态、私信、图片、客服对话都留着，直到有人在这里决定删除。注销满 ${d.keepDays} 天的标成“该处理了”。</p>
${d.accounts.items.length === 0 ? html`<p class="empty">没有。</p>` : d.accounts.items.map(a => html`<div class="item"><b><a href="/owners/${a.id}">${address(a.email)}</a></b> ${name(a.displayName)}
${a.startedAt !== null ? html`<span class="tag bad">正在删</span>` : a.approvedAt !== null ? html`<span class="tag bad">等着删</span>` : a.due ? html`<span class="tag bad">该处理了</span>` : ""}
<span class="muted">${time(zone, a.closedAt)} 注销${a.approvedAt === null ? "" : html` · ${a.approvedBy} 于 ${time(zone, a.approvedAt)} 决定删除`}</span>
${!clear || a.startedAt !== null ? "" : a.approvedAt !== null ? edit("撤回", html`${act(`/data/accounts/${a.id}/keep`, "撤回，继续留着", "/data")}<p class="muted">服务器开始删以后就撤不回来了。</p>`)
    : edit("删除内容…", html`${act(`/data/accounts/${a.id}/clear`, "决定删除", "/data", "", true)}<p class="muted">API 服务器每小时看一次，一小时内开始删，删了<b>找不回来</b>（备份里最多再留 30 天）。开始之前可以撤回。
删掉的：聊天、记忆、日记、人设、动态和评论的正文、私信、图片、客服对话、危机提醒记录、登录账号。留下的：花费和积分账、操作日志、同意过哪一版协议、举报处理结果，都不带内容；和 TA 有关的举报原文、被我们移除的内容的原文，从举报或移除那天起满 90 天跟着清掉。TA 举报别人的技能时写的理由，处理过的留在日志里，不会清。</p>`)}</div>`)}
${d.accounts.more ? more : ""}
${d.files === 0 && d.voices === 0 ? "" : html`<p class="muted">等着删的图片文件 ${count(d.files)} 个，克隆音色 ${count(d.voices)} 个。图片由 API 服务器用清理账号去删，没设清理账号就一直等着；等着的时候别人打不开。</p>`}
${clear ? edit("改几天后提醒…", act("/data/keep-days", "保存", "/data", html`<label>注销满几天标成“该处理了”<input name="days" type="number" min="1" max="3650" required value="${d.keepDays}"></label>`)) : ""}`)}
${panel(html`有社区账号的分身（${count(d.twins.length)}）`, html`<p class="muted">分身是照着一个真人的聊天记录做的家机。新做的分身不能有社区账号；以前就有的照旧，要不要停用由你们决定。停用后别人看不到它，主人会收到一条说明，私聊照常。</p>
${d.twins.length === 0 ? html`<p class="empty">没有。</p>` : html`<table><tr><th>名字</th><th>社区账号</th></tr>${d.twins.map(t => html`<tr><td>${ownerLink(t.ownerId, t.displayName)}</td><td>${status(TWIN_STATUS, t.status)}
${t.status === "SUSPENDED" ? edit("恢复", act(`/twins/${t.twinId}/restore`, "恢复社区账号", "/data")) : edit("停用…", html`${act(`/twins/${t.twinId}/suspend`, "停用社区账号", "/data", "", true)}<p class="muted">原因会发给主人。</p>`)}</td></tr>`)}</table>`}`)}
${d.oldImports === 0 ? "" : panel(html`以前导入时的草稿（${count(d.oldImports)}）`, html`<p class="muted">0.10.0 以前，导入角色卡时整理出来给主人勾选的文字，一直留着，没勾选的也在内。已经确认的，勾选过的内容都写进家机了，这里是另一份；超过 7 天没确认的，只有这一份。0.10.0 起新导入的，确认时就不再留。删掉的家机和注销的账号不在这里，在上面逐个处理。</p>
${clear ? edit("全部清掉…", html`${act("/data/imports/clear", "全部清掉", "/data", "", true)}<p class="muted">后台没有地方看这些内容。清了<b>找不回来</b>（备份里最多再留 30 天）。</p>`) : ""}`)}
${d.people === null ? "" : panel("谁能打开这一页", html`<p class="muted">只有你（最高控制人）看得到这一块。没有授权的管理员看不到这一页，也看不到注销账号的私聊、帖子和客服对话。收回以后马上生效。</p>
<table><tr><th>管理员</th><th>身份</th><th>现在</th></tr>${d.people.map(p => html`<tr><td>${p.login}</td><td>${p.supervisor ? "主管" : "客服"}</td><td>${p.controller ? html`<span class="tag good">最高控制人</span>`
    : html`<span class="tag ${p.level === "NONE" ? "" : "good"}">${DATA_LEVELS[p.level]}</span>${p.grantedAt === null ? "" : html` <span class="muted">${time(zone, p.grantedAt)}</span>`}
${edit("改…", act("/data/access", "保存", "/data", html`${hidden("login", p.login)}<label>可以<select name="level">${(["VIEW", "CLEAR", "NONE"] as const).filter(level => level !== p.level).map(level => html`
<option value="${level}">${level === "NONE" ? "收回授权" : DATA_LEVELS[level]}</option>`)}</select></label>`, true))}`}</td></tr>`)}</table>`)}
${d.recent.length === 0 ? "" : panel("最近删完的账号", html`<table><tr><th>主人编号</th><th>谁决定的</th><th>删完</th><th class="num">清掉的行数</th><th class="num">图片</th></tr>${d.recent.map(r => html`
<tr><td>${r.ownerId}</td><td>${r.approvedBy}</td><td>${time(zone, r.finishedAt)}</td><td class="num">${count(r.rows)}</td><td class="num">${r.files}</td></tr>`)}</table>`)}`, done);
}

const PERSONA_FIELDS: Readonly<Record<string, string>> = { body: "人设", dialogueExamples: "示例对话", identitySummary: "简介", personaTraits: "性格", speakingStyle: "说话风格", bio: "简介",
  displayName: "名字", memory: "记忆", world: "世界书" };
/** One deleted Companion's persona and public profile, newest version first. Opened with a reason, like a private chat. */
export function deletedCompanionPage(zone: string, c: DeletedCompanion): string {
  const said = (document: Record<string, unknown>) => {
    const parts = Object.entries(document).filter(([, value]) => value !== null && value !== "" && !(Array.isArray(value) && value.length === 0));
    return parts.length === 0 ? html`<p class="muted">已经清空。</p>` : parts.map(([key, value]) =>
      html`<p><b>${PERSONA_FIELDS[key] ?? key}</b></p><pre>${typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>`);
  };
  return page(name(c.personas[0]?.displayName ?? null), "/data", html`<p><a href="/data">← 数据处理</a></p>
<p class="muted">${time(zone, c.deletedAt)} 删除 · <a href="/owners/${c.ownerId}">看主人</a> · 这次查看已记入日志。</p>
${panel("人设", html`${c.personas.map((v, i) => html`<details class="fb"${i === 0 ? new Safe(" open") : ""}><summary><b>第 ${v.version} 版</b> ${v.displayName} <span class="muted">${time(zone, v.createdAt)}</span></summary>${said(v.document)}</details>`)}`)}
${c.profiles.length === 0 ? "" : panel("社区简介", html`${c.profiles.map(v => html`<details class="fb"><summary><b>第 ${v.version} 版</b> ${v.displayName} <span class="muted">@${v.handle}</span></summary>${said(v.document)}</details>`)}`)}
${c.imports.length === 0 ? "" : panel("导入时的草稿", html`<p class="muted">做这个家机时整理出来给主人勾选的全部内容，没勾选的也在内。</p>${c.imports.map(i => said({ [i.field]: i.value }))}`)}`);
}
