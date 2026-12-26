/**
 * How long the database functions take when a lot is in there. By hand, when one that reads much was changed:
 * the tests run on a nearly empty database, where everything is fast.
 *
 *   export DATABASE_URL=<an empty disposable database on this computer> COMPANION_SOCIAL_DEV_DATABASE=1
 *   npm run dev:mobile:db:init
 *   psql "$DATABASE_URL" -qf backend/scripts/load/fill.sql && psql "$DATABASE_URL" -c "vacuum analyze"
 *   npm run db:load                      every call on its own, then 15 seconds of the usual mix on 7 connections
 *   npm run db:load -- feed              only the calls with "feed" in their name
 *   OTHER_DATABASE_URL=… npm run db:load     and whether a copy of it with other functions answers the same
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import pg from "pg";

const url = process.env.DATABASE_URL, other = process.env.OTHER_DATABASE_URL, only = process.argv[2] ?? "";
if (!url || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw new Error("Set DATABASE_URL to a disposable database and COMPANION_SOCIAL_DEV_DATABASE=1.");
/** The ids fill.sql made: t.u(letter, number). */
const id = (kind: string, n: number) => createHash("md5").update(kind + n).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");

interface Call { name: string; who: number | null; sql: string; args: unknown[] }
const calls: Call[] = [];
const add = (name: string, who: number | null, call: string, ...args: unknown[]) => calls.push({ name, who, sql: `select public.${call} as p`, args });
const read = (name: string, who: number, resource: string, target: string | null = null, mode = "LATEST", filter = "ALL") =>
  add(name, who, "community_read('OWNER',$1,$2,$3,$4,$5)", id("o", who), resource, target, mode, filter);
// Owner 1 has the longest chat, 2 the most followers, 300 is like most, 2500 and 4000 came late.
for (const n of [1, 2, 300, 2500]) {
  add(`chat_list of ${n}`, n, "chat_list()");
  add(`chat_read of ${n}`, n, "chat_read($1,null,null)", id("ch", n));
  add(`home_badges of ${n}`, n, "home_badges()");
  for (const [mode, filter] of [["LATEST", "ALL"], ["LATEST", "HUMAN"], ["FOLLOWING", "ALL"]] as const) read(`feed ${mode} ${filter} of ${n}`, n, "feed", null, mode, filter);
  read(`feed of their own posts of ${n}`, n, "feed", id("ah", n));
  read(`notifications of ${n}`, n, "notifications");
}
read("profile of a popular account", 300, "profile", id("ah", 2));
read("feed of an account that rarely posts", 300, "feed", id("ah", 4990));
read("post with many comments", 300, "detail", id("p", 1));
read("post with many likes", 300, "detail", id("p", 7));
for (const word of ["橘猫", "极光", "量子纠缠"]) add(`search ${word}`, 300, "community_search('OWNER',$1,$2)", id("o", 300), word);
add("topics", 300, "community_topics('OWNER',$1,null,20)", id("o", 300));
add("topic feed", 300, "community_topic_feed('OWNER',$1,'话题1')", id("o", 300));
add("likers of a popular post", 300, "community_likers('OWNER',$1,$2)", id("o", 300), id("p", 7));
add("liked", 300, "community_liked('OWNER',$1)", id("o", 300));
add("bookmarks", 300, "community_bookmarks('OWNER',$1)", id("o", 300));
add("followers of a popular account", 2, "community_follow_list('OWNER',$1,'FOLLOWERS')", id("o", 2));
add("dm_list", 300, "dm_list('INBOX')");
for (const n of [1, 300]) {
  for (const call of ["home_changes", "memory_list", "diary_list"]) add(`${call} of ${n}`, n, `${call}($1)`, id("c", n));
  add(`home_week of ${n}`, n, "home_week($1,null)", id("c", n));
}
for (const due of ["diary_due", "agent_auto_due", "chat_reminder_due", "chat_reach_due", "life_due", "memory_due", "chat_first_word_due"]) add(due, null, `${due}(100,true)`);

const connect = async (to: string) => { const client = new pg.Client({ connectionString: to }); await client.connect(); return client; };
/** As PgOwnerExecutor asks; what it changed is undone. */
async function ask(client: pg.Client, call: Call): Promise<{ ms: number; answer: unknown }> {
  await client.query(`begin; set local role companion_api; set local statement_timeout = '60s'; set local jit = off${call.who === null ? "" : `; select set_config('request.jwt.claim.sub', '${id("u", call.who)}', true)`}`);
  const start = performance.now();
  const answer = await client.query(call.sql, call.args).then(result => result.rows[0]?.p as unknown, (error: pg.DatabaseError) => `${error.code} ${error.message}`);
  const ms = performance.now() - start;
  await client.query("rollback");
  return { ms, answer };
}
const middle = (all: number[], at = 0.5) => all.sort((a, b) => a - b)[Math.floor(all.length * at)]!.toFixed(1).padStart(9);

const first = await connect(url), second = other === undefined ? undefined : await connect(other);
console.log(`${"".padEnd(48)}  first ms  middle ms`);
let different = 0;
for (const call of calls.filter(c => c.name.includes(only))) {
  const { ms, answer } = await ask(first, call), again: number[] = [];
  for (const until = performance.now() + 3_000; again.length < 10 && (again.length === 0 || performance.now() < until);) again.push((await ask(first, call)).ms);
  let note = typeof answer === "string" ? answer : "";
  if (second !== undefined) try { assert.deepEqual((await ask(second, call)).answer, answer); } catch { different += 1; note += "  the other database answers differently"; }
  console.log(`${call.name.padEnd(48)} ${middle([ms])} ${middle(again)}  ${note}`);
}
await second?.end();
if (second !== undefined) console.log(`${different} answers differ`);

if (only === "") {
  const took = new Map<string, number[]>(), until = performance.now() + 15_000;
  await Promise.all(Array.from({ length: 7 }, async () => {
    const client = await connect(url);
    while (performance.now() < until) {
      const n = 2001 + Math.floor(Math.random() * 2900), dice = Math.random();
      const [name, sql, ...args] = dice < 0.4 ? ["chat_list", "chat_list()"] : dice < 0.65 ? ["home_badges", "home_badges()"] : dice < 0.85 ? ["chat_read", "chat_read($1,null,null)", id("ch", n)]
        : ["feed", "community_read('OWNER',$1,'feed',null,'LATEST','ALL')", id("o", n)];
      const { ms } = await ask(client, { name: name!, who: n, sql: `select public.${sql} as p`, args });
      took.set(name!, [...took.get(name!) ?? [], ms]);
    }
    await client.end();
  }));
  console.log(`\n${Math.round([...took.values()].flat().length / 15)} calls a second on 7 connections${" ".repeat(12)}middle ms  95% within`);
  for (const [name, all] of took) console.log(`${name.padEnd(48)} ${middle(all)} ${middle(all, 0.95)}`);
}
await first.end();
