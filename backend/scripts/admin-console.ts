/**
 * Starts the admin console on the admin server in the tailnet (Dockerfile.admin starts it behind
 * `tailscale serve`; docs/manual/ADMIN_CONSOLE.md):
 *     ADMIN_OPERATORS='{"<tailscale login>": "postgresql://<their operator login>:...", ...}'
 * Each person on the list uses their own operator login. It listens on 127.0.0.1 only.
 *
 * Every login must be a member of companion_admin.
 */
import pg from "pg";
import { ADMIN_POOL, PgAdminDb } from "../src/admin/db.ts";
import { createAdminServer } from "../src/admin/server.ts";
import { ChatCatalog } from "../src/chat/models.ts";
import { Reviewer } from "../src/admin/reviewer.ts";
import { reviewerAccess } from "../src/storage/service-sign-in.ts";

const port = Number(process.env.ADMIN_PORT ?? 8790);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("ADMIN_PORT must be a port from 1024 to 65535.");

const pools: pg.Pool[] = [];
const chat = ChatCatalog.load(), catalog = chat.models;
// Each model company's keys (the first, then the backup when the catalog names one): what an operator can set on the 模型与额度 page.
const vendors = chat.keyNames().map(({ name, provider, backup }) => ({ key: provider, keyEnv: name, backup }));
// The 系统 page: a read-only Fly token (fly tokens create readonly) and the apps to show.
const fly = process.env.FLY_READ_TOKEN ? { token: process.env.FLY_READ_TOKEN,
  apps: (process.env.ADMIN_FLY_APPS ?? "companion-social-api,companion-social-admin").split(",").map(a => a.trim()).filter(Boolean) } : undefined;

if (!process.env.ADMIN_OPERATORS) throw new Error("Set ADMIN_OPERATORS: each Tailscale login with their own operator database URL.");
const listed = JSON.parse(process.env.ADMIN_OPERATORS) as Record<string, unknown>;
const operators = new Map<string, PgAdminDb>();
await Promise.all(Object.entries(listed).map(async ([login, url]) => {
  if (typeof url !== "string") throw new Error(`ADMIN_OPERATORS: the database URL for ${login} must be a string.`);
  const pool = new pg.Pool({ ...ADMIN_POOL, connectionString: url });
  // An idle connection the database drops emits "error"; without a listener that ends the console.
  pool.on("error", (error) => console.error(`PostgreSQL idle connection error: ${error.message}`));
  pools.push(pool);
  operators.set(login.toLowerCase(), new PgAdminDb(pool));
  // A login that does not work (dropped, a new password, a database that is away) is that person's trouble, not everybody's:
  // they get a page that says so, the others work.
  try {
    console.log(`管理员:${login} → 数据库账号 ${(await pool.query<{ who: string }>("select session_user as who")).rows[0]!.who}`);
  } catch (error) {
    console.error(`管理员 ${login} 的数据库账号连不上: ${error instanceof Error ? error.message : String(error)}`);
  }
}));
const hostname = process.env.ADMIN_HOSTNAME ?? "companion-admin";
// Reported images (#137): the reviewer sign-in, '{"url","key","email","password"}'; without it the images are not shown.
const reviewer = process.env.ADMIN_MEDIA_REVIEWER ? new Reviewer(reviewerAccess(process.env.ADMIN_MEDIA_REVIEWER)) : undefined;
// Times on the pages: Beijing time (the server's own clock is UTC). 留存 counts by Beijing days too, 运营数据 and 花费 by UTC days.
const timeZone = process.env.ADMIN_TIME_ZONE ?? "Asia/Shanghai";
// How large the database and the pictures in Storage may grow, in MB; left out: Supabase's free plan. Set both when the plan changes.
const megabytes = (name: string): number | undefined => {
  const value = process.env[name] ? Number(process.env[name]) : undefined;
  if (value !== undefined && (!Number.isInteger(value) || value < 1)) throw new Error(`${name} must be a whole number of megabytes.`);
  return value;
};
const databaseLimitMb = megabytes("ADMIN_DATABASE_LIMIT_MB"), storageLimitMb = megabytes("ADMIN_STORAGE_LIMIT_MB");
// The team's own accounts in the app, by the ids on their pages, separated by commas: the 漏斗 page leaves them out.
const teamOwners = (process.env.ADMIN_TEAM_OWNERS ?? "").split(",").map(id => id.trim().toLowerCase()).filter(Boolean);
if (teamOwners.some(id => !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))) throw new Error("ADMIN_TEAM_OWNERS must be account ids separated by commas.");
const server = createAdminServer({ tailnet: { hostname, operators }, catalog, vendors, timeZone, teamOwners,
  ...(databaseLimitMb === undefined ? {} : { databaseLimitMb }), ...(storageLimitMb === undefined ? {} : { storageLimitMb }), ...(fly ? { fly } : {}), ...(reviewer ? { reviewer } : {}) });
server.listen(port, "127.0.0.1", () => console.log(`管理后台已启动,在 Tailscale 网络里打开 http://${hostname}/`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => { server.close(); void Promise.all(pools.map(pool => pool.end())).then(() => process.exit(0)); });
}
