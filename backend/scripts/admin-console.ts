/**
 * Starts the admin console on the admin server in the tailnet (Dockerfile.admin starts it behind
 * `tailscale serve`; docs/manual/ADMIN_CONSOLE.md):
 *     ADMIN_OPERATORS='{"<tailscale login>": "postgresql://<their operator login>:...", ...}'
 * Each person on the list uses their own operator login. It listens on 127.0.0.1 only.
 *
 * Every login must be a member of companion_admin.
 */
import pg from "pg";
import { PgAdminDb } from "../src/admin/db.ts";
import { createAdminServer } from "../src/admin/server.ts";
import { ChatCatalog } from "../src/chat/models.ts";
import { Reviewer, reviewerAccess } from "../src/admin/reviewer.ts";

const port = Number(process.env.ADMIN_PORT ?? 8790);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("ADMIN_PORT must be a port from 1024 to 65535.");

const pools: pg.Pool[] = [];
/** Connects as one operator login and says who the database thinks it is. */
async function connect(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 2, application_name: "companion-social-admin" });
  // An idle connection the database drops emits "error"; without a listener that ends the console.
  pool.on("error", (error) => console.error(`PostgreSQL idle connection error: ${error.message}`));
  pools.push(pool);
  const { who } = (await pool.query<{ who: string }>("select session_user as who")).rows[0]!;
  return { db: new PgAdminDb(pool), who };
}
const chat = ChatCatalog.load(), catalog = chat.models;
// Each model company's keys (the first, then the backup when the catalog names one): what an operator can set on the 模型与额度 page.
const vendors = chat.keyNames().map(({ name, provider, backup }) => ({ key: provider, keyEnv: name, backup }));
// The 系统 page: a read-only Fly token (fly tokens create readonly) and the apps to show.
const fly = process.env.FLY_READ_TOKEN ? { token: process.env.FLY_READ_TOKEN,
  apps: (process.env.ADMIN_FLY_APPS ?? "companion-social-api,companion-social-admin").split(",").map(a => a.trim()).filter(Boolean) } : undefined;

if (!process.env.ADMIN_OPERATORS) throw new Error("Set ADMIN_OPERATORS: each Tailscale login with their own operator database URL.");
const listed = JSON.parse(process.env.ADMIN_OPERATORS) as Record<string, unknown>;
const operators = new Map<string, PgAdminDb>();
for (const [login, url] of Object.entries(listed)) {
  if (typeof url !== "string") throw new Error(`ADMIN_OPERATORS: the database URL for ${login} must be a string.`);
  const { db, who } = await connect(url);
  operators.set(login.toLowerCase(), db);
  console.log(`管理员:${login} → 数据库账号 ${who}`);
}
const hostname = process.env.ADMIN_HOSTNAME ?? "companion-admin";
// Reported images (#137): the reviewer sign-in, '{"url","key","email","password"}'; without it the images are not shown.
const reviewer = process.env.ADMIN_MEDIA_REVIEWER ? new Reviewer(reviewerAccess(process.env.ADMIN_MEDIA_REVIEWER)) : undefined;
// Times on the pages: Beijing time, like the days the statistics count by (the server's own clock is UTC).
const timeZone = process.env.ADMIN_TIME_ZONE ?? "Asia/Shanghai";
const server = createAdminServer({ tailnet: { hostname, operators }, catalog, vendors, timeZone, ...(fly ? { fly } : {}), ...(reviewer ? { reviewer } : {}) });
server.listen(port, "127.0.0.1", () => console.log(`管理后台已启动,在 Tailscale 网络里打开 http://${hostname}/`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => { server.close(); void Promise.all(pools.map(pool => pool.end())).then(() => process.exit(0)); });
}
