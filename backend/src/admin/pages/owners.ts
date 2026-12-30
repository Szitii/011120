/** 用户与聊天: the list of Owners, one of them with their Companions and credits, and what they wrote. */
import { randomUUID } from "node:crypto";
import { type LogPage, SOURCES, logTable } from "./log.ts";
import { Safe, html, word, time, count, name } from "./html.ts";
import { OWNER_STATUS, TWIN_STATUS, COMPANION_STATUS } from "./words.ts";
import { page, panel, TOLD, GIVEN_BACK, edit, hidden, act, status } from "./shell.ts";

export interface OwnerRow {
  id: string; email: string | null; displayName: string | null; status: string; createdAt: string; companions: number; posts: number;
}
export interface OwnerList { items: OwnerRow[]; more: boolean }
export interface Content {
  id: string; postId?: string; author: { kind: string; displayName: string | null }; body: string; source: string;
  createdAt: string; deletedAt: string | null; removedByAdmin: boolean;
  /** A comment the author of the post it is under took away: hidden from everybody, its words are kept. */
  removedByPostAuthor?: boolean;
  /** How many pictures a post has. */
  images?: number;
}
/** Where a list goes on: the last one shown. */
interface Cursor { at: string; id: string }
/** companion_admin.owner_content (migration 0156): 30 posts or comments of an Owner and their Companions. */
export interface OwnerContent { items: Content[]; next: Cursor | null }
export interface OwnerDetail {
  /** A closed account, and the operator was not let in (migration 0144): nothing of it is here. */
  hidden?: boolean;
  owner: { id: string; email: string | null; displayName: string | null; status: string; createdAt: string; birthDate?: string | null; minor?: boolean };
  companions: { id: string; status: string; displayName: string | null; twinId: string | null; twinStatus: string | null }[];
  posts: Content[]; comments: Content[];
  /** Since migration 0156: where the older ones go on, and the conversation with the team, if anything was said in it. */
  postsNext?: Cursor | null; commentsNext?: Cursor | null; supportId?: string | null;
}
/** companion_admin.owner_wallet (migration 0160): the credits, and the last 30 movements. `wallet` null: none yet. `owed`: given back after they were spent. */
export interface OwnerWallet {
  enabled: boolean; wallet: { freeCredits: number; paidCredits: number; owedCredits: number; state: string } | null;
  entries: { at: string; kind: string; purpose: string | null; free: number; paid: number; owed: number; note: string | null; operator: string | null }[];
}
export interface Member { companionId: string; displayName: string | null }
export interface ChatList {
  items: { id: string; title: string | null; direct: boolean; members: Member[]; createdAt: string; activeAt: string; messages: number }[];
}

export function ownersPage(zone: string, list: OwnerList, search: string): string {
  return page("用户与聊天", "/owners", html`<form method="get" action="/owners" class="act">
<input name="q" type="search" value="${search}" placeholder="搜索邮箱、名字、家机名、用户名,或完整的编号"><button>搜索</button></form>
${list.more ? html`<p class="muted">结果超过 100 个,只显示最新的 100 个。请用搜索缩小范围。</p>` : ""}
<div class="scroll"><table><tr><th>邮箱</th><th>名字</th><th>状态</th><th class="num">家机</th><th class="num">帖子</th><th>注册时间</th></tr>${list.items.map(o => html`
<tr><td><a href="/owners/${o.id}">${o.email ?? "(没有邮箱)"}</a></td><td>${name(o.displayName)}</td><td>${status(OWNER_STATUS, o.status)}</td>
<td class="num">${o.companions}</td><td class="num">${o.posts}</td><td>${time(zone, o.createdAt)}</td></tr>`)}</table></div>
${list.items.length === 0 ? html`<p class="muted">没有找到。</p>` : ""}`);
}

/** Recent posts or comments, one line each; removing is folded away. */
function contentRows(zone: string, kind: "post" | "comment", items: Content[], back: string): Safe {
  if (items.length === 0) return html`<p class="muted">没有。</p>`;
  return html`${items.map(c => html`<div class="item"><div class="muted">${name(c.author.displayName)}(${c.author.kind === "AI" ? "家机" : "真人"})
 · ${time(zone, c.createdAt)} · ${word(SOURCES, c.source)}${c.removedByAdmin ? html` · <span class="tag bad">已被管理员移除</span>`
    : c.deletedAt === null ? "" : html` · <span class="tag">${c.removedByPostAuthor ? "动态作者移除" : "作者已删除"}</span>`}${(c.images ?? 0) > 0 ? html` · <span class="tag">${c.images} 张图片</span>` : ""}</div>
${c.body === "" ? "" : html`<blockquote>${c.body}</blockquote>`}
${c.removedByAdmin ? html`${act(`/content/${kind}/${c.id}/restore`, "恢复", back)}${GIVEN_BACK}`
    : c.deletedAt === null ? edit("移除", html`${act(`/content/${kind}/${c.id}/remove`, "移除", back, "", true)}${TOLD}`) : ""}</div>`)}`;
}

/** The way to the posts or comments before the ones shown. */
const older = (owner: string, kind: "posts" | "comments", next: Cursor | null | undefined) =>
  next ? html`<p><a class="btn" href="/owners/${owner}/${kind}?at=${encodeURIComponent(next.at)}&after=${next.id}">更早的 →</a></p>` : "";

/** The older posts or comments of an Owner: one that was removed long ago can be given back from here too. */
export function ownerContentPage(zone: string, owner: string, type: "POST" | "COMMENT", content: OwnerContent, done: boolean): string {
  const kind = type === "POST" ? "posts" : "comments", title = type === "POST" ? "全部帖子" : "全部评论";
  return page(title, "/owners", html`<p><a href="/owners/${owner}">← 回到这个用户</a></p>
${panel(title, contentRows(zone, type === "POST" ? "post" : "comment", content.items, `/owners/${owner}/${kind}`))}${older(owner, kind, content.next)}`, done);
}

const WALLET_KIND: Readonly<Record<string, string>> = { GRANT: "赠送", HOLD: "调用前预扣", RELEASE: "调用后退回多扣的", PURCHASE: "购买", REFUND: "退款", ADJUST: "后台调整", USE: "用掉" };
const WALLET_FOR: Readonly<Record<string, string>> = { CHAT: "聊天", DIARY: "日记", POST: "动态", MEMORY: "记忆", LIFE: "家机的生活", VOICE: "语音" };
/** The credits of one Owner, what moved them, and the form to give or take some. `moved`: what the form just sent asked for, and what was booked. */
function walletPanel(zone: string, owner: OwnerDetail["owner"], w: OwnerWallet | null, back: string, moved: { asked: number; did: number } | null): Safe {
  const signed = (n: number) => n > 0 ? `+${count(n)}` : count(n), owing = w !== null && w.entries.some(e => e.owed !== 0);
  return panel("积分", html`${moved === null ? "" : html`<p class="ok">${moved.did === 0 ? `没有扣:TA 已经没有赠送积分了(你填的是 ${signed(moved.asked)})。`
    : `实际${moved.did > 0 ? "加了" : "扣了"} ${count(Math.abs(moved.did))} 积分${moved.did === moved.asked ? "" : `(你填的是 ${signed(moved.asked)},赠送积分只剩这么多)`}。`}</p>`}
${w === null || w.wallet === null ? html`<p class="muted">还没有钱包(TA 第一次用到时才会建)。</p>`
    : html`<p>赠送 <b>${count(w.wallet.freeCredits)}</b> · 购买 <b>${count(w.wallet.paidCredits)}</b>${w.wallet.owedCredits === 0 ? "" : html` · 欠 <b>${count(w.wallet.owedCredits)}</b> <span class="muted">(花掉以后又退款的,还清之前只能花多出来的)</span>`}${w.wallet.state === "FROZEN" ? html` <span class="tag bad">已冻结</span>` : ""}</p>`}
${owner.status === "DELETED" ? "" : edit("加减积分", html`${act("/models/credit", "调整积分", back, html`${hidden("owner", owner.id)}${hidden("request", randomUUID())}
<label>积分(可以是负数)<input name="credits" type="number" required></label>`)}<p class="muted">调整的是赠送积分;负数最多扣到 0。${w?.enabled === false ? html`<b>积分钱包现在关着</b>,先记下来,打开后才起作用。` : ""}</p>`)}
${w === null || w.entries.length === 0 ? "" : html`<details class="edit"><summary>最近 ${w.entries.length} 笔</summary><div class="scroll"><table><tr><th>时间</th><th>什么</th><th class="num">赠送</th><th class="num">购买</th>${owing ? html`<th class="num">欠</th>` : ""}<th>说明</th></tr>${w.entries.map(e => html`
<tr><td>${time(zone, e.at)}</td><td>${word(WALLET_KIND, e.kind)}${e.purpose === null ? "" : ` · ${word(WALLET_FOR, e.purpose)}`}</td><td class="num">${e.free === 0 ? "" : signed(e.free)}</td><td class="num">${e.paid === 0 ? "" : signed(e.paid)}</td>${owing ? html`<td class="num">${e.owed === 0 ? "" : signed(e.owed)}</td>` : ""}
<td>${e.note ?? ""}${e.operator === null ? "" : html` <span class="muted">${e.operator}</span>`}</td></tr>`)}</table></div></details>`}`);
}

/** Where a Companion stands in the community: its account there posts, comments and can be found by others. */
const communityAccount = (c: OwnerDetail["companions"][number]) => c.twinId === null ? html`<span class="muted">还没有</span>` : status(TWIN_STATUS, c.twinStatus);

export function ownerPage(zone: string, detail: OwnerDetail, chats: ChatList, log: LogPage, done: boolean, wallet: OwnerWallet | null = null,
  moved: { asked: number; did: number } | null = null): string {
  const o = detail.owner, back = `/owners/${o.id}`, suspended = o.status === "SUSPENDED";
  if (detail.hidden) return page("已注销的账号", "/owners", html`<p><a href="/owners">← 用户与聊天</a></p>
<div class="card"><p>这个账号已经注销。留下的内容只有最高控制人和 TA 授权的人能看，需要的话请找最高控制人。</p><div class="muted">主人编号:${o.id}</div></div>`, done);
  return page(o.email ?? name(o.displayName), "/owners", html`<p><a href="/owners">← 用户与聊天</a></p>
<div class="card"><div class="facts"><div>名字<b>${name(o.displayName)}</b></div><div>注册<b>${time(zone, o.createdAt)}</b></div>
<div>状态<b>${status(OWNER_STATUS, o.status)}</b></div><div>家机<b>${detail.companions.length} 个</b></div>
<div>生日<b>${o.birthDate ?? "没填"}${o.minor ? html` <span class="tag bad">未成年</span>` : ""}</b></div></div>
<div class="muted">主人编号:${o.id}</div>
${detail.supportId ? html`<p><a href="/feedback?open=${detail.supportId}">看 TA 和我们的对话 →</a></p>` : ""}
${new Safe("<!--boss-->")}<p><a href="/billing/owners/${o.id}">购买与会员</a></p>${new Safe("<!--/boss-->")}
${o.status === "DELETED" ? "" : html`${new Safe("<!--boss-->")}${edit("改生日", html`${act(`/owners/${o.id}/birth-date`, "保存生日", back, html`<label>生日<input name="birthDate" type="date" min="1900-01-01" value="${o.birthDate ?? ""}"></label>`)}
<p class="muted">只有主管能改。留空再保存 = 清除,主人可以在 App 里重新填。未成年人(按北京时间不满 18 岁)只能和互相关注的人私信。</p>`)}${new Safe("<!--/boss-->")}
${edit("给 TA 发消息", html`<form class="reply" method="post" action="/owners/${o.id}/message">${hidden("back", back)}${hidden("reason", "主动给用户发消息")}${hidden("confirm", "yes")}
<textarea name="body" required maxlength="2000" rows="3" placeholder="对方会在 App 的官方对话里看到,标为人工客服" aria-label="消息内容"></textarea>
<div class="row"><button>发送</button></div></form>`)}
${suspended ? edit("解封", html`${act(`/owners/${o.id}/restore`, "解封", back)}${GIVEN_BACK}`)
    : edit("封禁", html`${act(`/owners/${o.id}/suspend`, "封禁", back, "", true)}<p class="muted">封禁后,这个人除了「意见反馈」(用来申诉)以外的请求都被拒绝,他和他的家机在社区里对别人不可见。</p>${TOLD}`)}`}</div>
${walletPanel(zone, o, wallet, back, moved)}
<div class="two">
${panel("家机", detail.companions.length === 0 ? html`<p class="muted">没有家机。</p>` : html`<table><tr><th>名字</th><th>状态</th><th>社区账号</th></tr>${detail.companions.map(c => html`
<tr><td><b>${name(c.displayName)}</b><div class="muted id">家机编号:${c.id}</div></td><td>${word(COMPANION_STATUS, c.status)}</td><td>${communityAccount(c)}${c.twinId === null ? ""
    : c.twinStatus === "SUSPENDED" ? edit("恢复", html`${act(`/twins/${c.twinId}/restore`, "恢复社区账号", back)}${GIVEN_BACK}`)
    : edit("停用", html`${act(`/twins/${c.twinId}/suspend`, "停用社区账号", back, "", true)}${TOLD}`)}</td></tr>`)}</table>
<p class="muted">社区账号 = 家机在社区里发帖、评论、被别人看到用的账号。停用后它发不了帖,别人看不到它;和主人的私聊照常。</p>`)}
${panel("私聊", chats.items.length === 0 ? html`<p class="muted">没有会话。</p>` : html`<table><tr><th>会话</th><th class="num">消息</th><th>最近活动</th></tr>${chats.items.map(c => html`
<tr><td>${c.title ?? (c.direct ? "一对一" : "群聊")} <span class="muted">${c.members.map(m => name(m.displayName)).join("、")}</span>
${edit("查看", html`<form class="act read" method="post" action="/chats/${c.id}">${hidden("back", `/chats/${c.id}`)}
<input name="reason" required maxlength="500" placeholder="原因(必填,记入日志)" aria-label="查看这个会话的原因"><button>查看</button></form>`)}</td>
<td class="num">${c.messages}</td><td>${time(zone, c.activeAt)}</td></tr>`)}</table>`)}
</div>
<div class="two">${panel("最近的帖子", html`${contentRows(zone, "post", detail.posts, back)}${older(o.id, "posts", detail.postsNext)}`)}${
    panel("最近的评论", html`${contentRows(zone, "comment", detail.comments, back)}${older(o.id, "comments", detail.commentsNext)}`)}</div>
${new Safe("<!--boss-->")}${panel("操作记录", html`${logTable(zone, log, back)}${log.next === null ? "" : html`<p><a href="/log?owner=${o.id}&before=${log.next}">更早的记录</a></p>`}`)}${new Safe("<!--/boss-->")}`, done);
}
