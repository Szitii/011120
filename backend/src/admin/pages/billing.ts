/**
 * The console's page 购买与会员 and one Owner's purchases (migration 0160), a 主管's: what is sold, what a
 * member may use, the rules, and freezing a wallet. Prices and names are at the store.
 */
import { type AdminDb, type AdminFunction, AdminRefusal } from "../db.ts";
import { act, bar, edit, guarded, hidden, ownerLink, page, panel } from "./shell.ts";
import { count, html, money, time, word, type Safe } from "./html.ts";

export interface BillingPlan {
  code: string; title: string; rank: number; dailyCalls: number | null; dailyCostMinor: number | null; ownerDailyCalls: number | null; ownerDailyCostMinor: number | null;
  dailyVoice: number | null; dailyImages: number | null; members: number;
}
export interface BillingProductRow { code: string; kind: "CREDITS" | "MEMBERSHIP"; credits: number | null; plan: string | null; onSale: boolean; sold: number }
/** companion_admin.billing. */
export interface BillingOverview {
  policy: { sales: boolean; creditDailyCostMinor: number; backgroundPaid: boolean; lateHours: number; testOwners: string[]; refundsToShow: number; updatedAt: string };
  wallet: boolean; plans: BillingPlan[]; products: BillingProductRow[];
  waiting: { store: string; transactionId: string; product: string | null; why: "NOT_READY" | "NO_OWNER"; at: string }[];
  refunders: { ownerId: string; displayName: string | null; refunds: number }[];
}
/** companion_admin.owner_billing. */
export interface OwnerBilling {
  ownerId: string; plan: string | null;
  wallet: { state: "ACTIVE" | "FROZEN"; freeCredits: number; paidCredits: number; owedCredits: number; updatedAt: string } | null;
  memberships: { store: string; test: boolean; chainId: string; product: string; state: string; expiresAt: string; graceUntil: string | null; autoRenew: boolean | null; updatedAt: string }[];
  purchases: { store: string; test: boolean; transactionId: string; product: string; quantity: number; credits: number; purchasedAt: string; expiresAt: string | null;
    refundedPercent: number; grantedAt: string | null }[];
}

const STORES: Readonly<Record<string, string>> = { APPLE: "苹果", GOOGLE: "谷歌", WEB: "网页" };
const STATES: Readonly<Record<string, string>> = { ACTIVE: "有效", GRACE: "扣款失败，宽限中", RETRY: "扣款失败，重试中", EXPIRED: "已到期", REVOKED: "已退款" };
const BACK = "/billing";
const dollars = (minor: number | null) => minor === null ? "" : String(minor / 100);
const free = (value: number | null, shown: (n: number) => string = count) => value === null ? html`<span class="muted">同免费</span>` : shown(value);
const usd = (minor: number) => money(minor, "USD");
const number = (label: string, field: string, value: number | null, max: number, needed = false) =>
  html`<label>${label} <input name="${field}" type="number" min="0" max="${String(max)}" value="${value === null ? "" : String(value)}"${needed ? " required" : ""}></label>`;
const amount = (label: string, field: string, minor: number | null) => html`<label>${label} <input name="${field}" inputmode="decimal" size="6" value="${dollars(minor)}"></label>`;
/** A new one is given its code; one that exists keeps it. */
const codeField = (code: string | undefined) => code === undefined
  ? html`<label>编号 <input name="code" required maxlength="60" pattern="[a-z0-9._]+" placeholder="小写字母、数字、点、下划线"></label>` : hidden("code", code);

const planForm = (p?: BillingPlan): Safe => act("/billing/plan", "保存这一档", BACK, html`${codeField(p?.code)}
<label>名称 <input name="title" required maxlength="20" value="${p?.title ?? ""}"></label>
${number("高低", "rank", p?.rank ?? 1, 1000, true)}
${number("每个家机每天几次", "calls", p?.dailyCalls ?? null, 100000)}${amount("几美元", "cost", p?.dailyCostMinor ?? null)}
${number("所有家机加起来几次", "ownerCalls", p?.ownerDailyCalls ?? null, 1000000)}${amount("几美元", "ownerCost", p?.ownerDailyCostMinor ?? null)}
${number("每天几条语音", "voice", p?.dailyVoice ?? null, 100000)}${number("每天几张图", "images", p?.dailyImages ?? null, 100000)}`);

const productForm = (plans: readonly BillingPlan[], p?: BillingProductRow): Safe => act("/billing/product", "保存这个商品", BACK, html`${codeField(p?.code)}
<label>种类 <select name="kind" required><option value="">请选择…</option><option value="CREDITS"${p?.kind === "CREDITS" ? " selected" : ""}>积分包</option>
<option value="MEMBERSHIP"${p?.kind === "MEMBERSHIP" ? " selected" : ""}>会员</option></select></label>
${number("积分包：几积分", "credits", p?.credits ?? null, 100_000_000)}
<label>会员：哪一档 <select name="plan"><option value="">—</option>${plans.map(x => html`<option value="${x.code}"${x.code === p?.plan ? " selected" : ""}>${x.title}</option>`)}</select></label>
<label><input type="checkbox" name="onSale" value="on"${p?.onSale ? " checked" : ""}> 在卖</label>`);

export function billingPage(zone: string, b: BillingOverview, done: boolean): string {
  const r = b.policy;
  return page("购买与会员", BACK, html`
${b.waiting.length === 0 ? "" : panel("付了钱，还没有给出去", html`<div class="scroll"><table><tr><th>时间</th><th>商店</th><th>交易编号</th><th>商品</th><th>原因</th></tr>${b.waiting.map(w => html`
<tr><td>${time(zone, w.at)}</td><td>${word(STORES, w.store)}</td><td>${w.transactionId}</td><td>${w.product ?? ""}</td>
<td>${w.why === "NOT_READY" ? "后台没有这个商品编号，或者种类不对。在下面补上以后会自动到账" : "在 App 外面买的，还没有人登录后来领"}</td></tr>`)}</table></div>`)}
${b.refunders.length === 0 ? "" : panel("最近退款多的主人", html`<table><tr><th>主人</th><th class="num">90 天内退款</th></tr>${b.refunders.map(x => html`
<tr><td>${ownerLink(x.ownerId, x.displayName)} <a class="muted" href="/billing/owners/${x.ownerId}">看购买</a></td><td class="num">${x.refunds} 次</td></tr>`)}</table>
<p class="muted">只是提醒，系统不会自己处理。</p>`)}
${panel("售卖", html`<div>${guarded("/billing/sales", r.sales, "卖积分和会员", "所有用户，立刻生效", BACK, html``)}</div>
<p class="muted">关着时 App 里没有购买入口；已经卖出去的，续费和退款照样处理。打开前：苹果后台建好同样编号的商品，API 服务器设好 APPLE_BUNDLE_ID 和 APPLE_APP_ID，用户协议写上收费，全平台每天花费上限调高。
积分能不能花是另一个开关，在<a href="/models">“模型与额度”页</a>的“主人积分钱包”（现在${b.wallet ? "开着" : "关着，积分包也就不卖"}）。</p>`)}
${panel("会员档位", html`${b.plans.length === 0 ? html`<p class="muted">还没有。</p>` : html`<div class="scroll"><table><tr><th>名称</th><th>每个家机每天</th><th>所有家机加起来</th><th>语音</th><th>图</th><th class="num">现在几个人</th></tr>${b.plans.map(p => html`
<tr><td><b>${p.title}</b> <span class="muted">${p.code}</span>${edit("改", planForm(p))}</td><td>${free(p.dailyCalls)} 次、${free(p.dailyCostMinor, usd)}</td><td>${free(p.ownerDailyCalls)} 次、${free(p.ownerDailyCostMinor, usd)}</td>
<td>${free(p.dailyVoice)}</td><td>${free(p.dailyImages)}</td><td class="num">${p.members}</td></tr>`)}</table></div>`}
${edit("新增一档", planForm())}
<p class="muted">空着的格子就和免费的一样，填得比免费的少也按免费的算。改动对已经是会员的人也生效。一个人同时有两份会员时，“高低”数字大的那一档算数。</p>`)}
${panel("商品", html`${b.products.length === 0 ? html`<p class="muted">还没有。</p>` : html`<div class="scroll"><table><tr><th>编号</th><th>给什么</th><th>在卖</th><th class="num">卖出</th></tr>${b.products.map(p => html`
<tr><td><b>${p.code}</b>${edit("改", productForm(b.plans, p))}</td><td>${p.kind === "CREDITS" ? `${count(p.credits ?? 0)} 积分` : `会员：${b.plans.find(x => x.code === p.plan)?.title ?? p.plan}`}</td>
<td><span class="tag ${p.onSale ? "good" : ""}">${p.onSale ? "在卖" : "没在卖"}</span></td><td class="num">${p.sold}</td></tr>`)}</table></div>`}
${edit("新增商品", productForm(b.plans))}
<p class="muted">编号要和商店后台的一模一样；积分包在苹果后台建成“消耗型项目”，会员建成“自动续期订阅”，种类不对不会发。售价和名称在商店后台改，这里不存。改积分数只影响以后买的。卖出过的商品不能删，也不能换种类。</p>`)}
${panel("规则", html`<p>花积分的人每天最多花 ${usd(r.creditDailyCostMinor)} 的模型费；写日记、自动发帖这些没人在等的事${r.backgroundPaid ? "也可以" : "不"}花买来的积分；会员到期后多等 ${r.lateHours} 小时（续费通知晚到时不会断）；
90 天内退款 ${r.refundsToShow} 次就列在上面；测试环境买的东西只给 ${r.testOwners.length} 个账号。</p>
${edit("改", act("/billing/policy", "保存规则", BACK, html`${amount("花积分每天最多几美元", "cost", r.creditDailyCostMinor)}
<label>没人在等的事花买来的积分 <select name="background"><option value="off">不能</option><option value="on"${r.backgroundPaid ? " selected" : ""}>能</option></select></label>
${number("到期后多等几小时", "late", r.lateHours, 168, true)}${number("90 天内退几次就提醒", "refunds", r.refundsToShow, 1000, true)}
<label>测试交易给谁（主人编号，一行一个）<textarea name="owners" rows="3">${r.testOwners.join("\n")}</textarea></label>`))}
<p class="muted">苹果的审核员用测试环境买，不付钱：把审核用的账号和你们自己的加进来，买到的积分算赠送。别人在测试环境买的只记下来，什么都不给。</p>`)}`, done);
}

export function ownerBillingPage(zone: string, o: OwnerBilling, done: boolean): string {
  const back = `/billing/owners/${o.ownerId}`, w = o.wallet, frozen = w?.state === "FROZEN";
  const test = (row: { test: boolean }) => row.test ? html` <span class="tag">测试</span>` : "";
  return page("购买与会员", BACK, html`<div class="card"><div class="facts"><div>会员<b>${o.plan ?? "不是"}</b></div><div>赠送的积分<b>${count(w?.freeCredits ?? 0)}</b></div>
<div>买的积分<b>${count(w?.paidCredits ?? 0)}</b></div><div>欠的积分<b>${count(w?.owedCredits ?? 0)}</b></div><div>钱包<b><span class="tag ${frozen ? "bad" : ""}">${frozen ? "冻结" : "正常"}</span></b></div></div>
${edit(frozen ? "解冻" : "冻结", html`${act(`${back}/${frozen ? "unfreeze" : "freeze"}`, frozen ? "解冻钱包" : "冻结钱包", back, "", !frozen)}
<p class="muted">冻结后不能花积分，每天的免费额度照样能聊；购买和退款照样记。</p>`)}
<p class="muted">欠的积分：花掉以后又退款的部分。以后买的积分先还它，还清之前只能花多出来的。</p></div>
${panel("会员", o.memberships.length === 0 ? html`<p class="muted">没有。</p>` : html`<div class="scroll"><table><tr><th>商品</th><th>状态</th><th>到期</th><th>自动续</th><th>商店的订阅编号</th></tr>${o.memberships.map(m => html`
<tr><td>${m.product}${test(m)}</td><td>${word(STATES, m.state)}</td><td>${time(zone, m.expiresAt)}${m.graceUntil === null ? "" : html`<div class="muted">宽限到 ${time(zone, m.graceUntil)}</div>`}</td>
<td>${m.autoRenew === null ? "还不知道" : m.autoRenew ? "会" : "不会"}</td><td>${word(STORES, m.store)} ${m.chainId}</td></tr>`)}</table></div>`)}
${panel("购买（最近 100 笔）", o.purchases.length === 0 ? html`<p class="muted">没有。</p>` : html`<div class="scroll"><table><tr><th>时间</th><th>商品</th><th>给了</th><th>退款</th><th>交易编号</th></tr>${o.purchases.map(p => html`
<tr><td>${time(zone, p.purchasedAt)}</td><td>${p.product}${p.quantity === 1 ? "" : ` × ${p.quantity}`}${test(p)}</td>
<td>${p.grantedAt === null ? html`<span class="tag bad">没有给</span>` : p.expiresAt === null ? `${count(p.credits)} 积分` : `会员到 ${time(zone, p.expiresAt)}`}</td>
<td>${p.refundedPercent === 0 ? "" : html`<span class="tag bad">退了 ${p.refundedPercent}%</span>`}</td><td>${word(STORES, p.store)} ${p.transactionId}</td></tr>`)}</table></div>`)}`,
  done, bar(html`<a class="btn" href="/owners/${o.ownerId}">看这个用户</a>`));
}

const OWNER = /^\/billing\/owners\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/(freeze|unfreeze))?$/;

/** A page of this file; null: no such Owner; undefined: not a page of this file. */
export async function billingGet(db: AdminDb, zone: string, path: string, done: boolean): Promise<string | null | undefined> {
  if (path === BACK) return billingPage(zone, await db.call<BillingOverview>("billing"), done);
  const owner = OWNER.exec(path);
  if (owner === null || owner[2] !== undefined) return undefined;
  const found = await db.call<OwnerBilling | null>("owner_billing", owner[1]);
  return found === null ? null : ownerBillingPage(zone, found, done);
}

type Form = Readonly<Record<string, string>>;
type Set = (type: string, id: string | undefined, fn: AdminFunction, ...args: unknown[]) => Promise<void>;
const CODE = /^[a-z0-9._]{1,60}$/;
/** A whole number up to `max`; an empty field is null. */
function whole(form: Form, field: string, max: number, what: string): number | null {
  const value = (form[field] ?? "").trim();
  if (value === "") return null;
  if (!/^\d{1,9}$/.test(value) || Number(value) > max) throw new AdminRefusal(`${what}要填 0 到 ${max} 的整数，或者空着。`);
  return Number(value);
}
function centsOf(form: Form, field: string, what: string): number | null {
  const value = (form[field] ?? "").trim();
  if (value === "") return null;
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(value)) throw new AdminRefusal(`${what}填美元，最多 9999.99，最多两位小数。`);
  return Math.round(Number(value) * 100);
}
const needed = <T>(value: T | null, what: string): T => { if (value === null) throw new AdminRefusal(`${what}要填。`); return value; };

/** Runs a form of this file; false: not one of them. */
export async function billingPost(db: AdminDb, set: Set, path: string, form: Form, reason: string): Promise<boolean> {
  const owner = OWNER.exec(path);
  if (owner?.[2] !== undefined) {
    await db.call("wallet_freeze", owner[1], owner[2] === "freeze", reason);
    return true;
  }
  const save = (p: { sales: boolean; cost: number; background: boolean; late: number; owners: string[]; refunds: number }) =>
    set("BILLING_POLICY", "policy", "billing_policy_set", p.sales, p.cost, p.background, p.late, p.owners, p.refunds);
  if (path === "/billing/sales" || path === "/billing/policy") {
    // Each form changes its own part; the rest stays as it is.
    const now = (await db.call<BillingOverview>("billing")).policy;
    if (path === "/billing/sales") {
      if (form.enabled !== "on" && form.enabled !== "off") throw new AdminRefusal("请选择开还是关。");
      await save({ sales: form.enabled === "on", cost: now.creditDailyCostMinor, background: now.backgroundPaid, late: now.lateHours, owners: now.testOwners, refunds: now.refundsToShow });
      return true;
    }
    const owners = [...new Set((form.owners ?? "").toLowerCase().split(/[\s,，]+/).filter(Boolean))];
    if (owners.length > 50 || owners.some(id => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))) throw new AdminRefusal("测试交易给谁：填完整的主人编号，一行一个，最多 50 个。");
    await save({ sales: now.sales, cost: needed(centsOf(form, "cost", "每天最多花多少"), "每天最多花多少"), background: form.background === "on",
      late: needed(whole(form, "late", 168, "多等几小时"), "多等几小时"), owners, refunds: Math.max(1, needed(whole(form, "refunds", 1000, "退几次提醒"), "退几次提醒")) });
    return true;
  }
  if (path !== "/billing/plan" && path !== "/billing/product") return false;
  const code = (form.code ?? "").trim();
  if (!CODE.test(code)) throw new AdminRefusal("编号只能用小写字母、数字、点和下划线，最多 60 个。");
  if (path === "/billing/plan") {
    const title = (form.title ?? "").trim();
    if (title === "" || Array.from(title).length > 20) throw new AdminRefusal("名称要填，最多 20 个字。");
    await set("BILLING_PLAN", code, "billing_plan_set", code, title, needed(whole(form, "rank", 1000, "高低"), "高低"), whole(form, "calls", 100_000, "次数"), centsOf(form, "cost", "金额"),
      whole(form, "ownerCalls", 1_000_000, "次数"), centsOf(form, "ownerCost", "金额"), whole(form, "voice", 100_000, "语音条数"), whole(form, "images", 100_000, "图片张数"));
    return true;
  }
  const credits = form.kind === "CREDITS" ? whole(form, "credits", 100_000_000, "积分") : null, plan = form.kind === "MEMBERSHIP" ? form.plan ?? "" : null;
  if ((form.kind !== "CREDITS" && form.kind !== "MEMBERSHIP") || (form.kind === "CREDITS" && !credits) || plan === "") {
    throw new AdminRefusal("积分包要填几积分（至少 1）；会员要选哪一档，没有的话先新增一档。");
  }
  await set("BILLING_PRODUCT", code, "billing_product_set", code, form.kind, credits, plan, form.onSale === "on");
  return true;
}
