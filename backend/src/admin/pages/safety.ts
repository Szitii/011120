/** 危机提醒, 内容安全, 新图片 and App 崩溃. */
import { type Actor, page, panel, TOLD, GIVEN_BACK, edit, hidden, act, ownerLink, status, quick, type Me } from "./shell.ts";
import type { Member } from "./owners.ts";
import { Safe, html, word, time, count, name, waited } from "./html.ts";
import { OWNER_STATUS, TARGETS } from "./words.ts";
import { SOURCES } from "./log.ts";

/** companion_admin.crisis_page (migration 0124): when an Owner's words showed thoughts of suicide or self-harm. Never the words. */
export interface CrisisEvent {
  id: string; createdAt: string; level: "HIGH" | "CONCERN"; category: string; notified: boolean; chatId: string | null; messageId: string | null;
  owner: { id: string; displayName: string | null; status: string }; companion: { id: string; displayName: string | null } | null;
  members: Member[]; before: number;
  /** Since migration 0156: who dealt with it, when, and what they did. */
  handledAt?: string | null; handledBy?: string | null; handledNote?: string | null;
}
/** companion_admin.crisis_waiting (migration 0156): one a person, the newest of their most serious open events; how many are open, since when, and up to which one this list goes. */
export interface CrisisPeople { items: (CrisisEvent & { waiting: number; since: string; seen: string })[]; more: boolean }
export interface CrisisList { items: CrisisEvent[]; next: { at: string; id: string } | null }
const CRISIS_LEVEL: Readonly<Record<string, string>> = { HIGH: "严重", CONCERN: "担心" };
const CRISIS_KIND: Readonly<Record<string, string>> = { SUICIDE: "想死 / 自杀", SELF_HARM: "自残 / 自伤", METHOD: "说到方法或计划", HOPELESS: "活着没意思 / 撑不下去" };

const crisisTabs = (all: boolean) => html`<div class="tools"><span class="seg"><a class="btn ${all ? "" : "on"}" href="/crisis">等处理的</a><a class="btn ${all ? "on" : ""}" href="/crisis?all=1">全部记录</a></span></div>`;
const CRISIS_ABOUT = html`<p class="muted">主人在和家机聊天时说了想死、自杀、自残这类话时记在这里。多数是固定的词表认出来的;词表没认出来、写回复的模型读出来的也记在这里(模型可能读错)。这里只有时间、用户、会话和大概是哪一类话,没有原文;要看原文,得走查看私聊的流程(填原因、记日志,客服要主管批准)。
「严重」时 App 里的官方对话会自动收到一条求助热线(24 小时最多一次),热线文字在「提示词」页的「求助热线」里改。</p>`;

/** One event. Reading the chat goes through the private-chat page (reason, log; a 客服 asks a 主管 first). `more` goes under the first line. */
function crisisCard(zone: string, e: CrisisEvent, me: Me, tag: Safe | "", more: Safe | "", handle: Safe | ""): Safe {
  return html`<div class="card ${tag !== "" && e.level === "HIGH" ? "alarm" : ""}"><div class="report-head">
<span class="tag ${e.level === "HIGH" ? "bad" : ""}">${word(CRISIS_LEVEL, e.level)}</span>${tag}<b>${word(CRISIS_KIND, e.category)}</b>
<span class="muted">${time(zone, e.createdAt)}</span>${ownerLink(e.owner.id, e.owner.displayName)} ${status(OWNER_STATUS, e.owner.status)}</div>
${more}<div>${e.chatId === null ? html`<span class="muted">会话已被主人删除</span>`
    : html`${e.companion === null ? "群聊" : "一对一"}:${(e.companion === null ? e.members : [e.companion]).map(m => name(m.displayName)).join("、") || "(没有成员)"}`}
${e.before > 0 ? html` <span class="muted">· 这个用户之前还有 ${String(e.before)} 次</span>` : ""}</div>
<div class="muted">${e.messageId === null && e.chatId !== null ? "这句话里还有内容规则不允许的内容,没有收下,所以家机没有回复。" : ""}${e.notified ? "已在官方对话里给 TA 发了求助热线。" : e.level === "HIGH" ? "24 小时内已经发过求助热线,这次没有再发。" : e.messageId === null ? "没有发求助热线(只在严重时发)。" : "家机这次的回复带着关怀;没有发求助热线(只在严重时发)。"}</div>
${e.owner.status === "DELETED" ? "" : edit("在官方对话里给 TA 发消息", html`<form class="reply" method="post" action="/owners/${e.owner.id}/message">${hidden("back", "/crisis")}${hidden("reason", "危机提醒:主动联系用户")}${hidden("confirm", "yes")}
<textarea name="body" required maxlength="2000" rows="3" placeholder="对方会在 App 的官方对话里看到,标为人工客服" aria-label="消息内容"></textarea>
<div class="row"><button>发送</button></div></form>`)}
${e.chatId === null ? "" : html`<p><a class="btn" href="/chats/${e.chatId}">查看这段私聊${me.supervisor ? "(要填原因,记入日志)" : "(要先申请,主管批准后才能看)"}</a></p>`}${handle}</div>`;
}

/** 危机提醒, for 主管 and 客服: who nobody has dealt with yet, one card a person, serious ones first, then the longest wait. */
export function crisisWaitingPage(zone: string, now: Date, list: CrisisPeople, me: Me, done: boolean): string {
  return page("危机提醒", "/crisis", html`
${list.items.length === 0 ? html`<p class="empty">没有等着处理的。</p>` : html`<p>这些人说过想死、自残这样的话,还没有人处理。<b>先联系 TA,再点「已处理」</b>;「严重」的没处理完,后台每一页顶上都会提醒。</p>`}
${list.items.map(e => crisisCard(zone, e, me, html`<span class="tag bad">等了 ${waited(e.since, now)}</span>`,
    e.waiting > 1 ? html`<div>还没处理的一共 <b>${e.waiting}</b> 次,最早一次是 ${time(zone, e.since)}。下面是最近、最严重的一次。</div>` : "",
    html`${act(`/crisis/${e.id}/handle`, "已处理", "/crisis", hidden("seen", e.seen))}<p class="muted">写清做了什么(比如“打过电话,人没事”),同事看得到,不会发给用户。会把 TA 到 ${time(zone, e.seen)} 为止的都标成已处理;之后再说的会重新出现在这里。</p>`))}
${list.more ? html`<p class="muted">等着的不止这 100 个人。处理掉一些,后面的会出来。</p>` : ""}
${CRISIS_ABOUT}`, done, crisisTabs(false));
}

/** Every event there was, newest first, with who dealt with it. */
export function crisisPage(zone: string, list: CrisisList, me: Me): string {
  return page("危机提醒", "/crisis", html`${CRISIS_ABOUT}
${list.items.length === 0 ? html`<p class="empty">还没有记录。</p>` : ""}
${list.items.map(e => crisisCard(zone, e, me, "", "", e.handledAt ? html`<div>${e.handledBy} 于 ${time(zone, e.handledAt)} 标为已处理:${e.handledNote}</div>`
    : html`<div><span class="tag bad">还没处理</span> 到<a href="/crisis">等处理的</a>里处理。</div>`))}
${list.next ? html`<p><a class="btn" href="/crisis?all=1&at=${encodeURIComponent(list.next.at)}&after=${list.next.id}">下一页 →</a></p>` : ""}`, false, crisisTabs(true));
}

/** companion_admin.app_errors (migration 0141): what went wrong in the app and on the API server in the last 30 days, never whose phone it was. */
export interface AppErrors {
  reports: number; people: number; kinds: number;
  items: { id: string; message: string; stack: string | null; osVersion: string | null; reports: number; fatal: number; people: number;
    firstAt: string; lastAt: string; versions: string[]; platforms: string[]; screens: string[] }[];
  faults: { source: "API" | "BACKGROUND"; what: string; times: number; firstDay: string; lastAt: string }[];
}
const FAULT_SOURCE: Readonly<Record<string, string>> = { API: "接口", BACKGROUND: "后台任务" };

/** App 崩溃: for 主管 and 客服. */
export function appErrorsPage(zone: string, e: AppErrors): string {
  return page("App 崩溃", "/app-errors", html`
<p class="muted">最近 30 天,App 自己的程序在用户手机上崩溃或遇到没料到的错误时报上来的(每人每天最多记 30 次)。同一个错误合在一起,影响的人多的在前;不显示是谁,像密钥、邮箱、号码、编号的内容已经遮掉。
手机系统直接关掉 App 的那些(内存不够、系统组件崩溃、卡死)报不上来,这里没有不等于没发生:安装包的去 App Store Connect 和 Play Console 看。</p>
<div class="cards"><div class="card"><div class="muted">遇到问题的人</div><div class="big">${count(e.people)}</div></div>
<div class="card"><div class="muted">一共报了</div><div class="big">${count(e.reports)}</div><div class="muted">次</div></div>
<div class="card"><div class="muted">不同的错误</div><div class="big">${count(e.kinds)}</div><div class="muted">${e.kinds > e.items.length ? `只列出前 ${e.items.length} 个` : "个"}</div></div></div>
${e.items.length === 0 ? html`<p class="empty">没有记录。</p>` : ""}
${e.items.map(i => html`<div class="card"><div class="report-head">${i.fatal > 0 ? html`<span class="tag bad">崩溃</span>` : html`<span class="tag">出错</span>`}<b>${count(i.people)} 人</b>
<span class="muted">共 ${count(i.reports)} 次${i.fatal > 0 && i.fatal < i.reports ? `,其中 ${count(i.fatal)} 次崩溃` : ""} · 第一次 ${time(zone, i.firstAt)} · 最近 ${time(zone, i.lastAt)}</span></div>
<pre>${i.message}</pre>
<div class="muted">版本:${i.versions.join("、") || "没有报"} · 平台:${i.platforms.join("、")}${i.osVersion === null ? "" : `(最近一次是 ${i.osVersion})`}${i.screens.length === 0 ? "" : ` · 页面:${i.screens.join("、")}`}</div>
${i.stack === null ? "" : html`<details><summary>最近一次的位置(给开发看)</summary><pre>${i.stack}</pre></details>`}</div>`)}
${panel("服务器自己的错误", e.faults.length === 0 ? html`<p class="muted">最近 30 天没有。</p>` : html`<div class="scroll"><table><tr><th>哪里</th><th>什么</th><th class="num">次数</th><th>从哪天起</th><th>最近一次</th></tr>${e.faults.map(f => html`
<tr><td>${word(FAULT_SOURCE, f.source)}</td><td>${f.what}</td><td class="num">${count(f.times)}</td><td>${f.firstDay}</td><td>${time(zone, f.lastAt)}</td></tr>`)}</table></div>
<p class="muted">接口回答“服务器出错”(500)或“暂时不可用”(503)的次数,和后台任务(日记、发帖、提醒、推送……)没做成的次数。每分钟记一次。每一次的细节在服务器日志里:<code>fly logs -a companion-social-api</code>,只保留最近一小段。</p>`)}`);
}

/** companion_admin.content_safety (migration 0136): what the content rules found in the last 30 days, and the posts and comments among it that others can still see. */
export interface ContentSafety {
  days: { day: string; category: string; surface: string; outcome: string; hits: number }[];
  items: { kind: "POST" | "COMMENT"; id: string; body: string; source: string; createdAt: string; category: string; author: Actor }[];
}
const RULES: Readonly<Record<string, string>> = { MINOR_SEXUAL: "涉未成年人的性内容", ILLEGAL: "违法内容", SEXUAL_EXPLICIT: "露骨的性内容" };
const SURFACES: Readonly<Record<string, string>> = {
  CHAT: "主人打字", VOICE: "主人语音", REPLY: "家机的回复", GROUP_NAME: "群名", DM: "真人私信", POST: "帖子", COMMENT: "评论", COMPANION_POST: "家机发的帖子和评论",
  PROFILE: "名字和简介", PERSONA: "人设", MEMORY: "记忆", KNOWLEDGE: "世界书", SKILL: "技能", IMPORT: "导入的角色卡", DIARY: "日记", LIFE: "家机的生活", OTHER: "其他",
};
const DONE: Readonly<Record<string, string>> = { REFUSED: "没有收下", REPLACED: "换成了别的话", DROPPED: "没有留下", COUNTED: "只记数,没有拦" };

/** 内容安全: for 主管 and 客服. The numbers carry no words; the posts below are ones others can see: public, or for followers. */
export function contentPage(zone: string, c: ContentSafety, done: boolean): string {
  const total = (category: string) => c.days.filter(d => d.category === category).reduce((sum, d) => sum + d.hits, 0);
  return page("内容安全", "/content", html`
<p class="muted">服务器用一套固定的词表规则看每一段进出的文字:聊天、社区、私信、人设、记忆、技能、导入、日记。涉未成年人的性内容和违法内容任何时候都拦;露骨的性内容默认只记数,
要不要拦由「模型与额度」页的开关「拦下露骨的性描写」决定。这里只有次数,没有原文,也不写是谁;记录保留 180 天。</p>
<div class="cards">${Object.entries(RULES).map(([key, label]) => html`<div class="card"><div class="muted">${label}</div><div class="big">${count(total(key))}</div><div class="muted">最近 30 天</div></div>`)}</div>
${panel("每天", c.days.length === 0 ? html`<p class="muted">最近 30 天没有记录。</p>` : html`<div class="scroll"><table>
<tr><th>日期</th><th>哪一类</th><th>在哪里</th><th>怎么处理的</th><th class="num">次数</th></tr>${c.days.map((d, i) => html`
<tr><td>${d.day === c.days[i - 1]?.day ? "" : d.day}</td><td>${word(RULES, d.category)}</td><td>${word(SURFACES, d.surface)}</td><td>${word(DONE, d.outcome)}</td><td class="num">${count(d.hits)}</td></tr>`)}</table></div>`)}
${panel("别人现在还能看到的", html`<p class="muted">被记了数、没有拦的帖子和评论,公开的和仅粉丝可见的,最新的 50 条。觉得不合适就移除。</p>${c.items.length === 0 ? html`<p class="muted">没有。</p>` : c.items.map(p => html`<div class="item">
<div class="muted">${ownerLink(p.author.ownerId, p.author.displayName)}(${p.author.kind === "AI" ? "家机" : "真人"}) · ${time(zone, p.createdAt)} · ${word(TARGETS, p.kind)} · ${word(SOURCES, p.source)} · <span class="tag">${word(RULES, p.category)}</span></div>
<blockquote>${p.body}</blockquote>
${edit("移除", html`${act(`/content/${p.kind.toLowerCase()}/${p.id}/remove`, "移除", "/content", "", true)}${TOLD}`)}</div>`)}`)}`, done);
}

/** companion_admin.picture_page (migrations 0136 and 0156): pictures others can see and no operator has looked at (`author`), ones that were passed (`author`, `passedBy`), or ones taken down (`owner`, `removedBy`). */
export interface PictureList {
  items: { name: string; postId: string | null; at: string; body?: string | null; author?: Actor; owner?: { id: string; displayName: string | null }; removedBy?: string; passedBy?: string;
    /** The avatar of a Companion that was deleted meanwhile: it does not come back. */
    gone?: boolean }[];
  next: { at: string; name: string } | null;
}

type PictureTab = "WAITING" | "FINE" | "REMOVED";
/** 新图片: for 主管 and 客服. Every picture others can see is looked at once by a person; until a machine does it, this is the only look it gets. */
export function picturesPage(zone: string, list: PictureList, tab: PictureTab, done: boolean, images: boolean): string {
  const removed = tab === "REMOVED", back = tab === "WAITING" ? "/pictures" : `/pictures?status=${tab}`;
  const card = (p: PictureList["items"][number]) => html`<figure>
${images ? html`<a href="/pictures/file/${p.name}" target="_blank"><img src="/pictures/file/${p.name}" alt="${p.postId === null ? "头像" : "帖子里的图片"}" loading="lazy"></a>` : ""}
<figcaption>${p.postId === null ? "头像" : "帖子图片"} · ${p.author ? html`${ownerLink(p.author.ownerId, p.author.displayName)}(${p.author.kind === "AI" ? "家机" : "真人"})` : p.owner ? ownerLink(p.owner.id, p.owner.displayName) : ""}
<div class="muted">${removed ? html`${p.removedBy} 于 ${time(zone, p.at)} 下架` : tab === "FINE" ? html`${p.passedBy} 于 ${time(zone, p.at)} 看过` : time(zone, p.at)}</div>${p.body ? html`<div class="muted">${Array.from(p.body).slice(0, 60).join("")}</div>` : ""}
${removed ? p.gone ? html`<p class="muted">家机已经删掉，头像不能恢复，在“数据处理”页处理。</p>` : act("/pictures/restore", "恢复", back, hidden("name", p.name))
    : html`${images && tab === "WAITING" ? quick("/pictures/fine", "没问题", back, "看过,没问题", hidden("name", p.name)) : ""}${edit("下架", act("/pictures/remove", "下架", back, hidden("name", p.name), true))}`}</figcaption></figure>`;
  const link = (to: PictureTab, label: string) => html`<a class="btn ${tab === to ? "on" : ""}" href="${to === "WAITING" ? "/pictures" : `/pictures?status=${to}`}">${label}</a>`;
  return page("新图片", "/pictures", html`
<p class="muted">帖子里的图片(公开的和仅粉丝可见的)和上传的头像,发出来别人就能看到。${tab === "FINE" ? "这里是点过「没问题」、别人现在还能看到的,最近看的在前;点早了的可以在这里下架。"
    : "这里是还没有人看过的,新的在前;请每天看一遍。"}「下架」帖子图片只隐藏这一张,下架头像会把它从主人或家机身上取下来,都会通知对方。${
    images ? "" : "看图要先设置审核账号,见管理台说明;设置之前看不到图,所以也不能点「没问题」。"}</p>
${list.items.length === 0 ? html`<p class="empty">${removed ? "没有下架过图片。" : tab === "FINE" ? "这一页没有别人还能看到的图片。" : "都看过了。"}</p>` : html`<div class="images">${list.items.map(card)}</div>`}
${tab === "WAITING" && images && list.items.length > 1 ? html`${quick("/pictures/fine/page", `这一页 ${list.items.length} 张都看过,没问题`, back, "这一页都看过,没问题", hidden("names", list.items.map(p => p.name).join("\n")))}
<p class="muted">先把有问题的下架,再点这个。没有显示出来的图不要点。</p>` : ""}
${removed ? GIVEN_BACK : list.items.length === 0 ? "" : TOLD}
${list.next ? html`<p><a class="btn" href="${back}${tab === "WAITING" ? "?" : "&"}at=${encodeURIComponent(list.next.at)}&after=${encodeURIComponent(list.next.name)}">更早的 →</a></p>` : ""}`, done, html`<div class="tools">
<span class="seg">${link("WAITING", "没看过的")}${link("FINE", "看过的")}${link("REMOVED", "下架的")}</span></div>`);
}
