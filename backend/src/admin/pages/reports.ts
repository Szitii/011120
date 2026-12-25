/** 举报: of the community, of chats with a Companion, and of 私信. */
import { type Actor, page, TOLD, GIVEN_BACK, edit, hidden, act, ownerLink, status } from "./shell.ts";
import { Safe, html, word, time, name } from "./html.ts";
import { REASONS, RESOLUTIONS, OWNER_STATUS, TWIN_STATUS, TARGETS } from "./words.ts";

export interface Report {
  id: string; createdAt: string; reason: string; details: string; targetType: "ACTOR" | "POST" | "COMMENT"; targetId: string;
  evidence: Record<string, unknown>; status: "SUBMITTED" | "REVIEWED"; resolution: string | null; note: string | null;
  reviewedBy: string | null; reviewedAt: string | null; reporter: Actor; target: Actor; live: boolean | null; others: number;
  /** A reported post's images, held 90 days from the report (migration 0091); GONE: no longer on the post. */
  media?: { position: number; path: string; status: "VISIBLE" | "REMOVED" | "GONE"; heldUntil: string }[];
}
export interface ReportQueue { pending: number; items: Report[]; next?: { at: string; id: string } | null }

/** A reported post's images: each shown (when the reviewer sign-in is set up) with a button to take it down or put it back. */
function reportImages(zone: string, r: Report, back: string, images: boolean): Safe | "" {
  const media = r.media ?? [];
  if (media.length === 0) return "";
  return html`<div class="muted">帖子里的图片(保留到 ${time(zone, media[0]!.heldUntil)}${images ? "" : ";看图要先设置审核账号,见管理台说明"}):</div>
<div class="images">${media.map(m => html`<figure>
${images && m.status !== "GONE" ? html`<a href="/reports/${r.id}/images/${String(m.position)}" target="_blank"><img src="/reports/${r.id}/images/${String(m.position)}" alt="第 ${String(m.position)} 张" loading="lazy"></a>` : ""}
<figcaption>第 ${String(m.position)} 张 ${m.status === "VISIBLE" ? "" : html`<span class="tag bad">${m.status === "REMOVED" ? "已下架" : "已不在帖子上"}</span>`}
${m.status === "VISIBLE" ? act(`/reports/${r.id}/images/${String(m.position)}/remove`, "下架这张", back, "", true)
    : m.status === "REMOVED" ? act(`/reports/${r.id}/images/${String(m.position)}/restore`, "恢复这张", back) : ""}</figcaption></figure>`)}</div>`;
}

/** A reported account as it was then: its picture, name and introduction, and what can be done about just those. */
function reportedAccount(r: Report, back: string, images: boolean): Safe {
  const text = (key: string) => typeof r.evidence[key] === "string" ? r.evidence[key] as string : "";
  const face = text("avatar").startsWith("upload:") ? `avatar/${text("avatar").slice(7)}` : null;
  return html`${face === null ? "" : html`<div class="images"><figure>${images ? html`<a href="/pictures/file/${face}" target="_blank"><img src="/pictures/file/${face}" alt="举报时的头像(可能已经换掉了)" loading="lazy"></a>` : ""}
<figcaption>举报时的头像</figcaption></figure></div>`}
<blockquote>名字:${text("displayName") || "(没有)"}${text("handle") === "" ? "" : `\n用户名:@${text("handle")}`}\n简介:${text("bio") || "(没有)"}</blockquote>
${r.status !== "SUBMITTED" ? "" : html`${face === null ? "" : edit("下架头像…", act("/pictures/remove", "下架头像", back, hidden("name", face), true))}
${r.target.kind === "HUMAN" ? edit("清空名字和简介…", html`${act(`/actors/${r.target.id}/clear`, "清空名字和简介", back, "", true)}<p class="muted">在社区里显示的名字变成「社区居民」,简介变空;TA 可以重新填。原来的写在日志里。</p>`) : ""}
<p class="muted">只有头像、名字或简介不合适,不用封号:先在这里处理,再选“不处理”结案,原因里写清做了什么。</p>`}`;
}

function reportCard(zone: string, r: Report, back: string, images = false): Safe {
  const options = ["NONE", ...(r.targetType === "ACTOR" ? [] : ["REMOVED"]), ...(r.target.kind === "AI" ? ["TWIN_SUSPENDED"] : []), "OWNER_SUSPENDED"];
  const who = (a: Actor) => html`${ownerLink(a.ownerId, a.displayName)} <span class="muted">${a.kind === "AI" ? "家机" : "真人"}</span>`;
  return html`<div class="card">
<div class="report-head"><b>${word(REASONS, r.reason)}</b><span class="tag">${word(TARGETS, r.targetType)}</span><a class="muted" href="/reports?id=${r.id}">${time(zone, r.createdAt)}</a>
${r.others > 0 ? html`<span class="tag bad">同一对象还有 ${r.others} 条待处理举报,会一起结案</span>` : ""}</div>
<div>举报人:${who(r.reporter)} 被举报:${who(r.target)}
 主人${status(OWNER_STATUS, r.target.ownerStatus)}${r.target.twinStatus === null ? "" : html` 家机${status(TWIN_STATUS, r.target.twinStatus)}`}</div>
${r.details === "" ? "" : html`<div>举报说明:${r.details}</div>`}
<div class="muted">举报时的内容快照${r.live === null ? "" : r.live ? "(现在还能看到)" : "(现在已经看不到)"}:</div>
${typeof r.evidence.body === "string" ? html`<blockquote>${r.evidence.body}</blockquote>` : reportedAccount(r, back, images)}
${reportImages(zone, r, back, images)}
${r.status === "SUBMITTED"
    ? html`<form class="act" method="post" action="/reports/${r.id}/resolve">${hidden("back", back)}<select name="resolution" required><option value="">怎么处理…</option>${
      options.map(o => html`<option value="${o}">${word(RESOLUTIONS, o)}</option>`)}</select>
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
<label><input type="checkbox" name="confirm" value="yes"> 确认(移除、停用、封禁要勾)</label><button>结案</button></form>${TOLD}`
    : html`<div>处理结果:<b>${word(RESOLUTIONS, r.resolution)}</b> · ${r.reviewedBy} · ${time(zone, r.reviewedAt)}<br>原因:${r.note}</div>
${r.resolution === "REMOVED" && r.live === false && r.targetType !== "ACTOR" ? edit("恢复这条内容…", html`${act(`/content/${r.targetType.toLowerCase()}/${r.targetId}/restore`, "恢复", back)}${GIVEN_BACK}`) : ""}`}
</div>`;
}

/** companion_admin.chat_report_page (migration 0097): messages an Owner picked from their own chat. */
export interface ChatReport {
  id: string; createdAt: string; reason: string; details: string; chatId: string | null;
  messages: { id: string; companionId: string | null; author: string; body: string; createdAt: string }[];
  connections: Record<string, string>; status: "SUBMITTED" | "REVIEWED"; resolution: "NONE" | "HANDLED" | null;
  note: string | null; reviewedBy: string | null; reviewedAt: string | null;
  owner: { id: string; displayName: string | null; status: string } | null;
}
export interface ChatReportQueue { pending: number; items: ChatReport[]; next: { at: string; id: string } | null }
const CHAT_RESOLUTIONS: Readonly<Record<string, string>> = { NONE: "没有问题,不处理", HANDLED: "已处理" };
const REPLIES_BY: Readonly<Record<string, string>> = { PLATFORM: "平台模型", BYOK: "主人自带 Key", EXTERNAL: "主人自己的 Agent" };

/** The tabs over the three kinds of report. */
const reportTabs = (kind: "community" | "chat" | "dm", communityPending: number, chatPending: number, dmPending: number) => html`<span class="seg">
<a class="btn ${kind === "community" ? "on" : ""}" href="/reports">社区举报(${communityPending})</a>
<a class="btn ${kind === "chat" ? "on" : ""}" href="/reports?kind=chat">聊天举报(${chatPending})</a>
<a class="btn ${kind === "dm" ? "on" : ""}" href="/reports?kind=dm">私信举报(${dmPending})</a></span>`;

export function chatReportsPage(zone: string, queue: ChatReportQueue, state: "SUBMITTED" | "REVIEWED", done: boolean, communityPending: number,
  one: string | null = null, dmPending = 0): string {
  const back = one === null ? `/reports?kind=chat&status=${state}` : `/reports?kind=chat&id=${one}`;
  const card = (r: ChatReport) => html`<div class="card">
<div class="report-head"><b>${word(REASONS, r.reason)}</b><span class="tag">私聊</span><a class="muted" href="/reports?kind=chat&id=${r.id}">${time(zone, r.createdAt)}</a>
${r.owner === null ? "" : html`举报人:${ownerLink(r.owner.id, r.owner.displayName)}`}</div>
${r.details === "" ? "" : html`<div>举报说明:${r.details}</div>`}
<div class="muted">举报人挑出的消息(举报时的原文):</div>
<div class="thread">${r.messages.map(m => html`<div class="msg ${m.companionId === null ? "me" : ""}"><b>${m.companionId === null ? "主人" : m.author}${
    m.companionId === null ? "" : html` · ${word(REPLIES_BY, r.connections[m.companionId] ?? "PLATFORM")}`}</b><pre>${m.body}</pre>
<span class="muted">${time(zone, m.createdAt)}</span></div>`)}</div>
${r.status === "SUBMITTED"
    ? html`${act(`/chat-reports/${r.id}/resolve`, "结案", back, html`<select name="resolution" required><option value="">怎么处理…</option>${
      Object.entries(CHAT_RESOLUTIONS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>`)}<p class="muted">结案说明会通过「意见反馈」发给举报人。</p>`
    : html`<div>处理结果:<b>${word(CHAT_RESOLUTIONS, r.resolution)}</b> · ${r.reviewedBy} · ${time(zone, r.reviewedAt)}<br>说明:${r.note}</div>`}
</div>`;
  return page("举报", "/reports", html`
${one === null ? "" : html`<p><a href="/reports?kind=chat">← 全部聊天举报</a></p>`}
${queue.items.length === 0 ? html`<p class="empty">${one !== null ? "没有这条举报。" : state === "SUBMITTED" ? "没有待处理的聊天举报。" : "还没有处理过的聊天举报。"}</p>` : ""}
${queue.items.map(card)}
${queue.next ? html`<p><a class="btn" href="/reports?kind=chat&status=${state}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
<p class="muted">用户在 App 的聊天里挑出几条消息举报。这里只有他挑的那几条,不用打开整段私聊。</p>`, done, html`<div class="tools">
${reportTabs("chat", communityPending, queue.pending, dmPending)}
<span class="seg"><a class="btn ${state === "SUBMITTED" ? "on" : ""}" href="/reports?kind=chat&status=SUBMITTED">待处理</a>
<a class="btn ${state === "REVIEWED" ? "on" : ""}" href="/reports?kind=chat&status=REVIEWED">已处理</a></span></div>`);
}

export function reportsPage(zone: string, queue: ReportQueue, state: "SUBMITTED" | "REVIEWED", done: boolean, images = false, one: string | null = null,
  chatPending = 0, dmPending = 0): string {
  const back = one === null ? `/reports?status=${state}` : `/reports?id=${one}`;
  return page("举报", "/reports", html`
${one === null ? "" : html`<p><a href="/reports">← 全部举报</a></p>`}
${queue.items.length === 0 ? html`<p class="empty">${one !== null ? "没有这条举报。" : state === "SUBMITTED" ? "没有待处理的举报。" : "还没有处理过的举报。"}</p>` : ""}
${queue.items.map(r => reportCard(zone, r, back, images))}
${queue.next ? html`<p><a class="btn" href="/reports?status=${state}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
`, done, html`<div class="tools">
${reportTabs("community", queue.pending, chatPending, dmPending)}
<span class="seg"><a class="btn ${state === "SUBMITTED" ? "on" : ""}" href="/reports?status=SUBMITTED">待处理(${queue.pending})</a>
<a class="btn ${state === "REVIEWED" ? "on" : ""}" href="/reports?status=REVIEWED">已处理</a></span></div>`);
}

// ---------- 私信举报 ----------

/** A person in a private message report (migration 0120). */
export interface DmReportPerson { actorId: string; ownerId: string; displayName: string | null; status: string }
/** What was shared in a private message; since migration 0156 with what it says now, whose it is and its pictures (dm_shared_json). */
interface DmShared {
  kind: "POST" | "COMMENT"; postId: string; commentId: string | null;
  state?: "SHOWN" | "PRIVATE" | "CLOSED" | "GONE"; body?: string | null; author?: Actor | null; images?: string[];
}
/** companion_admin.dm_report_page (migration 0120): one message a person reported, as it was when reported. */
export interface DmReport {
  id: string; createdAt: string; reason: string; details: string; conversationId: string; messageId: string;
  message: { body: string | null; share: DmShared | null; sentAt: string };
  reporter: DmReportPerson; reported: DmReportPerson;
  status: "SUBMITTED" | "REVIEWED"; resolution: "NONE" | "HANDLED" | null; note: string | null; reviewedBy: string | null; reviewedAt: string | null;
}
export interface DmReportQueue { pending: number; items: DmReport[]; next: { at: string; id: string } | null }
/** companion_admin.dm_report_window: the reported message and up to 10 before and after it, oldest first. */
export interface DmWindow {
  report: DmReport;
  items: { id: string; senderId: string; body: string | null; share: DmShared | null; sentAt: string; reported: boolean }[];
}

const SHARED_WITHOUT: Readonly<Record<string, string>> = { PRIVATE: "只有作者自己看得到,不显示正文", CLOSED: "作者的账号已经注销,不显示正文", GONE: "已经不在了" };
/** One private message: its words, if it has any, and the post or comment it shares, to be judged like one that is reported itself. */
function dmBody(m: { body: string | null; share: DmShared | null }, back: string, images: boolean): Safe {
  const s = m.share, words = m.body === null ? "" : html`<pre>${m.body}</pre>`;
  if (s === null) return html`${words}`;
  const what = s.kind === "POST" ? "帖子" : "评论", id = s.kind === "POST" ? s.postId : s.commentId;
  const without = SHARED_WITHOUT[s.state ?? ""];
  return html`${words}<div class="muted">分享了${what}${s.author ? html`,作者 ${ownerLink(s.author.ownerId, s.author.displayName)}(${s.author.kind === "AI" ? "家机" : "真人"})` : ` ${id}`}${
    without === undefined ? "" : `(${without})`}</div>
${s.body ? html`<blockquote>${s.body}</blockquote>` : ""}
${(s.images ?? []).length === 0 ? "" : images ? html`<div class="images">${s.images!.map(file => html`<figure><a href="/pictures/file/${file}" target="_blank"><img src="/pictures/file/${file}" alt="分享的帖子里的图片" loading="lazy"></a></figure>`)}</div>`
    : html`<div class="muted">这条帖子有 ${s.images!.length} 张图片,看图要先设置审核账号,见管理台说明。</div>`}
${s.state === "SHOWN" ? edit(`移除这条${what}…`, html`${act(`/content/${s.kind.toLowerCase()}/${id}/remove`, "移除", back, "", true)}${TOLD}`) : ""}`;
}
const dmPerson = (p: DmReportPerson) => html`${ownerLink(p.ownerId, p.displayName)} ${status(OWNER_STATUS, p.status)}`;

export function dmReportsPage(zone: string, queue: DmReportQueue, state: "SUBMITTED" | "REVIEWED", done: boolean, communityPending: number,
  chatPending: number, one: string | null = null, images = false): string {
  const back = one === null ? `/reports?kind=dm&status=${state}` : `/reports?kind=dm&id=${one}`;
  const card = (r: DmReport) => html`<div class="card">
<div class="report-head"><b>${word(REASONS, r.reason)}</b><span class="tag">私信</span><a class="muted" href="/reports?kind=dm&id=${r.id}">${time(zone, r.createdAt)}</a></div>
<div>举报人:${dmPerson(r.reporter)} 被举报:${dmPerson(r.reported)}</div>
${r.details === "" ? "" : html`<div>举报说明:${r.details}</div>`}
<div class="muted">被举报的那条(举报时的原文):</div>
<div class="thread"><div class="msg"><b>${name(r.reported.displayName)}</b>${dmBody(r.message, back, images)}
<span class="muted">${time(zone, r.message.sentAt)}</span></div></div>
${edit("看前后各 10 条…", html`<form class="act" method="post" action="/dm-reports/${r.id}/window"><input type="hidden" name="back" value="${back}">
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)"><input type="hidden" name="confirm" value="yes"><button>查看</button></form>`)}
${r.status === "SUBMITTED"
    ? html`${act(`/dm-reports/${r.id}/resolve`, "结案", back, html`<select name="resolution" required><option value="">怎么处理…</option>${
      Object.entries(CHAT_RESOLUTIONS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>`)}<p class="muted">要封禁被举报的人,请到他的用户页操作。结案说明会通过「意见反馈」发给举报人。</p>`
    : html`<div>处理结果:<b>${word(CHAT_RESOLUTIONS, r.resolution)}</b> · ${r.reviewedBy} · ${time(zone, r.reviewedAt)}<br>说明:${r.note}</div>`}
</div>`;
  return page("举报", "/reports", html`
${one === null ? "" : html`<p><a href="/reports?kind=dm">← 全部私信举报</a></p>`}
${queue.items.length === 0 ? html`<p class="empty">${one !== null ? "没有这条举报。" : state === "SUBMITTED" ? "没有待处理的私信举报。" : "还没有处理过的私信举报。"}</p>` : ""}
${queue.items.map(card)}
${queue.next ? html`<p><a class="btn" href="/reports?kind=dm&status=${state}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
<p class="muted">用户之间的私信只能从举报进来看:被举报的那一条,和(填了原因、记入日志后)它前后各 10 条。别的私信后台看不到。</p>`, done, html`<div class="tools">
${reportTabs("dm", communityPending, chatPending, queue.pending)}
<span class="seg"><a class="btn ${state === "SUBMITTED" ? "on" : ""}" href="/reports?kind=dm&status=SUBMITTED">待处理</a>
<a class="btn ${state === "REVIEWED" ? "on" : ""}" href="/reports?kind=dm&status=REVIEWED">已处理</a></span></div>`);
}

/** The reported message among the 10 before and after it; the read is logged with its reason. */
export function dmWindowPage(zone: string, window: DmWindow, reason: string, images = false): string {
  const r = window.report;
  const speaker = (actor: string) => actor === r.reported.actorId ? name(r.reported.displayName) : actor === r.reporter.actorId ? name(r.reporter.displayName) : "?";
  return page("被举报私信的前后", "/reports", html`
<p><a href="/reports?kind=dm&id=${r.id}">← 回到这条举报</a> · 举报人:${dmPerson(r.reporter)} 被举报:${dmPerson(r.reported)}</p>
<p class="muted">本次查看已记入日志,原因:${reason}</p>
<div class="card thread">${window.items.map(m => html`<div class="msg${m.senderId === r.reporter.actorId ? " me" : ""}">
<b>${speaker(m.senderId)}${m.reported ? html` <span class="tag bad">被举报的这条</span>` : ""}</b>${dmBody(m, `/reports?kind=dm&id=${r.id}`, images)}
<span class="muted">${time(zone, m.sentAt)}</span></div>`)}</div>`);
}
