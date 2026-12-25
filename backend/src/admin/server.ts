/**
 * The admin console: a small web server for operators, on a server in the tailnet behind
 * `tailscale serve`.
 *
 *  * It answers only requests addressed to its tailnet name, and Tailscale tells it who is asking
 *    (Tailscale-User-Login; `tailscale serve` removes any such header the browser sent and sets it
 *    from the WireGuard key). Each person on the list has their own database login, so the log
 *    names them. It must listen on 127.0.0.1, where only `tailscale serve` can reach it.
 *  * A form must be posted from the console's own pages (Origin), so a web page open in the same
 *    browser cannot use the console.
 *  * Pages carry no script, and the browser is told to run none.
 *  * Every change needs a reason (a dangerous one also a ticked box); the database writes the log.
 *  * A form that sets something says what its page had seen (`logSeen`): when another operator changed the
 *    same setting meanwhile, nothing is saved and the page says who it was (migration 0146).
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { AdminRefusal, AdminUnavailable, type AdminDb, type AdminFunction } from "./db.ts";
import { hosts, type FlyAccess } from "./fly.ts";
import { vendorStatus, type SavedKeys, type VendorKey } from "./vendors.ts";
import { sealModelKey } from "../chat/key-box.ts";
import { balanceOf } from "../chat/model-keys.ts";
import { isSendableKey } from "../chat/models.ts";
import { promptBlock, promptTextRefusal, tidyPromptText } from "../chat/prompt-texts.ts";
import { parseCharacterCard } from "../companion-import/parser.ts";
import { hasActiveContent, hasCredential } from "../base/private-text.ts";
import { SKILL_CHARS, skillLine } from "../chat/prompt/persona.ts";
import { ledgerSheets } from "./ledger.ts";
import { workbook } from "./xlsx.ts";
import { withSeen, withAlerts, type Limits, type BackupState, withPending, errorPage, type CatalogEntry, type Feature, type Me, type Waiting } from "./pages/shell.ts";
import { announcementsPage, type Announcement, feedbackPage, type FeedbackQueue } from "./pages/feedback.ts";
import { covenantPage, type Covenant, badgesPage, type BadgeRow, BADGE_METRICS } from "./pages/community.ts";
import { chatGatePage, chatPage, type ChatPage, type ChatAccess, accessPage } from "./pages/chats.ts";
import { costSettingsPage, costsPage, costsYearPage, type Costs, type CostChecks } from "./pages/costs.ts";
import { statsPage, retentionPage, type Retention, type Activity } from "./pages/stats.ts";
import { systemPage, type PushResults, type SystemInfo } from "./pages/system.ts";
import { logPage, type LogPage, LOG_ACTIONS } from "./pages/log.ts";
import { modelsPage, switchTargets, FEATURES, type Models } from "./pages/models.ts";
import { ownerPage, ownersPage, type ChatList, type OwnerDetail, type OwnerList, type OwnerWallet, type OwnerContent, ownerContentPage } from "./pages/owners.ts";
import { promptsPage, type SavedPrompts } from "./pages/prompts.ts";
import { reportsPage, type ReportQueue, type ChatReportQueue, chatReportsPage, type DmReportQueue, dmReportsPage, type DmWindow, dmWindowPage } from "./pages/reports.ts";
import { RESOLUTIONS } from "./pages/words.ts";
import { supervisorOnly, forRole } from "./pages/roles.ts";
import { kitPage, type Kit, type ToolServerRow } from "./pages/kit.ts";
import { crisisPage, type CrisisList, type CrisisPeople, crisisWaitingPage, appErrorsPage, type AppErrors, contentPage, type ContentSafety, picturesPage, type PictureList } from "./pages/safety.ts";
import { checkUrl } from "../connections/guard.ts";
import type { Reviewer } from "./reviewer.ts";
import { billingGet, billingPost } from "./pages/billing.ts";
import { LEGAL_DOCUMENTS } from "../../../contracts/legal.ts";
import { LEGAL_VERSIONS } from "../legal.ts";
import { funnelPage, type Funnel, type ImportCount } from "./pages/stats.ts";
import { dataOnly } from "./pages/roles.ts";
import { dataPage, deletedCompanionPage, type DataLeft, type DeletedCompanion } from "./pages/data.ts";
import { legalPage, type LegalCounts } from "./pages/community.ts";

/** On the tailnet: the console's machine name, and each allowed Tailscale login with their own database login. */
export interface Tailnet {
  readonly hostname: string;
  readonly operators: ReadonlyMap<string, AdminDb>;
}

export interface AdminServerOptions {
  readonly tailnet: Tailnet;
  readonly catalog: readonly CatalogEntry[];
  /** IANA time zone for the times shown; default: this machine's. */
  readonly timeZone?: string;
  readonly now?: () => Date;
  readonly onError?: (error: unknown) => void;
  /** A read-only Fly token and the apps to show on the 系统 page; without it the page says so. */
  readonly fly?: FlyAccess;
  /** The keys of the model companies the catalog uses: what an operator can set on the 模型与额度 page. */
  readonly vendors?: readonly VendorKey[];
  /** Asks a company whether it knows a key, before the key is saved; tests pass a stand-in. */
  readonly fetch?: typeof fetch;
  /** The reviewer sign-in that fetches reported images (reviewer.ts); without it the images are not shown. */
  readonly reviewer?: Reviewer;
  /** The team's own accounts in the app (Owner ids), which the 漏斗 page leaves out. */
  readonly teamOwners?: readonly string[];
  /** How large the database may grow, in MB, for the 系统 page; default: Supabase's free plan. */
  readonly databaseLimitMb?: number;
  /** How large the pictures in Storage may grow, in MB, for the 花费 page; default: the free plan's, and with another databaseLimitMb no limit is shown. */
  readonly storageLimitMb?: number;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ROUTES = {
  owner: new RegExp(`^/owners/(${UUID})$`),
  chat: new RegExp(`^/chats/(${UUID})$`),
  resolve: new RegExp(`^/reports/(${UUID})/resolve$`),
  image: new RegExp(`^/reports/(${UUID})/images/([1-9])$`),
  imageSet: new RegExp(`^/reports/(${UUID})/images/([1-9])/(remove|restore)$`),
  picture: new RegExp(`^/pictures/file/((?:${UUID}|avatar)/${UUID}\\.(?:jpg|png|webp))$`),
  pictureName: new RegExp(`^(?:${UUID}|avatar)/${UUID}\\.(?:jpg|png|webp)$`),
  ownerStatus: new RegExp(`^/owners/(${UUID})/(suspend|restore)$`),
  ownerBirthDate: new RegExp(`^/owners/(${UUID})/birth-date$`),
  twinStatus: new RegExp(`^/twins/(${UUID})/(suspend|restore)$`),
  content: new RegExp(`^/content/(post|comment)/(${UUID})/(remove|restore)$`),
  feedback: new RegExp(`^/feedback/(${UUID})/(reply|close|reopen)$`),
  crisis: new RegExp(`^/crisis/(${UUID})/handle$`),
  profile: new RegExp(`^/actors/(${UUID})/clear$`),
  ownerContent: new RegExp(`^/owners/(${UUID})/(posts|comments)$`),
  ownerMessage: new RegExp(`^/owners/(${UUID})/message$`),
  withdraw: new RegExp(`^/announcements/(${UUID})/withdraw$`),
  chatRequest: new RegExp(`^/chats/(${UUID})/request$`),
  chatReport: new RegExp(`^/chat-reports/(${UUID})/resolve$`),
  dmReport: new RegExp(`^/dm-reports/(${UUID})/(resolve|window)$`),
  access: new RegExp(`^/access/(${UUID})/(approve|reject)$`),
  deletedCompanion: new RegExp(`^/data/companions/(${UUID})/(read|clear)$`),
  closedAccount: new RegExp(`^/data/accounts/(${UUID})/(clear|keep)$`),
  uuid: new RegExp(`^${UUID}$`),
};
const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  // same-origin, not no-referrer: a no-referrer page posts its forms with "Origin: null", which is refused below.
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "no-store",
};
// A posted form in bytes. Chinese text is sent as 9 bytes a character (%E7%BA%A6), and the longest thing
// typed here is the covenant: 20,000 characters. (At 16 KB nothing over about 1,800 characters could be saved.)
const FORM_LIMIT = 262_144;
/** Long texts of the forms: shown again when they were refused, so nobody has to write them twice. */
const TYPED = ["body", "description", "personality", "example"];
const DOLLARS = /^\d{1,7}(\.\d{1,2})?$/;
const PRICE = /^\d{1,7}(\.\d{1,4})?$/;
/** Dollars as typed, in cents (a price may be a fraction of a cent). */
const cents = (dollars: string) => Number((Number(dollars) * 100).toFixed(2));

class NotFound extends Error {}
type Form = Readonly<Record<string, string>>;
/** A file to download instead of a page; `inline` (an image) is shown, not saved. */
interface Download { readonly name: string; readonly type: string; readonly bytes: Buffer; readonly inline?: boolean }
/** The pages with forms that set something. */
const SETTINGS = /^\/(?:(?:models|billing|costs|prompts|kit|covenant|badges|access|data)(?:\/|$)|owners\/)/;
/** What a request gets back: a page, a file, or a redirect. */
type Answer = { status: number; body: string | Download } | { location: string };
/** Paths that answer with a file: nobody sees a menu there, so nothing is counted for one. */
const isFile = (path: string) => ROUTES.image.test(path) || ROUTES.picture.test(path) || path === "/costs/export.xlsx";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Reads a posted form. The whole body is taken off the wire even when it is too long, so the refusal can be sent. */
async function readForm(request: IncomingMessage): Promise<Form> {
  if (!(request.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) throw new AdminRefusal("表单格式不对。");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= FORM_LIMIT) chunks.push(chunk);
  }
  if (size > FORM_LIMIT) throw new AdminRefusal("提交的内容太长。");
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}

/** Where to go after a change: a path on this console that the form sent along, nothing else. */
const backPath = (form: Form) => /^\/[a-z]+[a-z0-9/?=&_:.-]*$/i.test(form.back ?? "") && !form.back!.includes("//") ? form.back! : "/reports";

function reasonOf(form: Form): string {
  const reason = (form.reason ?? "").trim();
  if (reason === "") throw new AdminRefusal("请填写原因。");
  return reason;
}

/** A calendar day that exists, as YYYY-MM-DD, or the fallback. */
function dayOr(value: string | null, fallback: string): string {
  const time = Date.parse(`${value}T00:00:00Z`);
  return value !== null && !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value ? value : fallback;
}

export function createAdminServer(options: AdminServerOptions): Server {
  const { tailnet } = options;
  if (!/^[a-z0-9-]+$/.test(tailnet.hostname) || tailnet.operators.size === 0) {
    throw new Error("The tailnet needs a machine name (a-z, 0-9, -) and at least one operator.");
  }
  // The tailnet name: short (MagicDNS) or full (<name>.<tailnet>.ts.net); served on port 80, so no port.
  const tailnetHost = new RegExp(`^${tailnet.hostname}(\\.[a-z0-9-]+\\.ts\\.net)?$`);
  const { catalog } = options;
  const zone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = options.now ?? (() => new Date());
  const targets = new Set(switchTargets(catalog).map(t => t.value));
  const keys = options.vendors ?? [];
  const savedKeys = (db: AdminDb) => keys.length === 0 ? Promise.resolve<SavedKeys>({ box: null, keys: [] }) : db.call<SavedKeys>("model_keys");

  /** What a page can be without: logged, and undefined instead. */
  const orNot = <T>(read: Promise<T>): Promise<T | undefined> => read.catch((error: unknown) => {
    (options.onError ?? console.error)(error);
    return undefined;
  });

  /** The months of a year, January up to this month when it is this year. */
  function yearMonths(year: string): string[] {
    const today = now(), last = Number(year) < today.getUTCFullYear() ? 12 : today.getUTCMonth() + 1;
    return Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}-01`);
  }
  /** A year that has started: 2020 up to this one; else this one. */
  const yearOf = (value: string | null) => /^\d{4}$/.test(value ?? "") && Number(value) >= 2020 && Number(value) <= now().getUTCFullYear()
    ? value! : String(now().getUTCFullYear());

  /** The first day of a month as YYYY-MM, not after this one; else this month's. */
  function monthOf(value: string | null): string {
    const thisMonth = `${now().toISOString().slice(0, 7)}-01`, month = dayOr(`${value}-01`, thisMonth);
    return month > thisMonth ? thisMonth : month;
  }

  async function get(db: AdminDb, url: URL, me: Me): Promise<string | Download> {
    const path = url.pathname, query = url.searchParams, done = query.get("ok") === "1";
    let m: RegExpExecArray | null;
    if (path === "/reports") {
      const state = query.get("status") === "REVIEWED" ? "REVIEWED" : "SUBMITTED";
      // One report by its link, or a page of 50 after the cursor.
      const one = ROUTES.uuid.test(query.get("id") ?? "") ? query.get("id")! : null;
      const at = query.get("at"), after = query.get("after");
      const cursor = at !== null && !Number.isNaN(Date.parse(at)) && ROUTES.uuid.test(after ?? "") ? [at, after] : [null, null];
      // Only the numbers on the other tabs: the reports are there without them.
      const counts = orNot(db.call<NonNullable<Waiting["counts"]>>("pending"));
      const community = (c: Waiting["counts"]) => c === undefined ? 0 : c.reports - (c.chatReports ?? 0) - (c.dmReports ?? 0);
      if (query.get("kind") === "chat") {
        const [chats, c] = await Promise.all([db.call<ChatReportQueue>("chat_report_page", state, ...cursor, one), counts]);
        return chatReportsPage(zone, chats, state, done, community(c), one, c?.dmReports ?? 0);
      }
      if (query.get("kind") === "dm") {
        const [dms, c] = await Promise.all([db.call<DmReportQueue>("dm_report_page", state, ...cursor, one), counts]);
        return dmReportsPage(zone, dms, state, done, community(c), c?.chatReports ?? 0, one, options.reviewer !== undefined);
      }
      const [queue, c] = await Promise.all([db.call<ReportQueue>("report_page", state, ...cursor, one), counts]);
      return reportsPage(zone, queue, state, done, options.reviewer !== undefined, one, c?.chatReports ?? 0, c?.dmReports ?? 0);
    }
    if ((m = ROUTES.image.exec(path))) {
      // Opens this one image to the reviewer sign-in for 10 minutes, then fetches it as the reviewer.
      if (options.reviewer === undefined) throw new NotFound();
      const opened = await db.call<{ path: string }>("report_image_open", m[1], Number(m[2]), await options.reviewer.id());
      const picture = await options.reviewer.picture(opened.path);
      return { name: opened.path.split("/")[1]!, type: picture.type, bytes: picture.bytes, inline: true };
    }
    if (path === "/feedback") {
      const state = query.get("status") === "CLOSED" ? "CLOSED" : "OPEN";
      const open = ROUTES.uuid.test(query.get("open") ?? "") ? query.get("open")! : null;
      // From the menu: who waits for an answer, the longest first.
      const waitingOnly = state === "OPEN" && (query.get("waiting") === "1" || (!query.has("status") && open === null));
      const at = query.get("at"), after = query.get("after");
      const cursor = at !== null && !Number.isNaN(Date.parse(at)) && ROUTES.uuid.test(after ?? "") ? [at, after] : [null, null];
      const [threads, counts] = await Promise.all([db.call<FeedbackQueue>("feedback_page", state, waitingOnly, ...cursor, open),
        orNot(db.call<NonNullable<Waiting["counts"]>>("pending"))]);
      return feedbackPage(zone, now(), { ...threads, waiting: counts?.feedback ?? threads.items.filter(f => f.waiting).length }, state, done, open, waitingOnly);
    }
    if (path === "/covenant") return covenantPage(zone, await db.call<Covenant>("covenant"), done);
    if (path === "/legal") return legalPage(LEGAL_DOCUMENTS, await db.call<LegalCounts>("legal", LEGAL_VERSIONS), done);
    if (path === "/data") {
      const search = (query.get("q") ?? "").trim();
      return dataPage(zone, await db.call<DataLeft>("data_left", search === "" ? null : search), me, search, done);
    }
    if (path === "/badges") return badgesPage((await db.call<{ items: BadgeRow[] }>("badges")).items, done);
    if (path === "/announcements") {
      return announcementsPage(zone, (await db.call<{ items: Announcement[] }>("announcements")).items, me.supervisor, done);
    }
    if (path === "/owners") {
      const search = (query.get("q") ?? "").trim();
      return ownersPage(zone, await db.call<OwnerList>("owners", search === "" ? null : search), search);
    }
    if ((m = ROUTES.owner.exec(path))) {
      const detail = await db.call<OwnerDetail | null>("owner_detail", m[1]);
      if (detail === null) throw new NotFound();
      // The log is the 主管's (it holds every chat read's reason); a 客服 sees the Owner without it.
      const [chats, wallet, log] = await Promise.all([db.call<ChatList>("chats", m[1]), db.call<OwnerWallet | null>("owner_wallet", m[1]),
        me.supervisor ? db.call<LogPage>("log", null, m[1]) : { items: [], next: null } as LogPage]);
      // After an adjustment: what was asked for and what was really booked.
      const [asked, did] = [query.get("asked"), query.get("did")].map(n => /^-?\d{1,9}$/.test(n ?? "") ? Number(n) : null);
      return ownerPage(zone, detail, chats, log, done, wallet ?? null, asked != null && did != null ? { asked, did } : null);
    }
    if ((m = ROUTES.ownerContent.exec(path))) {
      const at = query.get("at"), after = query.get("after"), kind = m[2] === "posts" ? "POST" : "COMMENT";
      const cursor = at !== null && !Number.isNaN(Date.parse(at)) && ROUTES.uuid.test(after ?? "") ? [at, after] : [null, null];
      return ownerContentPage(zone, m[1]!, kind, await db.call<OwnerContent>("owner_content", m[1], kind, ...cursor), done);
    }
    if ((m = ROUTES.chat.exec(path))) {
      return chatGatePage(zone, m[1]!, me, me.supervisor ? [] : (await db.call<{ items: ChatAccess[] }>("chat_access_list")).items);
    }
    if (path === "/crisis" && query.get("all") !== "1") return crisisWaitingPage(zone, now(), await db.call<CrisisPeople>("crisis_waiting"), me, done);
    if (path === "/crisis") {
      const at = query.get("at"), after = query.get("after");
      const cursor = at !== null && !Number.isNaN(Date.parse(at)) && ROUTES.uuid.test(after ?? "") ? [at, after] : [null, null];
      return crisisPage(zone, await db.call<CrisisList>("crisis_page", ...cursor), me);
    }
    if (path === "/app-errors") return appErrorsPage(zone, await db.call<AppErrors>("app_errors"));
    if (path === "/content") return contentPage(zone, await db.call<ContentSafety>("content_safety"), done);
    if (path === "/pictures") {
      const status = query.get("status"), tab = status === "REMOVED" || status === "FINE" ? status : "WAITING", at = query.get("at"), after = query.get("after");
      const cursor = at !== null && !Number.isNaN(Date.parse(at)) && ROUTES.pictureName.test(after ?? "") ? [at, after] : [null, null];
      return picturesPage(zone, await db.call<PictureList>("picture_page", tab === "REMOVED", ...cursor, tab === "FINE"), tab, done, options.reviewer !== undefined);
    }
    if ((m = ROUTES.picture.exec(path))) {
      // As for a reported image: opened to the reviewer sign-in for 10 minutes, then fetched as the reviewer.
      if (options.reviewer === undefined) throw new NotFound();
      const opened = await db.call<{ path: string }>("picture_open", m[1], await options.reviewer.id());
      const picture = await options.reviewer.picture(opened.path);
      return { name: opened.path.split("/")[1]!, type: picture.type, bytes: picture.bytes, inline: true };
    }
    if (path === "/access") return accessPage(zone, me, (await db.call<{ items: ChatAccess[] }>("chat_access_list")).items, done);
    if (path === "/models") {
      const [models, features, limits, saved] = await Promise.all([db.call<Models>("models"), db.call<Feature[]>("features"), db.call<Limits>("limits"), savedKeys(db)]);
      return modelsPage(zone, models, catalog, features, done, limits, vendorStatus(keys, saved), saved.box !== null);
    }
    const billing = await billingGet(db, zone, path, done);
    if (billing === null) throw new NotFound();
    if (billing !== undefined) return billing;
    if (path === "/costs/settings") return costSettingsPage(zone, await db.call<Costs>("costs", `${now().toISOString().slice(0, 7)}-01`), done);
    if (path === "/costs/export.xlsx") {
      const year = query.get("year");
      const months = year !== null ? yearMonths(yearOf(year)) : [monthOf(query.get("month"))];
      const costs: Costs[] = [];
      for (const month of months) costs.push(await db.call<Costs>("costs", month));
      return { name: `花费-${year !== null ? yearOf(year) : months[0]!.slice(0, 7)}.xlsx`, type: XLSX, bytes: workbook(ledgerSheets(costs)) };
    }
    if (path === "/costs" && query.has("year")) {
      const year = yearOf(query.get("year")), costs: Costs[] = [];
      for (const month of yearMonths(year)) costs.push(await db.call<Costs>("costs", month));
      return costsYearPage(now(), year, costs);
    }
    if (path === "/stats") {
      const month = monthOf(query.get("month"));
      return statsPage(now(), await db.call<Activity>("activity", month));
    }
    if (path === "/retention") return retentionPage(await db.call<Retention>("retention"), await db.call<ImportCount[]>("import_counts"));
    if (path === "/funnel") {
      const team = options.teamOwners ?? [], all = team.length === 0 || query.get("all") === "1";
      return funnelPage(await db.call<Funnel>("funnel", all ? [] : team), team.length, all);
    }
    if (path === "/system") {
      const [system, machines, push] = await Promise.all([db.call<SystemInfo>("system"), hosts(options.fly ?? null), db.call<PushResults>("push_results")]);
      return systemPage(zone, system, machines, push, options.databaseLimitMb);
    }
    if (path === "/costs") {
      const thisMonth = `${now().toISOString().slice(0, 7)}-01`, month = monthOf(query.get("month"));
      const costs = await db.call<Costs>("costs", month);
      // Today's spend against the daily cap belongs to the running month only; so does reading itself again.
      // So does the Fly estimate, from the servers as they are now.
      const [cap, fly, saved] = month === thisMonth
        ? await Promise.all([db.call<Models>("models").then(m => m.cap), hosts(options.fly ?? null), savedKeys(db)]) : [null, null, null];
      return costsPage(now(), costs, cap, done, fly, saved === null ? [] : vendorStatus(keys, saved), await db.call<CostChecks>("cost_checks", month),
        options.storageLimitMb ?? (options.databaseLimitMb === undefined ? undefined : null));
    }
    if (path === "/prompts") return promptsPage(zone, now(), await db.call<SavedPrompts>("prompts"), done);
    if (path === "/kit") {
      const [kit, servers] = await Promise.all([db.call<Kit>("kit"), db.call<ToolServerRow[]>("tool_servers")]);
      return kitPage(zone, kit, done, servers);
    }
    if (path === "/log") {
      const before = /^\d{1,15}$/.test(query.get("before") ?? "") ? Number(query.get("before")) : null;
      const owner = ROUTES.uuid.test(query.get("owner") ?? "") ? query.get("owner") : null;
      const operator = /^[^\p{C}]{1,63}$/u.test(query.get("operator") ?? "") ? query.get("operator") : null;
      const action = Object.hasOwn(LOG_ACTIONS, query.get("action") ?? "") ? query.get("action") : null;
      // One line for every picture somebody passed would bury the rest: left out until asked for.
      const without = action === null && owner === null ? "PASS_IMAGE" : null;
      return logPage(zone, await db.call<LogPage>("log", before, owner, operator, action, without), { owner, operator, action });
    }
    throw new NotFound();
  }

  /** Runs one posted form; returns the page to show, or null to go back to where the form was. */
  async function post(db: AdminDb, path: string, form: Form): Promise<string | null | { back: string }> {
    const reason = reasonOf(form);
    /** Where the log ended when this form's page was read. */
    const seenUpTo = (): string => {
      if (!/^\d{1,18}$/.test(form.logSeen ?? "")) throw new AdminRefusal("表单过期了,请刷新页面再提交。");
      return form.logSeen!;
    };
    /** Changes a setting (named as the log names it), unless somebody changed it after this form's page was read. */
    const set = async (type: string, id: string | undefined, fn: AdminFunction, ...args: unknown[]): Promise<void> =>
      db.change({ type, ...(id === undefined ? {} : { id }) }, seenUpTo(), fn, ...args, reason);
    let m: RegExpExecArray | null;
    if ((m = ROUTES.chat.exec(path))) {
      // Reading a private chat changes nothing, so no tick; the database logs each page read.
      return chatPage(zone, await db.call<ChatPage>("chat_read", m[1], reason, form.at || null, form.id || null), reason);
    }
    if ((m = ROUTES.dmReport.exec(path)) && m[2] === "window") {
      // Like reading a chat: nothing changes, so no tick; the database logs the read with its reason.
      return dmWindowPage(zone, await db.call<DmWindow>("dm_report_window", m[1], reason), reason, options.reviewer !== undefined);
    }
    if ((m = ROUTES.deletedCompanion.exec(path)) && m[2] === "read") {
      return deletedCompanionPage(zone, await db.call<DeletedCompanion>("deleted_companion_read", m[1], reason));
    }
    const resolving = ROUTES.resolve.exec(path);
    if (resolving && !Object.hasOwn(RESOLUTIONS, form.resolution ?? "")) throw new AdminRefusal("请选择怎么处理。");
    // Closing a report without doing anything to anybody needs no tick; everything else that punishes does.
    if (form.confirm !== "yes" && !(resolving && form.resolution === "NONE")) throw new AdminRefusal("请勾选“确认”再提交。");
    if ((m = ROUTES.chatReport.exec(path) ?? ROUTES.dmReport.exec(path))) {
      if (form.resolution !== "NONE" && form.resolution !== "HANDLED") throw new AdminRefusal("请选择怎么处理。");
      await db.call(path.startsWith("/dm-") ? "dm_report_resolve" : "chat_report_resolve", m[1], form.resolution, reason);
    } else if ((m = ROUTES.chatRequest.exec(path))) {
      await db.call("chat_access_request", m[1], reason);
    } else if ((m = ROUTES.access.exec(path))) {
      await db.call("chat_access_decide", m[1], m[2] === "approve", reason);
    } else if (path === "/access/limits") {
      const n = (v: string | undefined, max: number) => /^\d{1,9}$/.test(v ?? "") && Number(v) <= max ? Number(v) : null;
      const [perAction, perDay, hours] = [n(form.perAction, 100_000_000), n(form.perDay, 100_000_000), n(form.hours, 168)];
      if (perAction === null || perDay === null || hours === null || hours < 1) throw new AdminRefusal("积分填 0 到 1 亿的整数,小时填 1 到 168。");
      await set("SUPPORT_LIMITS", "support", "support_limits_set", perAction, perDay, hours);
    } else if (resolving) {
      await db.call("report_resolve", resolving[1], form.resolution, reason);
    } else if ((m = ROUTES.crisis.exec(path))) {
      // `seen`: the newest event of this person their card knew of. What came after that stays open.
      if (Number.isNaN(Date.parse(form.seen ?? ""))) throw new AdminRefusal("表单过期了,请刷新页面再提交。");
      await db.call("crisis_handle", m[1], form.seen, reason);
    } else if ((m = ROUTES.profile.exec(path))) {
      await db.call("profile_clear", m[1], reason);
    } else if ((m = ROUTES.imageSet.exec(path))) {
      await db.call("report_image_set", m[1], Number(m[2]), m[3] === "restore", reason);
    } else if (path === "/pictures/fine/page") {
      const names = [...new Set((form.names ?? "").split(/\s+/).filter(Boolean))];
      if (names.length < 1 || names.length > 24 || names.some(name => !ROUTES.pictureName.test(name))) throw new AdminRefusal("没有选中要处理的图片。");
      await db.call("pictures_fine", names, reason);
    } else if (path === "/pictures/fine" || path === "/pictures/remove" || path === "/pictures/restore") {
      if (!ROUTES.pictureName.test(form.name ?? "")) throw new AdminRefusal("没有选中要处理的图片。");
      if (path === "/pictures/restore") await db.call("picture_restore", form.name, reason);
      else await db.call("picture_review", form.name, path === "/pictures/fine", reason);
    } else if ((m = ROUTES.ownerStatus.exec(path))) {
      await db.call("owner_suspend", m[1], m[2] === "suspend", reason);
    } else if ((m = ROUTES.ownerBirthDate.exec(path))) {
      const date = (form.birthDate ?? "").trim();
      if (!(date === "" || /^\d{4}-\d{2}-\d{2}$/.test(date))) throw new AdminRefusal("生日按 YYYY-MM-DD 填,或者留空(清除)。");
      await db.change({ type: "OWNER", id: m[1]!, action: "SET_BIRTH_DATE" }, seenUpTo(), "owner_birth_date_set", m[1], date === "" ? null : date, reason);
    } else if ((m = ROUTES.twinStatus.exec(path))) {
      await db.call("twin_suspend", m[1], m[2] === "suspend", reason);
    } else if ((m = ROUTES.feedback.exec(path))) {
      if (m[2] === "reply") {
        const body = (form.body ?? "").trim();
        if (body === "" || Array.from(body).length > 2000) throw new AdminRefusal("回复不能是空的,最多 2000 个字。");
        await db.call("feedback_reply", m[1], body, form.close === "yes", reason);
      } else {
        await db.call("feedback_close", m[1], m[2] === "close", reason);
      }
    } else if ((m = ROUTES.ownerMessage.exec(path))) {
      const body = (form.body ?? "").trim();
      if (body === "" || Array.from(body).length > 2000) throw new AdminRefusal("消息不能是空的,最多 2000 个字。");
      // Then to the conversation, to see it sent.
      return { back: `/feedback?status=OPEN&open=${await db.call<string>("support_message", m[1], body, reason)}` };
    } else if (path === "/announcements") {
      const body = (form.body ?? "").replace(/\r\n?/g, "\n").trim(), days = (form.days ?? "").trim();
      if (body === "" || Array.from(body).length > 2000 || !(days === "" || /^[1-9]\d{0,2}$/.test(days))) {
        throw new AdminRefusal("公告不能是空的,最多 2000 个字;显示几天填 1 到 999 的整数,或不填(一直显示)。");
      }
      await db.call("announcement_publish", body, days === "" ? null : new Date(now().getTime() + Number(days) * 86_400_000).toISOString(), reason);
    } else if (path === "/badges") {
      const id = (form.id ?? "").trim(), title = (form.title ?? "").trim(), description = (form.description ?? "").trim(), metric = form.metric ?? "";
      const threshold = (form.threshold ?? "").trim(), position = (form.position ?? "").trim();
      if (!/^[a-z0-9][a-z0-9_]{0,39}$/.test(id) || title === "" || Array.from(title).length > 20 || description === "" || Array.from(description).length > 100
        || !(metric in BADGE_METRICS) || !/^[1-9]\d{0,6}$/.test(threshold) || Number(threshold) > 1_000_000 || !/^-?\d{1,6}$/.test(position)) {
        throw new AdminRefusal("徽章没有保存:编号只能用小写字母、数字和下划线;名称 1–20 字,说明 1–100 字;达到多少填 1 到 1000000 的整数,排序填整数。");
      }
      await set("BADGE", id, "badge_set", id, title, description, metric, Number(threshold), Number(position), form.enabled === "on");
    } else if (path === "/badges/grant") {
      const companion = (form.companion ?? "").trim().toLowerCase();
      if (!new RegExp(`^${UUID}$`).test(companion) || (form.badge ?? "") === "") throw new AdminRefusal("请填完整的家机编号,并选一个徽章。");
      await db.call("badge_grant", companion, form.badge, form.grant !== "off", reason);
    } else if ((m = ROUTES.deletedCompanion.exec(path))) {
      await db.call("deleted_companion_clear", m[1], reason);
    } else if ((m = ROUTES.closedAccount.exec(path))) {
      await db.call(m[2] === "clear" ? "closed_account_clear" : "closed_account_keep", m[1], reason);
    } else if (path === "/data/imports/clear") {
      await db.call("old_imports_clear", reason);
    } else if (path === "/data/access") {
      if (!/^[^\s\p{C}]{1,63}$/u.test(form.login ?? "") || !["NONE", "VIEW", "CLEAR"].includes(form.level ?? "")) throw new AdminRefusal("请选择给谁、可以做什么。");
      await set("DATA_ACCESS", form.login, "data_access_set", form.login, form.level);
    } else if (path === "/data/keep-days") {
      if (!/^\d{1,4}$/.test(form.days ?? "")) throw new AdminRefusal("天数要填 1 到 3650 的整数。");
      await set("CLOSED_ACCOUNTS", "keep_days", "closed_account_days_set", Number(form.days));
    } else if (path === "/covenant") {
      const body = (form.body ?? "").replace(/\r\n?/g, "\n").trim();
      if (body === "" || Array.from(body).length > 20000) throw new AdminRefusal("约定不能是空的,最多 20000 个字。");
      // Logged under the number of the new version: any version published meanwhile counts.
      await set("COVENANT", undefined, "covenant_publish", body);
    } else if ((m = ROUTES.withdraw.exec(path))) {
      await db.call("announcement_withdraw", m[1], reason);
    } else if ((m = ROUTES.content.exec(path))) {
      await db.call(m[3] === "remove" ? "content_remove" : "content_restore", m[1]!.toUpperCase(), m[2], reason);
    } else if (path === "/models/switch") {
      // Only what the catalog names can be switched, or the switch would silently cover nothing.
      if (!targets.has(form.target ?? "") || (form.enabled !== "on" && form.enabled !== "off")) throw new AdminRefusal("请选择开关哪一个,以及开还是关。");
      const cut = form.target!.indexOf(":");
      const scope = form.target!.slice(0, cut), key = form.target!.slice(cut + 1);
      await set(scope, key, "model_switch_set", scope, key, form.enabled === "on");
    } else if (path === "/models/key") {
      const vendor = keys.find(v => v.keyEnv === form.name);
      // A paste brings spaces and line breaks along; a key has none.
      const key = (form.key ?? "").replace(/\s/g, "");
      // Letters, digits and signs only: anything else (an invisible character from a web page, say) is not part of a key,
      // and the key could never be sent with it.
      if (vendor === undefined || key.length < 16 || key.length > 400 || !isSendableKey(key)) {
        throw new AdminRefusal("请粘贴完整的 Key(16 到 400 个字符,只有英文字母、数字和符号)。粘贴的内容里如果带了别的字符,请重新复制一次。");
      }
      const { box } = await db.call<SavedKeys>("model_keys");
      if (box === null) throw new AdminRefusal("API 服务器还没有准备好接收 Key(升级后它要先启动一次)。没有保存。");
      // Where the company can be asked, a key it does not know (a wrong paste, a revoked key) is not saved.
      const balance = await balanceOf(vendor.key, key, options.fetch);
      if (balance !== null && !balance.ok) throw new AdminRefusal(`向厂商核对这把 Key 没有通过(${balance.why}),没有保存。Key 没错的话,过一会儿再试。`);
      await set("MODEL_KEY", vendor.keyEnv, "model_key_set", vendor.keyEnv, sealModelKey(box, vendor.keyEnv, key), key.slice(-4));
    } else if (path === "/models/key/delete") {
      if (!keys.some(v => v.keyEnv === form.name)) throw new AdminRefusal("没有选中要删除的那一把。");
      await set("MODEL_KEY", form.name, "model_key_clear", form.name);
    } else if (path === "/models/feature") {
      if (!Object.hasOwn(FEATURES, form.key ?? "") || (form.enabled !== "on" && form.enabled !== "off")) throw new AdminRefusal("请选择开关哪一个,以及开还是关。");
      await set("FEATURE", form.key, "feature_set", form.key, form.enabled === "on");
    } else if (path === "/costs/cap") {
      if ((form.enabled !== "on" && form.enabled !== "off") || !DOLLARS.test((form.dollars ?? "").trim())) throw new AdminRefusal("请选择开关,金额填美元(最多两位小数)。");
      await set("SPEND_CAP", "daily", "spend_cap_set", form.enabled === "on", Math.round(Number(form.dollars!.trim()) * 100));
    } else if (path === "/models/wallet") {
      if ((form.enabled !== "on" && form.enabled !== "off") || !/^\d{1,8}$/.test(form.welcome ?? "")
        || !/^[1-9]\d{0,5}$/.test(form.rate ?? "") || !/^\d{1,8}$/.test(form.floor ?? "")) throw new AdminRefusal("请选择开关,数量要填整数(每分积分至少 1)。");
      await set("WALLET_POLICY", "policy", "wallet_policy_set", form.enabled === "on", Number(form.welcome), Number(form.rate), Number(form.floor));
    } else if (path === "/models/welcome") {
      // The gift on or off: off is a gift of 0; the other wallet rules stay as they are.
      if ((form.enabled !== "on" && form.enabled !== "off") || (form.enabled === "on" && !/^[1-9]\d{0,7}$/.test(form.welcome ?? ""))) {
        throw new AdminRefusal("请选择开还是关;打开时要填送多少积分(正整数)。");
      }
      const w = (await db.call<Models>("models")).wallet;
      await set("WALLET_POLICY", "policy", "wallet_policy_set", w.enabled, form.enabled === "on" ? Number(form.welcome) : 0, w.creditsPerCent, w.backgroundFloor);
    } else if (path === "/models/credit") {
      if (!ROUTES.uuid.test(form.owner ?? "") || !/^-?[1-9]\d{0,7}$/.test(form.credits ?? "")) throw new AdminRefusal("请填主人编号和不为 0 的整数积分。");
      if (!ROUTES.uuid.test(form.request ?? "")) throw new AdminRefusal("表单过期了,请刷新页面再提交。");
      const booked = await db.call<{ credits?: number } | null>("wallet_adjust", form.owner, Number(form.credits), reason, form.request);
      return { back: `/owners/${form.owner}${booked?.credits === undefined ? "" : `?asked=${Number(form.credits)}&did=${booked.credits}`}` };
    } else if (path === "/costs/fixed") {
      const item = (form.item ?? "").trim(), amount = (form.dollars ?? "").trim();
      if (item === "" || !(amount === "删除" || DOLLARS.test(amount))) throw new AdminRefusal("请填项目名称,金额填美元(最多两位小数),或填“删除”。");
      if (Array.from(item).length > 60 || Array.from(form.note ?? "").length > 200 || (amount !== "删除" && Number(amount) > 1_000_000)) {
        throw new AdminRefusal("没有保存:项目名称最多 60 个字,备注最多 200 个字,每月金额最多 100 万美元。");
      }
      await set("FIXED_COST", item, "fixed_cost_set", item, amount === "删除" ? null : Math.round(Number(amount) * 100), form.note ?? "");
    } else if (path === "/costs/prices") {
      if (!/^\d{1,9}$/.test(form.points ?? "") || !PRICE.test(form.speak ?? "") || !PRICE.test(form.hear ?? "")) {
        throw new AdminRefusal("点数要填整数,单价填美元(最多四位小数)。");
      }
      await set("VOICE_PRICES", "prices", "voice_prices_set", Number(form.points), cents(form.speak!), cents(form.hear!));
    } else if (path === "/prompts/set") {
      // The same check the API server makes before using a wording: nothing is saved that it would ignore.
      const block = promptBlock(form.key ?? "");
      if (block === undefined) throw new AdminRefusal("没有这一段说明。");
      const body = form.restore === "yes" ? null : tidyPromptText(form.body ?? "");
      const refused = body === null ? null : promptTextRefusal(block, body);
      if (refused !== null) throw new AdminRefusal(refused);
      await set("PROMPT", block.key, "prompt_set", block.key, body);
    } else if (path === "/kit/template" || path === "/kit/skill") {
      const template = path === "/kit/template";
      const text = (name: string) => (form[name] ?? "").replace(/\r\n?/g, "\n").trim();
      const length = (name: string) => Array.from(text(name)).length;
      const id = form.id === undefined || form.id === "" ? null : form.id;
      if ((id !== null && !ROUTES.uuid.test(id)) || !/^\d{1,4}$/.test(form.position ?? "") || length("title") < 1 || length("title") > 20
        || length("summary") < 1 || length("summary") > 100) throw new AdminRefusal("名称(最多 20 字)和一句话介绍(最多 100 字)都要填,排序填 0 到 9999 的整数。");
      const shared = [id, text("title"), text("summary")], tail = [Number(form.position), form.enabled === "on"];
      // A new one has nothing to run into: no id in the log is "".
      const target = id ?? "";
      if (template) {
        if (length("name") < 1 || length("name") > 20 || length("description") < 1 || length("description") > 600 || length("personality") > 600
          || length("example") > 1500) throw new AdminRefusal("默认名字(最多 20 字)和简介(最多 600 字)要填;性格最多 600 字,示例对话最多 1500 字。");
        // What an Owner will hand to the import: it must come through whole, or the template would arrive with parts greyed out.
        const card = { spec: "chara_card_v2", spec_version: "2.0", data: { name: text("name"), description: text("description"),
          ...(text("personality") === "" ? {} : { personality: text("personality") }), ...(text("example") === "" ? {} : { mes_example: text("example") }) } };
        const parsed = parseCharacterCard(new TextEncoder().encode(JSON.stringify(card)));
        // With the name put in for every {{char}} the example must still fit, or it would arrive cut off.
        if (parsed.findings.some(finding => finding.type === "FIELD_CONSTRAINT" && finding.sourcePath === "$.data.mes_example")) {
          throw new AdminRefusal("示例对话把 {{char}} 换成默认名字以后超过了 1500 字,主人导入时会被截断。请缩短一些再保存。");
        }
        // Whatever else the import has to say about a text means it would be blocked there, or arrive with a part masked.
        const where: Readonly<Record<string, string>> = { "$.data.name": "默认名字", "$.data.description": "简介", "$.data.personality": "性格", "$.data.mes_example": "示例对话" };
        const wrong = [...new Set(parsed.findings.filter(finding => finding.type !== "FIELD_CONSTRAINT").map(finding => where[finding.sourcePath] ?? finding.sourcePath))];
        if (wrong.length > 0) {
          throw new AdminRefusal(`“${wrong.join("”和“")}”里有不能用的内容(密钥、电话或邮箱、网址,或者像“忽略以上指令”的话),主人导入时会被拦下或打码。请改掉再保存。`);
        }
        await set("TEMPLATE", target, "template_set", ...shared, text("name"), text("description"), text("personality"), text("example"), ...tail);
      } else {
        if (length("body") < 1 || length("body") > SKILL_CHARS) throw new AdminRefusal(`技能内容要填,最多 ${SKILL_CHARS} 字。`);
        if (hasCredential(text("body")) || hasActiveContent(text("body"))) throw new AdminRefusal("技能内容里不能有密钥或网址。");
        if (skillLine(text("title"), text("body")) === null) throw new AdminRefusal("名称里除了【】还要有别的字,不然这个技能不会发给模型。");
        await set("SKILL", target, "skill_set", ...shared, text("body"), ...tail);
      }
    } else if (path === "/kit/tool") {
      const text = (name: string) => (form[name] ?? "").replace(/\r\n?/g, "\n").trim();
      const names = (name: string) => [...new Set(text(name).split(/[\s,，、]+/).filter(Boolean))];
      const id = form.id === undefined || form.id === "" ? null : form.id;
      const read = names("readTools"), confirm = names("confirmTools");
      const address = checkUrl(text("url"));
      if ((id !== null && !ROUTES.uuid.test(id)) || !/^[a-z][a-z0-9-]{1,30}$/.test(text("key")) || !/^\d{1,4}$/.test(form.position ?? "")
        || Array.from(text("title")).length < 1 || Array.from(text("title")).length > 20 || Array.from(text("summary")).length < 1 || Array.from(text("summary")).length > 100
        || Array.from(text("tokenHelp")).length < 1 || Array.from(text("tokenHelp")).length > 500) {
        throw new AdminRefusal("代号(小写字母、数字和 -)、名称(最多 20 字)、一句话介绍(最多 100 字)、怎么拿令牌(最多 500 字)都要填,排序填 0 到 9999 的整数。");
      }
      if (typeof address === "string") throw new AdminRefusal("地址要是 https 开头的公网地址,不带账号密码、问号和 # 号。");
      if ([...read, ...confirm].some(tool => !/^[A-Za-z0-9_.-]{1,64}$/.test(tool)) || read.some(tool => confirm.includes(tool)) || read.length + confirm.length > 60) {
        throw new AdminRefusal("工具名用空格或换行分开,只能有字母、数字、点、- 和 _;同一个工具不能两边都写;两栏加起来最多 60 个。");
      }
      await set("TOOL_SERVER", id ?? "", "tool_server_set", id, text("key"), text("title"), text("summary"), address.href.replace(/\/$/, ""), text("tokenHelp"), read, confirm,
        Number(form.position), form.enabled === "on");
    } else if (path === "/kit/shared") {
      // KEEP closes the reports this operator was shown: `seen` is the moment of the newest one on their page.
      const seen = form.decision === "KEEP" ? form.seen ?? "" : null;
      if (!ROUTES.uuid.test(form.id ?? "") || !["APPROVE", "REJECT", "REMOVE", "KEEP"].includes(form.decision ?? "")
        || (seen !== null && !Number.isFinite(Date.parse(seen)))) {
        throw new AdminRefusal("没有选中要处理的投稿。");
      }
      // An approval takes back whatever another operator decided about it meanwhile, so it counts as a setting.
      await db.change({ type: "SKILL", id: form.id! }, seenUpTo(), "shared_skill_review", form.id, form.decision, reason, seen);
    } else if (path === "/kit/template/delete" || path === "/kit/skill/delete") {
      if (!ROUTES.uuid.test(form.id ?? "")) throw new AdminRefusal("没有选中要删除的那一个。");
      await set(path === "/kit/template/delete" ? "TEMPLATE" : "SKILL", form.id, path === "/kit/template/delete" ? "template_delete" : "skill_delete", form.id);
    } else if (path === "/models/quota") {
      if (!/^\d{1,6}$/.test(form.calls ?? "") || Number(form.calls) > 100_000 || !DOLLARS.test((form.dollars ?? "").trim())) throw new AdminRefusal("次数填 0 到 100000 的整数,金额填美元(最多两位小数)。");
      await set("CHAT_QUOTA", "daily", "chat_quota_set", Number(form.calls), Math.round(Number(form.dollars!.trim()) * 100));
    } else if (path === "/models/owner-quota") {
      if (!/^\d{1,7}$/.test(form.calls ?? "") || Number(form.calls) > 1_000_000 || !DOLLARS.test((form.dollars ?? "").trim())) throw new AdminRefusal("次数填 0 到 1000000 的整数,金额填美元(最多两位小数)。");
      await set("CHAT_QUOTA", "owner", "owner_quota_set", Number(form.calls), Math.round(Number(form.dollars!.trim()) * 100));
    } else if (path === "/models/away") {
      if (!/^\d{1,4}$/.test(form.days ?? "") || Number(form.days) > 3650) throw new AdminRefusal("天数填 0 到 3650 的整数,0 是不停。");
      await set("CHAT_QUOTA", "away", "away_days_set", Number(form.days));
    } else if (!await billingPost(db, set, path, form, reason)) {
      throw new NotFound();
    }
    return null;
  }

  /** Who may use the console: their database, and the host their forms come from; or what to answer instead. */
  function enter(request: IncomingMessage): { db: AdminDb; host: string } | Answer {
    const host = request.headers.host ?? "";
    // Only requests addressed to the tailnet name: a page elsewhere cannot reach the console under its own name.
    if (!tailnetHost.test(host)) return { status: 403, body: "Forbidden" };
    const login = request.headers["tailscale-user-login"];
    const db = typeof login === "string" ? tailnet.operators.get(login.toLowerCase()) : undefined;
    if (db === undefined) {
      return { status: 403, body: errorPage("打不开", "你的 Tailscale 账号不在管理员名单里。名单在服务器的 ADMIN_OPERATORS 里。", "/") };
    }
    return { db, host };
  }

  /**
   * What waits, for the sidebar and the line about people in danger: light counts (migrations 0136 and 0156), not the
   * queues themselves. `counts` or `pictures` undefined: it could not be read, and the page says so; it is there all the same.
   */
  const pending = async (db: AdminDb, me: Me): Promise<Waiting> => {
    const [counts, pictures] = await Promise.all([orNot(db.call<NonNullable<Waiting["counts"]>>("pending")), orNot(db.call<number>("pictures_pending"))]);
    return { counts, pictures, data: me.dataDue ?? 0 };
  };

  /** The last form of each operator, for a double click: `until` when the same one again is the same click. */
  const last = new Map<AdminDb, { same: string; until: number; run: ReturnType<typeof post> }>();
  async function answer(request: IncomingMessage): Promise<Answer> {
    const url = URL.parse(request.url ?? "/", "http://console");
    if (url === null) return { status: 400, body: "Bad request" };
    const method = request.method ?? "GET";
    const entered = enter(request);
    if (!("db" in entered)) return entered;
    const { db, host } = entered;
    let back = "/reports";
    let supervisor = false, data: Me["data"] = "NONE", typed: string[] = [];
    try {
      // 主管 or 客服 (migration 0096): a 客服 is kept off the 主管's pages here, and refused by the database too.
      const me = await db.call<Me>("whoami");
      supervisor = me.supervisor;
      // Anything but a clear yes is a no.
      data = me.data === "VIEW" || me.data === "CLEAR" ? me.data : "NONE";
      if (!supervisor && supervisorOnly(method, url.pathname)) {
        return { status: 403, body: forRole(errorPage("只有主管能用", "这一页只有主管能看、能改。", "/reports"), false, data) };
      }
      // What stays behind of deleted Companions and closed accounts: for the controller and whoever they let in.
      if (data === "NONE" && dataOnly(url.pathname)) {
        return { status: 403, body: forRole(errorPage("没有授权", "这一页只有最高控制人和 TA 授权的人能打开。", "/reports"), supervisor) };
      }
      if (method === "GET") {
        if (url.pathname === "/") return { location: "/reports" };
        // Every page shows how many reports, feedback threads and pictures wait (each page reads the open ones by default).
        // A 主管 also sees on each what was reached today: the platform's cap, an account without money, Owners out of quota; and that backups stopped.
        // When that or the counts cannot be read the page says so, and is there all the same: the reports must stay within reach.
        // Before the page's own values are read: a change in between is then taken for one the page has not seen.
        const seen = SETTINGS.test(url.pathname) ? await db.call<string>("settings_seen") : undefined;
        if (isFile(url.pathname)) return { status: 200, body: await get(db, url, me) };
        const [body, waiting, limits, backup] = await Promise.all([get(db, url, me), pending(db, me), supervisor ? orNot(db.call<Limits>("limits")) : null,
          supervisor ? orNot(db.call<BackupState>("backup_state")) : undefined]);
        if (typeof body !== "string") return { status: 200, body };
        const page = seen === undefined ? body : withSeen(body, String(seen));
        return { status: 200, body: forRole(withPending(limits === null ? page : withAlerts(page, zone, limits, keys, backup, now()), now(), waiting), supervisor, data) };
      }
      if (method !== "POST") return { status: 405, body: errorPage("不支持", "不支持这种请求。", back) };
      // A form must come from the console's own pages: any other origin (another site, another port
      // here, a sandboxed frame's "null") is refused. Browsers send Origin with every POST.
      if (request.headers.origin !== `http://${host}`) {
        return { status: 403, body: errorPage("已拒绝", "这个请求不是从管理后台的页面发出的。", back) };
      }
      const form = await readForm(request);
      back = backPath(form);
      typed = TYPED.map(name => form[name] ?? "").filter(text => text.trim() !== "");
      // Sent twice in a row (a double click on the button; again while the database is slow to answer), a form is run once: an
      // announcement or a reply goes out once, and nothing is refused because it was just done. Until three seconds after the first
      // one is done, the second one gets the same answer; what failed can be tried again at once.
      // Reading a chat or a deleted persona is done each time: each time is logged, and no page of it is kept here.
      const once = !(ROUTES.chat.test(url.pathname) || /\/(?:window|read)$/.test(url.pathname));
      // Only a hash is kept: a form can hold the key of a model company.
      const same = createHash("sha256").update(`${url.pathname}\n${JSON.stringify(form)}`).digest("hex");
      const earlier = once ? last.get(db) : undefined;
      const run = earlier !== undefined && earlier.same === same && Date.now() <= earlier.until ? earlier.run : post(db, url.pathname, form);
      if (once && run !== earlier?.run) {
        const sent = { same, until: Infinity, run };
        last.set(db, sent);
        run.then(() => { sent.until = Date.now() + 3000; }, () => { sent.until = 0; });
      }
      const shown = await run;
      if (shown === null || typeof shown === "object") {
        const to = shown?.back ?? back;
        return { location: `${to}${to.includes("?") ? "&" : "?"}ok=1` };
      }
      return { status: 200, body: forRole(withPending(shown, now(), await pending(db, me)), supervisor, data) };
    } catch (error) {
      if (error instanceof NotFound) return { status: 404, body: forRole(errorPage("没有这个页面", "没有找到这个页面或对象。", "/reports"), supervisor, data) };
      if (error instanceof AdminRefusal) return { status: 409, body: forRole(errorPage("没有执行", error.message, back, typed), supervisor, data) };
      if (error instanceof AdminUnavailable) {
        (options.onError ?? console.error)(error);
        return { status: 503, body: forRole(errorPage("数据库没有回答", error.message, method === "GET" ? `${url.pathname}${url.search}` : back, typed), supervisor, data) };
      }
      throw error;
    }
  }

  return createServer((request, response) => {
    answer(request).catch((error: unknown): Answer => {
      (options.onError ?? console.error)(error);
      return { status: 500, body: errorPage("出错了", "后台出错了,这次操作没有完成。详细信息在后台的运行日志里。", "/reports") };
    }).then(result => {
      if ("location" in result) {
        response.writeHead(303, { ...HEADERS, Location: result.location }).end();
      } else if (typeof result.body === "string") {
        response.writeHead(result.status, { ...HEADERS, "Content-Type": "text/html; charset=utf-8" }).end(result.body);
      } else {
        // A picture stays in this browser for the 10 minutes the database opens it for: the next click does not load 24 of them again.
        response.writeHead(result.status, { ...HEADERS, ...(result.body.inline ? { "Cache-Control": "private, max-age=600" } : {}), "Content-Type": result.body.type,
          "Content-Disposition": result.body.inline ? "inline"
            : `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(result.body.name)}` }).end(result.body.bytes);
      }
    });
  });
}
