/** Reading a private chat: asking for it, the requests, and the chat. */
import type { Member } from "./owners.ts";
import { html, word, time, count, name } from "./html.ts";
import { page, panel, edit, hidden, act, type Me } from "./shell.ts";

export interface ChatPage {
  chat: { id: string; ownerId: string; title: string | null; direct: boolean; members: Member[] };
  items: { id: string; companionId: string | null; body: string | null; action?: string | null; status: string; failure: string | null; createdAt: string }[];
  next: { at: string; id: string } | null;
}

const MESSAGE_STATUS: Readonly<Record<string, string>> = {
  PENDING: "(正在回复)", FAILED: "(回复失败)", BLOCKED: "(被安全扫描拦下)", PASSED: "(选择不说话)",
};
const ACTION_WORD: Readonly<Record<string, string>> = { WAVE: "(小家动作:挥手)", PAT_HEAD: "(小家动作:摸头)", HUG: "(小家动作:抱抱)", CUDDLE: "(小家动作:贴贴)" };

/** A request to read one private chat (migration 0096); EXPIRED: approved, and the time is up. */
export interface ChatAccess {
  id: string; chatId: string; ownerId: string; requestedBy: string; reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED"; decidedBy: string | null; decisionNote: string | null;
  decidedAt: string | null; expiresAt: string | null; createdAt: string; members: Member[];
}

const ACCESS_STATUS: Readonly<Record<string, string>> = { PENDING: "等主管批准", APPROVED: "已批准", REJECTED: "已拒绝", EXPIRED: "已过期" };

export function chatGatePage(zone: string, chatId: string, me: Me, requests: readonly ChatAccess[] = []): string {
  const read = html`<form class="act" method="post" action="/chats/${chatId}"><input type="hidden" name="back" value="/chats/${chatId}">
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
<button>查看</button></form>`;
  if (me.supervisor) return page("查看私聊", "/owners", html`<p>查看私聊内容需要填写原因。每次查看都会记入日志:谁、看了哪个会话、为什么。</p>${read}`);
  const mine = requests.find(r => r.chatId === chatId && (r.status === "PENDING" || r.status === "APPROVED"));
  return page("查看私聊", "/owners", mine?.status === "APPROVED"
    ? html`<p>主管已批准你查看这个会话,到 ${time(zone, mine.expiresAt)} 为止。每次查看仍要填原因,并记入日志。</p>${read}`
    : mine?.status === "PENDING"
      ? html`<p>你已经申请查看这个会话(${time(zone, mine.createdAt)}),正在等主管批准。批准后在这里或「私聊申请」页查看。</p>`
      : html`<p>客服查看私聊要先由主管批准:写明为什么需要看,主管批准后 ${String(me.limits.chatAccessHours)} 小时内可以查看这个会话。</p>
<form class="act" method="post" action="/chats/${chatId}/request"><input type="hidden" name="back" value="/chats/${chatId}">
<input name="reason" required maxlength="500" placeholder="为什么需要看(必填,主管会看到,也会记入日志)">${hidden("confirm", "yes")}
<button>申请查看</button></form>`);
}

export function accessPage(zone: string, me: Me, list: readonly ChatAccess[], done: boolean): string {
  const row = (r: ChatAccess) => html`<div class="card"><div class="report-head"><b>${r.requestedBy}</b>
<span class="tag ${r.status === "PENDING" ? "bad" : ""}">${word(ACCESS_STATUS, r.status)}</span><span class="muted">${time(zone, r.createdAt)}</span>
<a href="/owners/${r.ownerId}">看这个用户</a></div>
<div>会话:${r.members.map(m => name(m.displayName)).join("、") || "(没有成员)"} <span class="muted">${r.chatId}</span></div>
<div>申请原因:${r.reason}</div>
${r.decidedBy === null ? "" : html`<div class="muted">${r.decidedBy} 于 ${time(zone, r.decidedAt)} ${r.status === "REJECTED" ? "拒绝" : "批准"}:${r.decisionNote ?? ""}${
    r.expiresAt === null ? "" : html`,有效到 ${time(zone, r.expiresAt)}`}</div>`}
${r.status === "PENDING" && me.supervisor ? html`${act(`/access/${r.id}/approve`, "批准", "/access", "", true)}${act(`/access/${r.id}/reject`, "拒绝", "/access")}` : ""}
${r.status === "APPROVED" && r.requestedBy === me.login ? html`<p><a class="btn" href="/chats/${r.chatId}">去查看</a></p>` : ""}</div>`;
  const l = me.limits;
  return page(me.supervisor ? "私聊申请与客服权限" : "我的私聊申请", "/access", html`
${list.length === 0 ? html`<p class="empty">${me.supervisor ? "没有等待批准的申请。" : "你还没有申请过。"}</p>` : ""}
${list.map(row)}
${panel("客服的限制", html`<p>客服查看私聊要主管批准,批准后 <b>${String(l.chatAccessHours)}</b> 小时内有效;给主人加减积分每次最多 <b>${count(l.creditsPerAction)}</b>,每天(UTC)合计最多 <b>${count(l.creditsPerDay)}</b>。主管不受这些限制。</p>
${me.supervisor ? edit("修改限制", act("/access/limits", "保存", "/access", html`<label>每次积分最多<input name="perAction" required inputmode="numeric" size="8" value="${String(l.creditsPerAction)}"></label>
<label>每天积分最多<input name="perDay" required inputmode="numeric" size="8" value="${String(l.creditsPerDay)}"></label>
<label>私聊批准有效(小时)<input name="hours" required inputmode="numeric" size="4" value="${String(l.chatAccessHours)}"></label>`))
    : html`<p class="muted">你今天已经加减了 ${count(me.creditsToday)} 积分。</p>`}
<p class="muted">加一位客服:在数据库里建一个属于 companion_support 的账号,再把他的 Tailscale 账号和这个数据库账号加进后台的运营名单(见管理台说明)。</p>`)}`, done);
}

export function chatPage(zone: string, chat: ChatPage, reason: string): string {
  const names = new Map(chat.chat.members.map(m => [m.companionId, name(m.displayName)]));
  const speaker = (id: string | null) => id === null ? "主人" : names.get(id) ?? "(已离开的家机)";
  return page(`私聊:${chat.chat.title ?? (chat.chat.direct ? "一对一" : "群聊")}`, "/owners", html`
<p><a href="/owners/${chat.chat.ownerId}">← 回到这个用户</a> · 成员:${chat.chat.members.map(m => name(m.displayName)).join("、")}</p>
<p class="muted">本次查看已记入日志,原因:${reason}</p>
${chat.next === null ? html`<p class="muted">已经是最早的消息。</p>` : html`<form method="post" action="/chats/${chat.chat.id}">
<input type="hidden" name="back" value="/chats/${chat.chat.id}"><input type="hidden" name="reason" value="${reason}">
<input type="hidden" name="at" value="${chat.next.at}">
<input type="hidden" name="id" value="${chat.next.id}"><button>更早的消息</button></form>`}
<div class="card thread">${chat.items.length === 0 ? html`<span class="muted">没有消息。</span>` : [...chat.items].reverse().map(m => html`
<div class="msg${m.companionId === null ? " me" : ""}"><b>${speaker(m.companionId)}</b>
<pre>${m.body ?? html`<span class="muted">${m.action ? word(ACTION_WORD, m.action)
  : `${word(MESSAGE_STATUS, m.status)}${m.failure === null ? "" : ` ${m.failure}`}`}</span>`}</pre><span class="muted">${time(zone, m.createdAt)}</span></div>`)}</div>`);
}
