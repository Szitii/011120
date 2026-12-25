/** 客服对话 and 公告. */
import { Safe, html, word, time, name, waited } from "./html.ts";
import { page, panel, edit, hidden, act, quick } from "./shell.ts";
import { PLATFORMS } from "./words.ts";

/** companion_admin.feedback_page (migration 0100): one conversation per Owner, its latest 100 messages (more: there are older ones). */
export interface FeedbackThread {
  id: string; status: "OPEN" | "CLOSED"; waiting: boolean; appVersion: string | null; platform: string | null; createdAt: string; updatedAt: string;
  owner: { id: string; email: string | null; displayName: string | null; status: string } | null;
  more?: boolean;
  /** Since when they wait for an answer (since migration 0156); null: they do not. */
  waitingSince?: string | null;
  /** null: a thread nobody has written in yet (an Owner who only marked the official chat as read has one). */
  messages: { id: string; author: "OWNER" | "TEAM" | "NOTICE"; operator: string | null; body: string; createdAt: string }[] | null;
}
const AUTHORS = (m: NonNullable<FeedbackThread["messages"]>[number]) => m.author === "OWNER" ? "用户" : m.author === "NOTICE" ? `系统通知(${m.operator})` : `我们(${m.operator})`;
export interface FeedbackQueue { waiting: number; items: FeedbackThread[]; next?: { at: string; id: string } | null }

function feedbackCard(zone: string, now: Date, f: FeedbackThread, back: string, open: boolean): Safe {
  const who = f.owner === null ? html`<span class="muted">(账号已删除)</span>` : html`${f.owner.email ?? name(f.owner.displayName)}`;
  const messages = f.messages ?? [];
  // Of somebody who waits: what they said last, not the notice that came after.
  const last = (f.waiting ? messages.findLast(m => m.author === "OWNER") : undefined) ?? messages.at(-1);
  return html`<details class="card fb" id="f-${f.id}"${open ? " open" : ""}><summary><b>${who}</b>${f.waiting && f.status === "OPEN" ? html`<span class="tag bad">${f.waitingSince ? `等了 ${waited(f.waitingSince, now)}` : "等回复"}</span>` : ""}
<span class="peek">${last === undefined ? "" : `${last.author === "OWNER" ? "" : last.author === "NOTICE" ? "通知:" : "我们:"}${Array.from(last.body).slice(0, 60).join("")}`}</span><span class="muted">${time(zone, f.updatedAt)}</span></summary>
<div class="report-head"><span class="muted">${[f.platform === null ? "" : word(PLATFORMS, f.platform),
    f.appVersion === null ? "" : `版本 ${f.appVersion}`, `开始于 ${time(zone, f.createdAt)}`].filter(x => x !== "").join(" · ")}</span>
${f.owner === null ? "" : html`<a href="/owners/${f.owner.id}">看这个用户</a>`}
${f.status === "OPEN" ? quick(`/feedback/${f.id}/close`, "关闭", back, "关闭反馈", "", false)
    : quick(`/feedback/${f.id}/reopen`, "重新打开", back, "重新打开反馈", "", false)}</div>
<div class="thread">${f.more ? html`<p class="muted">只显示最近 100 条。</p>` : ""}${messages.map(m => html`<div class="msg${m.author === "OWNER" ? "" : " me"}"><b>${AUTHORS(m)}</b>
<pre>${m.body}</pre><span class="muted">${time(zone, m.createdAt)}</span></div>`)}</div>
<form class="reply" method="post" action="/feedback/${f.id}/reply">${hidden("back", `${back}&open=${f.id}`)}${hidden("reason", "回复反馈")}${hidden("confirm", "yes")}
<textarea name="body" required maxlength="2000" rows="2" placeholder="回复用户(对方在 App 里能看到)" aria-label="回复内容"></textarea>
<div class="row"><label><input type="checkbox" name="close" value="yes"> 回复后关闭</label><button>回复</button></div></form></details>`;
}

/** One line per thread; a click opens it. Who waits for an answer: the longest first; every other list: newest activity first. `open` is the thread just answered. */
export function feedbackPage(zone: string, now: Date, queue: FeedbackQueue, state: "OPEN" | "CLOSED", done: boolean, open: string | null = null,
  waitingOnly = false): string {
  const back = `/feedback?status=${state}${waitingOnly ? "&waiting=1" : ""}`;
  return page("客服对话", "/feedback", html`
${queue.items.length === 0 ? html`<p class="empty">${waitingOnly ? "没有人在等回复。" : state === "OPEN" ? "没有待处理的对话。" : "还没有关闭的对话。"}</p>` : ""}
${queue.items.map(f => feedbackCard(zone, now, f, back, f.id === open || queue.items.length === 1))}
${queue.next ? html`<p><a class="btn" href="${back}&at=${encodeURIComponent(queue.next.at)}&after=${queue.next.id}">下一页 →</a></p>` : ""}
<p class="muted">${waitingOnly ? "等得最久的在最前面。中间来的系统通知不算回复。" : ""}每个用户和我们只有一条对话(App 里的官方对话):用户写的话、我们的回复、系统通知(处罚、举报结果)都在里面,公告不在这里显示。你的回复用户能看到,标为人工客服(不显示是谁回的);用户再说一句,关闭的对话会自动重新打开。要主动找某个用户,在「用户与聊天」里打开他,点「给 TA 发消息」。</p>`, done, html`<div class="tools">
<span class="seg"><a class="btn ${state === "OPEN" && waitingOnly ? "on" : ""}" href="/feedback?status=OPEN&waiting=1">等回复(${queue.waiting})</a>
<a class="btn ${state === "OPEN" && !waitingOnly ? "on" : ""}" href="/feedback?status=OPEN">未关闭</a>
<a class="btn ${state === "CLOSED" ? "on" : ""}" href="/feedback?status=CLOSED">已关闭</a></span></div>`);
}

// ---------- 公告 ----------

/** companion_admin.announcements (migration 0100): the latest 50, running or not. */
export interface Announcement {
  id: string; body: string; operator: string; createdAt: string; endsAt: string | null; withdrawnAt: string | null; withdrawnBy: string | null; live: boolean;
}

/** What the team said to everyone; a 主管 publishes and withdraws, a 客服 reads. */
export function announcementsPage(zone: string, items: readonly Announcement[], supervisor: boolean, done: boolean): string {
  const state = (a: Announcement) => a.withdrawnAt !== null ? html`<span class="tag">${a.withdrawnBy} 于 ${time(zone, a.withdrawnAt)} 撤回</span>`
    : a.live ? html`<span class="tag good">显示中${a.endsAt === null ? "" : `,到 ${time(zone, a.endsAt)}`}</span>`
    : html`<span class="tag">${time(zone, a.endsAt)} 已结束</span>`;
  return page("公告", "/announcements", html`
${supervisor ? panel("发布公告", html`<form class="reply" method="post" action="/announcements">${hidden("back", "/announcements")}
<textarea name="body" required maxlength="2000" rows="4" placeholder="所有用户都会在 App 的官方对话里看到(标为公告)" aria-label="公告内容"></textarea>
<div class="row"><label>显示几天<input name="days" inputmode="numeric" size="4" placeholder="不填=一直显示"></label>
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
<label><input type="checkbox" name="confirm" value="yes" required> 确认发给所有用户</label><button>发布</button></div></form>
<p class="muted">发布后马上对所有用户可见(也包括之后注册、在显示期内打开 App 的人),算作一条未读。撤回后谁都看不到了,但已经看到的人可能记得。</p>`) : ""}
${items.length === 0 ? html`<p class="empty">还没有发过公告。</p>` : ""}
${items.map(a => html`<div class="card"><div class="report-head"><b>${a.operator}</b>${state(a)}<span class="muted">${time(zone, a.createdAt)}</span></div>
<pre>${a.body}</pre>
${supervisor && a.live ? edit("撤回", act(`/announcements/${a.id}/withdraw`, "撤回", "/announcements", "", true)) : ""}</div>`)}
${supervisor ? "" : html`<p class="muted">公告只有主管能发布和撤回。</p>`}`, done);
}
