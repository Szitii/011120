/** 操作日志. */
import { Safe, html, word, time, money, count } from "./html.ts";
import { TARGETS } from "./words.ts";
import { page, panel, GIVEN_BACK, edit, guarded, bar, hidden, act, ownerLink } from "./shell.ts";

export interface LogPage {
  items: { id: number; operator: string; action: string; targetType: string; targetId: string; ownerId: string | null;
    reason: string; detail: Record<string, unknown>; createdAt: string }[];
  next: number | null;
  /** Everybody who is in the log (since migration 0156). */
  operators?: string[];
}

export const SOURCES: Readonly<Record<string, string>> = {
  HUMAN_MANUAL: "本人发的", OWNER_PROXY: "主人代发", AI_AUTONOMOUS: "家机 AI 写的", PLATFORM_MODEL: "平台模型写的", EXTERNAL_AGENT: "外部家机写的",
};

/** What the log can be asked for (admin/server.ts), and what each is called. */
export const LOG_ACTIONS: Readonly<Record<string, string>> = {
  REMOVE_POST: "移除帖子", REMOVE_COMMENT: "移除评论", RESTORE_POST: "恢复帖子", RESTORE_COMMENT: "恢复评论",
  HANDLE_CRISIS: "危机提醒标为已处理", CLEAR_PROFILE: "清空名字和简介", SUSPEND_TWIN: "停用家机", RESTORE_TWIN: "恢复家机", SUSPEND_OWNER: "封禁主人", RESTORE_OWNER: "解封主人",
  SET_BIRTH_DATE: "修改生日", RESOLVE_REPORT: "处理举报", RESOLVE_CHAT_REPORT: "处理聊天举报", RESOLVE_DM_REPORT: "处理私信举报", READ_DM_WINDOW: "查看被举报私信的前后", MODEL_SWITCH: "模型开关", CHAT_QUOTA: "每日额度", READ_CHAT: "查看私聊",
  FIXED_COST: "固定月费", VOICE_PRICES: "语音单价", PROMPT_SET: "修改提示词",
  FEEDBACK_REPLY: "回复反馈", FEEDBACK_CLOSE: "关闭反馈", FEEDBACK_REOPEN: "重新打开反馈",
  SUPPORT_MESSAGE: "主动给用户发消息", ANNOUNCE: "发布公告", ANNOUNCE_WITHDRAW: "撤回公告",
  TEMPLATE_SET: "保存人设模板", TEMPLATE_DELETE: "删除人设模板", SKILL_SET: "保存技能", SKILL_DELETE: "删除技能",
  TOOL_SERVER_SET: "保存工具服务器", MODEL_KEY_SET: "设置模型 Key", MODEL_KEY_CLEAR: "删除后台设置的模型 Key", MODEL_KEY_BOX: "API 服务器登记加密公钥",
  REMOVE_IMAGE: "下架图片", RESTORE_IMAGE: "恢复图片", PASS_IMAGE: "图片看过没问题",
  WALLET_ADJUST: "加减积分", WALLET_POLICY: "修改钱包规则", FEATURE_SWITCH: "功能开关", SPEND_CAP: "每天花费上限",
  WALLET_FREEZE: "冻结钱包", WALLET_UNFREEZE: "解冻钱包", BILLING_POLICY: "修改购买规则", BILLING_PLAN: "保存会员档位", BILLING_PRODUCT: "保存商品",
  OWNER_QUOTA: "每位主人每天的总额度", AWAY_DAYS: "主人多久没来就停",
  PURGE_OWNER: "注销账号的内容已删完", CLOSED_ACCOUNT_DAYS: "注销后几天提醒", CLEAR_CLOSED_ACCOUNT: "决定删除注销账号的内容", KEEP_CLOSED_ACCOUNT: "撤回删除注销账号的决定",
  READ_DELETED_COMPANION: "查看已删除家机的人设", CLEAR_DELETED_COMPANION: "清空已删除家机的人设", CLEAR_OLD_IMPORTS: "清掉以前导入时的草稿", DATA_ACCESS: "改谁能看、谁能删留下的数据", DATA_CONTROLLER: "设定最高控制人",
  COVENANT_PUBLISH: "发布社区约定", BADGE_SET: "保存徽章", BADGE_GRANT: "发放徽章", BADGE_REVOKE: "收回徽章",
  REQUEST_CHAT_ACCESS: "申请查看私聊", APPROVE_CHAT_ACCESS: "批准查看私聊", REJECT_CHAT_ACCESS: "拒绝查看私聊", SUPPORT_LIMITS: "修改客服限制",
  SHARED_SKILL_APPROVE: "通过投稿技能", SHARED_SKILL_REJECT: "退回投稿技能", SHARED_SKILL_REMOVE: "下架投稿技能", SHARED_SKILL_KEEP: "保留被举报的技能",
};

/** What a log row's detail keys mean; other keys are shown as they are. */
const DETAIL_WORDS: Readonly<Record<string, string>> = { before: "改前", body: "内容", enabled: "开关", reason: "原因" };
/** A value as a person reads it: text keeps its lines; a group of values goes one per line. */
const detailValue = (value: unknown): string => typeof value === "string" ? value
  : value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value).map(([k, v]) => `${DETAIL_WORDS[k] ?? k}: ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`).join("\n")
    : JSON.stringify(value);
/** A log row's detail, one labelled line (or block of text) per key. */
const detailView = (detail: Record<string, unknown>) =>
  html`<dl class="detail">${Object.entries(detail).map(([k, v]) => html`<dt>${DETAIL_WORDS[k] ?? k}</dt><dd><pre>${detailValue(v)}</pre></dd>`)}</dl>`;

export function logTable(zone: string, log: LogPage, back: string): Safe {
  if (log.items.length === 0) return html`<p class="muted">没有记录。</p>`;
  // A removed post or comment can be given back from here however old it is, unless a later line of this page says it was.
  const restored = new Map(log.items.filter(l => /^RESTORE_(?:POST|COMMENT)$/.test(l.action)).map(l => [l.targetId, l.id]));
  const restore = (l: LogPage["items"][number]) => /^REMOVE_(?:POST|COMMENT)$/.test(l.action) && !((restored.get(l.targetId) ?? 0) > l.id)
    ? edit("恢复…", html`${act(`/content/${l.targetType.toLowerCase()}/${l.targetId}/restore`, "恢复", back)}${GIVEN_BACK}`) : "";
  return html`<table><tr><th>时间</th><th>操作人</th><th>操作</th><th>对象</th><th>原因</th><th>详情</th></tr>${log.items.map(l => html`
<tr><td>${time(zone, l.createdAt)}</td><td>${l.operator}</td><td>${word(LOG_ACTIONS, l.action)}</td>
<td>${l.ownerId === null ? html`${word(TARGETS, l.targetType)} ${l.targetId}`
    : html`<a href="/owners/${l.ownerId}">${word(TARGETS, l.targetType)}</a> <span class="muted">${l.targetId}</span>`}</td>
<td>${l.reason}</td><td>${Object.keys(l.detail).length === 0 ? "" : html`<details><summary>查看</summary>${detailView(l.detail)}</details>`}${restore(l)}</td></tr>`)}</table>`;
}

/** What the log is asked for: one Owner, one operator, one kind of thing done. */
export interface LogFilter { owner: string | null; operator: string | null; action: string | null }

export function logPage(zone: string, log: LogPage, { owner, operator, action }: LogFilter): string {
  const all = owner === null && operator === null && action === null;
  const chosen = (yes: boolean) => yes ? new Safe(" selected") : "";
  const people = [...new Set([...(log.operators ?? []), ...(operator === null ? [] : [operator])])];
  const query = [owner === null ? "" : `&owner=${owner}`, operator === null ? "" : `&operator=${encodeURIComponent(operator)}`, action === null ? "" : `&action=${action}`].join("");
  return page("操作日志", "/log", html`${owner === null ? "" : html`<p>只看主人 <a href="/owners/${owner}">${owner}</a> 相关的记录 · <a href="/log">看全部</a></p>`}
<form method="get" action="/log" class="act">${owner === null ? "" : hidden("owner", owner)}<label>谁<select name="operator"><option value="">所有人</option>${people.map(p => html`<option value="${p}"${chosen(p === operator)}>${p}</option>`)}</select></label>
<label>做了什么<select name="action"><option value="">所有操作</option>${Object.entries(LOG_ACTIONS).map(([key, label]) => html`<option value="${key}"${chosen(key === action)}>${label}</option>`)}</select></label>
<button>筛选</button>${all ? "" : html`<a href="/log">清除</a>`}</form>
${owner === null && action === null ? html`<p class="muted">没有列出“图片看过没问题”(太多了),要看就在上面选它。想知道谁翻过私聊,选“查看私聊”。</p>` : ""}
${logTable(zone, log, "/log")}
${log.next === null ? "" : html`<p><a href="/log?before=${log.next}${query}">更早的记录</a></p>`}`);
}

/** For the pages in files of their own. */
export { act, bar, count, edit, guarded, hidden, html, money, ownerLink, page, panel, time, word, type Safe };
