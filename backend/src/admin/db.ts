/**
 * The admin console's only way into the database: the functions in schema companion_admin
 * (migration 0042). The console connects as an operator's own login, a member of companion_admin,
 * which can call these functions and nothing else.
 */
import type pg from "pg";

export type AdminFunction = "chat_report_page" | "chat_report_resolve" | "dm_report_page" | "dm_report_resolve" | "dm_report_window" | "whoami" | "chat_access_request" | "chat_access_decide" | "chat_access_list" | "support_limits_set" | "report_page" | "feedback_page" | "pending" | "report_resolve" | "owners" | "owner_detail" | "owner_suspend" | "owner_birth_date_set" | "twin_suspend"
  | "content_remove" | "content_restore" | "chats" | "chat_read" | "models" | "model_switch_set" | "chat_quota_set" | "limits" | "owner_quota_set" | "away_days_set"
  | "log" | "features" | "feature_set" | "spend_cap_set" | "wallet_policy_set" | "wallet_adjust"
  | "costs" | "cost_checks" | "retention" | "funnel" | "fixed_cost_set" | "voice_prices_set" | "activity" | "system" | "prompts" | "prompt_set"
  | "feedback_reply" | "feedback_close"
  | "kit" | "template_set" | "template_delete" | "skill_set" | "skill_delete" | "shared_skill_review"
  | "tool_servers" | "tool_server_set" | "model_keys" | "model_key_set" | "model_key_clear"
  | "report_image_open" | "report_image_set"
  | "support_message" | "announcements" | "announcement_publish" | "announcement_withdraw"
  | "covenant" | "covenant_publish"
  | "legal" | "data_left" | "deleted_companion_read" | "deleted_companion_clear" | "old_imports_clear" | "closed_account_clear" | "closed_account_keep" | "closed_account_days_set" | "data_access_set"
  | "badges" | "badge_set" | "badge_grant"
  | "crisis_page" | "crisis_waiting" | "crisis_handle" | "app_errors" | "owner_wallet" | "owner_content" | "profile_clear" | "backup_state" | "import_counts"
  | "settings_seen" | "push_results"
  | "billing" | "owner_billing" | "billing_plan_set" | "billing_product_set" | "billing_policy_set" | "wallet_freeze"
  | "content_safety" | "pictures_pending" | "picture_page" | "picture_open" | "picture_review" | "picture_restore" | "pictures_fine";

/**
 * A setting as the log names it: the type and id its changes are logged under. No id: any of that type.
 * `action`: only that one counts, where other things are logged under the same type and id.
 */
export interface Setting { readonly type: string; readonly id?: string; readonly action?: string }

export interface AdminDb {
  /** Calls one console function and returns its JSON (undefined for the ones that return nothing). */
  call<T>(fn: AdminFunction, ...args: unknown[]): Promise<T>;
  /**
   * The same for a function that changes a setting, refused when somebody changed that setting after `seen`:
   * where the log ended (settings_seen, migration 0146) when the page with the form was read.
   */
  change(setting: Setting, seen: string, fn: AdminFunction, ...args: unknown[]): Promise<void>;
}

/** The database said no, for a reason the operator can act on. The message is shown as it is. */
export class AdminRefusal extends Error {}

/** The database gave no answer in time, or cannot be reached with this operator's login: words for the page, and what happened as `cause`. */
export class AdminUnavailable extends Error {}

const KNOWN: readonly (readonly [RegExp, string])[] = [
  [/^a reason of 1 to 500 characters is required$/, "请填写原因(1 到 500 个字)。"],
  [/^already suspended$/, "已经是停用 / 封禁状态,没有重复执行。"],
  [/^not suspended$/, "现在并没有被停用 / 封禁。"],
  [/^report already reviewed by (.+)$/, "这条举报已经被 $1 处理过了,这次没有执行。"],
  [/^report not found$/, "没有找到这条举报。"],
  [/^content not found or already deleted$/, "内容不存在,或者已经被删除。如果是作者自己删的,请用“不处理”结案。"],
  [/^content is not removed by an administrator$/, "这条内容现在不是被管理员移除的状态(可能已经恢复过,或者作者自己删掉了),不能恢复。"],
  [/^the original text is not in the log$/, "日志里找不到原文,不能恢复。"],
  [/^a reported account has no content to remove$/, "被举报的是账号本身,没有内容可以移除。"],
  [/^the reported account is a person, not a Companion$/, "被举报的是真人账号,不是家机。"],
  [/^social twin not found$/, "没有找到这个家机的社区账号。"],
  [/^owner not found$/, "没有找到这个主人。"],
  [/^owner is deleted$/, "这个主人账号已经删除。"],
  [/^invalid birth date$/, "生日要是 1900-01-01 到今天之间的日期。"],
  [/^chat not found$/, "没有找到这个会话,可能主人已经删除了。"],
  [/^unknown feature$/, "没有这个功能开关。"],
  [/^fixed cost not found$/, "没有这个固定月费项目。"],
  [/^credits must be a non-zero whole number$/, "积分要填不为 0 的整数。"],
  [/^wallet already in that state$/, "钱包已经是这个状态了,没有重复执行。"],
  [/^credits were sold at this rate$/, "已经有人买过积分,“1 分钱等于几积分”不能再改,不然他们手里的积分就变了。要调价,就新增一个给得更多或更少的积分包。"],
  [/^product already sold$/, "这个商品已经卖出去过,不能换种类。请新增一个编号。"],
  [/^plan not found$/, "没有这一档会员,请先新增。"],
  [/^already the built-in wording$/, "这一段现在用的已经是内置文字。"],
  [/^feedback not found$/, "没有找到这条反馈,可能用户已经删除了账号。"],
  [/^feedback already in that state$/, "这条反馈已经是这个状态了。"],
  [/^invalid feedback$/, "内容不能是空的,最多 2000 个字。"],
  [/^template not found$/, "没有找到这个模板,可能已经被删掉了。"],
  [/^skill not found$/, "没有找到这个技能,可能已经被删掉了。"],
  [/^tool server not found$/, "没有找到这个工具服务器。"],
  [/^model key not set$/, "后台没有设置这把 Key(可能另一位管理员刚删掉)。"],
  [/^skill is not in that state$/, "这个技能现在不是能这样处理的状态(可能作者刚撤回,或者另一位管理员刚处理过),这次没有执行。"],
  [/^image not found$/, "没有找到这张图片:作者可能已经删了帖子或换了头像,或者另一位管理员刚处理过;被举报的图片超过 90 天也不再保留。"],
  [/^image already in that state$/, "这张图片已经是这个状态了,没有重复执行。"],
  [/^the image reviewer must be a sign-in that is no account in the app$/, "看图用的审核账号不对:它不能是 App 里的用户账号。"],
  [/^this adjustment was already made$/, "这次调整已经做过了(表单可能提交了两次),没有重复执行。"],
  [/^chat access not approved$/, "客服查看私聊要先由主管批准:请在这个会话的页面上申请。"],
  [/^only a supervisor (decides|publishes|withdraws)$/, "只有主管能做这件事。"],
  [/^data access not granted$/, "已删除的家机和已注销的账号留下的内容,只有最高控制人和 TA 授权的人能看。需要的话请找最高控制人。"],
  [/^data access is for looking only$/, "你的授权只能看,不能删。需要的话请找最高控制人。"],
  [/^setting changed by (.+)$/, "你打开这一页之后,$1 改过同一项设置,所以你的这次没有保存。请返回看一眼现在的值,再决定要不要改。"],
  [/^only the controller decides$/, "只有最高控制人能决定谁可以看、谁可以删。"],
  [/^deleted companion not found$/, "没有找到这个已删除的家机,可能它的主人注销后内容已经清空了。"],
  [/^nothing left to delete$/, "没有可清的了,可能刚才已经清过。"],
  [/^closed account not found$/, "没有找到这个账号,或者它没有注销。"],
  [/^already decided$/, "这个账号已经有人决定删除了。"],
  [/^nothing waiting to be taken back$/, "撤不回来了:服务器已经开始删,或者已经有人撤过。"],
  [/^operator not found$/, "没有这个管理员。名字要和数据库账号一样。"],
  [/^is the controller$/, "TA 就是最高控制人,不用授权。"],
  [/^was not let in$/, "TA 本来就没有授权。"],
  [/^announcement not found$/, "没有找到这条公告,或者它已经被撤回了。"],
  [/^announcement already over$/, "结束时间已经过了,没有发布。"],
  [/^covenant unchanged$/, "约定的文字没有改动,没有发布新版。"],
  [/^invalid number of days$/, "天数要填 1 到 3650 的整数。"],
  [/^tool server address in use$/, "已经有家机接着这个地址,令牌是用户给这个地址的,不能换。换地址请新增一条,再停用这一条。"],
  [/^badge already earned$/, "已经有家机点亮了这个徽章,不能再改按什么算和达到多少。可以改名字和说明,或者下架后新增一个。"],
  [/^invalid badge$/, "徽章没有保存:编号只能用小写字母、数字和下划线,名称最多 20 字,说明最多 100 字。"],
  [/^badge not found$/, "没有这个手动发放的徽章。"],
  [/^badge already in that state$/, "这个家机已经有(或者已经没有)这个徽章了。"],
  [/^invalid covenant$/, "约定不能是空的,最多 20000 个字。"],
  [/^only a supervisor can undo this$/, "这是主管做的处理,只有主管能撤销。"],
  [/^request already decided$/, "这条申请已经处理过了。"],
  [/^request not found$/, "没有找到这条申请。"],
  [/^crisis event not found$/, "没有找到这条危机提醒。"],
  [/^crisis already handled by (.+)$/, "$1 刚刚已经标成“已处理”了,这次没有重复记。"],
  [/^community account not found$/, "没有找到这个社区账号。"],
  [/^a Companion has no profile to clear here$/, "这是家机的社区账号,不能只清空名字和简介。不合适的话请停用它的社区账号。"],
  [/^profile already cleared$/, "名字和简介已经是清空的,没有重复执行。"],
  [/^companion not found$/, "没有找到这个家机。家机编号在它主人的用户页上,请整段复制;已经删掉的家机不能发徽章。"],
  [/^over the credit limit$/, "超出了客服加减积分的限制(每次和每天的上限在「私聊申请」页能看到),这次没有执行。需要更多请找主管。"],
  [/^permission denied/, "这个账号没有权限做这件事(客服不能用这个功能,或者账号不属于 companion_admin / companion_support)。"],
];
// SQLSTATEs that mean "refused, nothing happened": what the console functions raise on purpose
// (22023, 55000, P0001), values the database will not take (23514 check, 22007/22008 dates,
// 22P02 ids, 23505 twice the same name, 22003 too big a number) and missing privileges (42501). Anything
// else is a fault, not a refusal.
const REFUSED = new Set(["22023", "55000", "P0001", "23514", "22007", "22008", "22P02", "42501", "23505", "22003"]);
/** Refused by the table itself, not by a console function: its own words are for a developer. */
const BY_TABLE: Readonly<Record<string, string>> = {
  "23514": "填的数字或文字超出了允许的范围,没有保存。请改小或改短再试。",
  "22003": "填的数字太大了,没有保存。",
  "23505": "已经有一个同样代号或名称的了,没有保存。换一个,或者去改原来的那个。",
};
// The connection or the time is gone: classes 08, 53 and 57 (a statement stopped for taking too long is 57014), or what pg says without a code.
const NO_ANSWER = "Query read timeout";
const TIMED_OUT = new Set([NO_ANSWER, "timeout exceeded when trying to connect", "timeout expired", "Connection terminated due to connection timeout", "Connection terminated unexpectedly"]);

/** Turns a database error into words for the operator, or returns it unchanged when it is not a refusal. */
export function explain(error: unknown): unknown {
  const { code, message, severity } = error as { code?: unknown; message?: unknown; severity?: unknown };
  if (typeof message !== "string") return error;
  // The login was dropped, or its password changed (the pooler in between says it in words of its own).
  if ((typeof code === "string" && code.startsWith("28")) || /^Tenant or user not found/.test(message)) {
    return new AdminUnavailable("你的数据库账号连不上(可能已经停用,或者密码改过)。请找维护的人看一下后台的管理员名单。", { cause: error });
  }
  // FATAL: whatever the reason, the connection is gone.
  if (TIMED_OUT.has(message) || severity === "FATAL" || (typeof code === "string" && /^(?:08|53|57|25P03|ECONN|EPIPE|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)/.test(code))) {
    return new AdminUnavailable("数据库太忙,或者暂时连不上,没有等到回答。过一会儿再试;刚才要是在改东西,先看一眼改成了没有。", { cause: error });
  }
  if (typeof code !== "string" || !REFUSED.has(code)) return error;
  for (const [pattern, text] of KNOWN) {
    if (pattern.test(message)) return new AdminRefusal(message.replace(pattern, text));
  }
  return new AdminRefusal(BY_TABLE[code] ?? `没有执行:${message}`);
}

const ignore = () => undefined;
const sql = (fn: AdminFunction, args: readonly unknown[]) => `select companion_admin.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`;

/** Read with every page and shown beside it: the page does not wait long for them, and is there without them (server.ts). */
const BESIDE: ReadonlySet<AdminFunction> = new Set(["pending", "pictures_pending", "limits"]);
/**
 * How long one call may run. Said again in every transaction, as the API server does (persistence/postgres/client.ts):
 * the pooler in between would lose or refuse a setting of the connection. A page that asks too much is stopped by the
 * database, instead of holding a connection, and the database, after the operator has long left. Settings are short:
 * the lock setting_begin takes holds up every settings page.
 */
const limits = (seconds: number) => `begin; set local statement_timeout = '${seconds}s'; set local idle_in_transaction_session_timeout = '${seconds}s'`;

export class PgAdminDb implements AdminDb {
  readonly #pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.#pool = pool;
  }

  async call<T>(fn: AdminFunction, ...args: unknown[]): Promise<T> {
    return this.#transaction(BESIDE.has(fn) ? 5 : 20, async client => (await client.query<{ r: T }>(sql(fn, args), args)).rows[0]!.r);
  }

  async change(setting: Setting, seen: string, fn: AdminFunction, ...args: unknown[]): Promise<void> {
    await this.#transaction(10, async client => {
      await client.query("select companion_admin.setting_begin($1, $2, $3, $4)", [seen, setting.type, setting.id ?? null, setting.action ?? null]);
      await client.query(sql(fn, args), args);
    });
  }

  async #transaction<T>(seconds: number, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    let client: pg.PoolClient | undefined, broken = false;
    try {
      client = await this.#pool.connect();
      // A connection that drops while it is out of the pool says so with "error", and one nobody listens to ends
      // the console. The query it was in, or the next one, fails anyway.
      client.on("error", ignore);
      await client.query(limits(seconds));
      const result = await work(client);
      await client.query("commit");
      return result;
    } catch (error) {
      // A connection that cannot even roll back is not given to anyone else. Behind a query without an answer the
      // rollback would only wait as long again.
      if (error instanceof Error && error.message === NO_ANSWER) broken = true;
      else await client?.query("rollback").catch(() => { broken = true; });
      throw explain(error);
    } finally {
      if (!broken) client?.off("error", ignore);
      client?.release(broken);
    }
  }
}

/** An operator's own few connections. A page needs up to four at once; none waits forever for one, or on one that died without a word. */
export const ADMIN_POOL = { max: 4, connectionTimeoutMillis: 5_000, query_timeout: 25_000, keepAlive: true, keepAliveInitialDelayMillis: 10_000,
  application_name: "companion-social-admin" } as const;
