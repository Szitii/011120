/**
 * Limits (migration 0138), through the real database: what one Owner may use a day over all their
 * Companions, voice under the platform's daily cap, what is written for an Owner who stays away, an
 * agent key of an Owner who may not use the app, what the operators see of it, and how long a
 * statement may hold a connection.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { newAgentToken } from "../src/agent/session.ts";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { PostgresCommunityAdapter } from "../src/community/postgres.ts";
import { createSupabaseMobileHttpServer } from "../src/http/supabase-mobile-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import type { Chat } from "../../contracts/chat.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const server = new PgOwnerExecutor(pool, null);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Limits integration ${groups}: ${name}`); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const one = async (sql: string, values: unknown[] = []): Promise<Json> => (await pool.query(sql, values)).rows[0] as Json;
const keyHash = () => createHash("sha256").update(randomUUID()).digest("hex");

const LOGIN = "admin_test_limits", PASSWORD = "admin-test-only";
await pool.query(`do $$ begin create role ${LOGIN} login password '${PASSWORD}' in role companion_admin; exception when duplicate_object then null; end $$`);
const url = new URL(connectionString);
url.username = LOGIN; url.password = PASSWORD;
const operator = new pg.Client({ connectionString: url.toString() });
await operator.connect();
const admin = async (fn: string, ...args: unknown[]): Promise<Json> =>
  (await operator.query(`select companion_admin.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0]!.r;

/** A new Owner with so many Companions. */
async function newOwner(companions: number) {
  const subject = randomUUID(), owner = randomUUID(), ids: string[] = [];
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `limits-${subject}@example.test`]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, 'Limits')", [owner, subject]);
  for (let i = 0; i < companions; i += 1) {
    const companion = randomUUID(), identity = randomUUID();
    ids.push(companion);
    await pool.query("insert into public.companions (id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [companion, owner]);
    await pool.query(`insert into public.companion_identities (id, owner_id, companion_id, version, display_name, identity_document, source_manifest, content_hash, created_by, approved_by_owner_at)
      values ($1, $2, $3, 1, 'LimitsCompanion', '{"body":"calm"}', '{"fixture":"limits"}', repeat('f', 64), 'IMPORT_FIREWALL', now())`, [identity, owner, companion]);
    await pool.query("update public.companions set current_identity_version_id = $1 where id = $2", [identity, companion]);
  }
  return { subject, owner, companions: ids, port: new PostgresChatAdapter(new PgOwnerExecutor(pool, subject)) };
}
type Person = Awaited<ReturnType<typeof newOwner>>;
/** One model call, booked the way chat_reserve and diary_reserve do. */
const book = async (who: Person, companion: number, cost: number, background = false) => (await one(
  `select companion_private.compute_book($1, $2, $3, $4, $5, $6, $7, 'limits-test', 'm', 'test/1', 100, 100, $8, 'p', 'm', 'r', 'trace', 1, $9) as r`,
  [who.owner, who.companions[companion], background ? "DIARY_ENTRY" : "OWNER_DIRECT_RESPONSE", background ? "DIARY_ENTRY" : "CHAT_MESSAGE", randomUUID(),
    background ? "DIARY" : "CHAT", background, cost, keyHash()])).r as Json;
const hits = async () => (await pool.query("select kind, subject, hits from companion_private.limit_hits order by kind, subject")).rows;

const saved = { quota: await one("select * from companion_private.chat_quota"), cap: await one("select * from companion_private.platform_spend_cap"),
  prices: await one("select * from companion_private.voice_prices"), life: await one("select enabled from companion_private.feature_switches where key = 'COMPANION_LIFE'"),
  adults: await one("select enabled from companion_private.feature_switches where key = 'ADULTS_ONLY'"), wallet: await one("select enabled from companion_private.wallet_policy") };
const servers: Server[] = [];
const listen = (s: Server) => { servers.push(s); return new Promise<string>(resolve => s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`))); };

try {
  // The suites before this one spent and spoke today: that day is over.
  await pool.query("update public.compute_budgets set period_start = period_start - interval '1 day', period_end = period_end - interval '1 day' where period_end > now()");
  await pool.query("update companion_private.voice_usage set created_at = created_at - interval '2 days'");
  await pool.query("update companion_private.wallet_policy set enabled = false");
  await pool.query("delete from companion_private.limit_hits");
  const spent = async () => Number((await one("select companion_private.platform_spent_today() as n")).n);
  assert.equal(await spent(), 0);

  // ---- one Owner, all their Companions ----
  assert.deepEqual([saved.quota.owner_daily_calls, Number(saved.quota.owner_daily_cost_minor), saved.quota.away_days], [600, 200, 14], "the defaults");
  const eve = await newOwner(3);
  await admin("owner_quota_set", 8, 100, "测试");
  for (let i = 0; i < 3; i += 1) for (const companion of [0, 1]) assert.equal((await book(eve, companion, 1)).decision, "RESERVED", `${i} ${companion}`);
  assert.deepEqual(await book(eve, 2, 1, true), { decision: "QUOTA", reason: "OWNER_LIMIT" }, "six of eight calls: a diary leaves the last quarter to the replies");
  assert.deepEqual(await hits(), [], "a diary put off is nothing to report");
  assert.equal((await book(eve, 2, 1)).decision, "RESERVED", "a reply takes it, on a Companion that has not spoken today");
  await pool.query("update public.companions set status = 'DELETED' where id = $1", [eve.companions[0]]);
  assert.equal((await book(eve, 1, 1)).decision, "RESERVED");
  assert.deepEqual(await book(eve, 1, 1), { decision: "QUOTA", reason: "OWNER_LIMIT" }, "a deleted Companion's calls still count");
  assert.equal((await book(eve, 1, 1)).reason, "OWNER_LIMIT");
  assert.deepEqual(await hits(), [{ kind: "OWNER", subject: eve.owner, hits: 2 }]);
  const other = await newOwner(2);
  await admin("owner_quota_set", 1000, 100, "测试");
  assert.equal((await book(other, 0, 60)).decision, "RESERVED", "another Owner has a day of their own");
  assert.equal((await book(other, 1, 41)).reason, "OWNER_LIMIT", "by cost as by calls");
  assert.equal((await book(other, 1, 16, true)).reason, "OWNER_LIMIT", "75 cents for what nobody waits for");
  // Many at once, on several Companions (each has a budget and a lock of its own), take exactly what there is.
  const crowd = await newOwner(5);
  await Promise.all(Array.from({ length: 7 }, () => pool.query("select pg_sleep(0.1)"))); // every connection is open, or the first one takes it all alone
  const race = await Promise.all(Array.from({ length: 200 }, (_, i) => book(crowd, i % 5, 1)));
  assert.equal(race.filter(r => r.decision === "RESERVED").length, 100);
  await pool.query("update companion_private.wallet_policy set enabled = true");
  await admin("wallet_adjust", other.owner, 5000, "测试", randomUUID());
  const byCredits = async (cost: number) => { const call = await book(other, 1, cost); assert.equal(call.decision, "RESERVED");
    return (await one("select count(*)::int as n from companion_private.wallet_holds where compute_tx = $1", [call.transactionId])).n as number; };
  assert.deepEqual([await byCredits(41), await byCredits(30), await byCredits(11)], [1, 0, 1], "an Owner with credits pays only for what the free day does not cover (60 of its 100 cents are used)");
  await pool.query("update companion_private.wallet_policy set enabled = false");
  // One Companion's own budget keeps its last quarter for the replies too.
  const solo = await newOwner(1);
  await admin("owner_quota_set", 1000, 1000, "测试");
  await pool.query("update companion_private.chat_quota set daily_calls = 4, daily_cost_minor = 100");
  for (let i = 0; i < 3; i += 1) assert.equal((await book(solo, 0, 1, true)).decision, "RESERVED");
  assert.deepEqual(await book(solo, 0, 1, true), { decision: "QUOTA", reason: "KEPT_FOR_REPLIES" }, "three of its four calls");
  assert.equal((await book(solo, 0, 1)).decision, "RESERVED", "the fourth answers the Owner");
  const dear = await newOwner(1);
  assert.equal((await book(dear, 0, 76, true)).reason, "KEPT_FOR_REPLIES", "by cost as by calls");
  assert.equal((await book(dear, 0, 76)).decision, "RESERVED");
  await pool.query("update companion_private.chat_quota set daily_calls = $1, daily_cost_minor = $2", [saved.quota.daily_calls, saved.quota.daily_cost_minor]);
  // Through a real turn: the reply ends as it does when a quota is used up.
  const chat = await eve.port.open([eve.companions[1]!], null, keyHash()) as Chat;
  await admin("owner_quota_set", 8, 100, "测试");
  await eve.port.send(chat.id, "在吗", [], keyHash());
  const turn = (await eve.port.claim(chat.id))!;
  assert.deepEqual(await eve.port.reserve({ replyId: turn.replyId, claimId: turn.claimId, purpose: "REPLY", provider: "limits-test", model: "m", pricingVersion: "test/1",
    inputTokens: 100, outputTokens: 100, costMinor: 1, traceId: "t" }), { decision: "QUOTA", reason: "OWNER_LIMIT" });
  await eve.port.finish(turn.replyId, turn.claimId, "QUOTA", null);
  assert.deepEqual(await one("select status, failure from companion_private.chat_messages where id = $1", [turn.replyId]), { status: "FAILED", failure: "QUOTA" });
  passed("one daily limit over all an Owner's Companions, atomically, with a share kept for the replies");

  // ---- the platform's cap: voice counts, and voice and background stop before the replies do ----
  await pool.query("update companion_private.chat_quota set owner_daily_calls = 100000, owner_daily_cost_minor = 100000, daily_calls = 1000, daily_cost_minor = 100000");
  await pool.query("update companion_private.voice_prices set speak_cents_per_million = 10000, hear_cents_per_hour = 60");
  await pool.query("update companion_private.platform_spend_cap set enabled = true, daily_cost_minor = 1000");
  const before = await spent();
  const vic = await newOwner(1);
  await vic.port.voiceUsed("SPEAK", 10_000);
  await vic.port.voiceUsed("HEAR", 90_000);
  assert.equal(await spent(), before + 102, "100 cents spoken and 1.5 heard, rounded up");
  assert.deepEqual(await vic.port.voiceLeft(), { companion: 59, owner: 98 }, "a minute and a half heard is two of the Owner's hundred");
  assert.equal(Number((await admin("models")).cap.spentTodayMinor), before + 102, "the costs page counts the same");
  const upTo = async (cents: number) => { const now = await spent(); assert.ok(now <= cents); await pool.query(
    "insert into companion_private.voice_usage(owner_id, kind, amount) values ($1, 'SPEAK', $2)", [vic.owner, (cents - now) * 100]); assert.equal(await spent(), cents); };
  await upTo(890);
  assert.equal((await vic.port.voiceLeft()).capped, undefined);
  assert.equal((await book(vic, 0, 10, true)).decision, "RESERVED");
  await upTo(901);
  assert.deepEqual(await vic.port.voiceLeft(), { companion: 0, owner: 98, capped: "SPEAK" }, "nine tenths: the Companion types");
  assert.deepEqual(await book(vic, 0, 1, true), { decision: "DISABLED", reason: "PLATFORM_LIMIT" }, "and nothing is written that nobody waits for");
  assert.equal((await book(vic, 0, 1)).decision, "RESERVED", "a reply is");
  assert.equal((await hits()).some(h => h.kind === "PLATFORM"), false);
  await upTo(1000);
  assert.deepEqual(await vic.port.voiceLeft(), { companion: 0, owner: 0, capped: "BOTH" });
  assert.deepEqual(await book(vic, 0, 1), { decision: "DISABLED", reason: "PLATFORM_LIMIT" });
  assert.deepEqual((await hits()).find(h => h.kind === "PLATFORM"), { kind: "PLATFORM", subject: "", hits: 1 });
  let today = (await admin("limits")).today;
  assert.ok(today.cap.reachedAt > today.cap.changedAt && today.cap.spentMinor === 1000 && today.cap.dailyCostMinor === 1000);
  await admin("spend_cap_set", true, 5000, "调高");
  today = (await admin("limits")).today;
  assert.ok(today.cap.reachedAt < today.cap.changedAt, "raised since");
  await pool.query("update companion_private.platform_spend_cap set enabled = false, daily_cost_minor = 0");
  assert.equal((await vic.port.voiceLeft()).capped, undefined, "without a cap nothing stops");
  passed("voice counts against the platform's daily cap; it and background writing stop with the last tenth, replies at the end");
  const tom = await newOwner(1);
  for (let i = 0; i < 3; i += 1) await tom.port.voiceUsed("HEAR", 59_000);
  assert.equal((await tom.port.voiceLeft()).owner, 97, "recordings of up to a minute: by their number");
  await tom.port.voiceUsed("HEAR", 900_000);
  assert.equal((await tom.port.voiceLeft()).owner, 82, "18 minutes in four recordings: by the minute");
  await tom.port.voiceUsed("HEAR", 6_000_000);
  await tom.port.voiceUsed("SPEAK", 6_000_000);
  assert.deepEqual(await tom.port.voiceLeft(), { companion: 59, owner: 0 }, "what a Companion says is counted by the message");
  // A call the company answered with an error (PlatformChatModel): a call of the day, and no money.
  const day = () => one("select settled_calls, reserved_calls, settled_cost_minor::int as cost, reserved_cost_minor::int as held from public.compute_budgets where companion_id = $1", [tom.companions[0]]);
  const spentBefore = await spent(), refusedCall = await book(tom, 0, 7);
  assert.equal(await spent(), spentBefore + 7, "held while it runs");
  await tom.port.settle(refusedCall.transactionId as string, 0, 0, 0, false);
  assert.deepEqual([await spent(), await day()], [spentBefore, { settled_calls: 1, reserved_calls: 0, cost: 0, held: 0 }]);
  passed("an Owner's recordings of a day are limited by their length as well as by their number; a refused call costs nothing");

  // ---- what the operators see and set ----
  await vic.port.providerUnpaid("minimax");
  await vic.port.providerUnpaid("minimax");
  await assert.rejects(vic.port.providerUnpaid("not a provider"), { code: "INVALID_INPUT" });
  await pool.query(`insert into companion_private.model_keys(name, used, balance, reported_at) values
    ('LIMITS_EMPTY_KEY', 'ENV', '{"ok":true,"enough":false,"money":[]}', now()), ('LIMITS_FULL_KEY', 'ENV', '{"ok":true,"enough":true,"money":[]}', now()),
    ('LIMITS_OLD_KEY', 'NONE', '{"ok":true,"enough":false,"money":[]}', now()), ('LIMITS_ODD_KEY', 'STORED', '{"ok":false,"why":"x"}', now())`);
  await pool.query("insert into companion_private.limit_hits(day, kind, subject) values (current_date - 2, 'PROVIDER', 'yesterday'), (current_date - 40, 'OWNER', 'long ago')");
  await admin("away_days_set", 30, "测试");
  const seen = await admin("limits");
  assert.deepEqual([seen.awayDays, seen.owner], [30, { dailyCalls: 100000, dailyCostMinor: 100000, currency: "USD" }]);
  assert.deepEqual(seen.today.providers.map((p: Json) => p.provider), ["minimax"], "today's only");
  assert.deepEqual(seen.today.keys, ["LIMITS_EMPTY_KEY"], "keys in use whose balance is not enough");
  assert.deepEqual(seen.today.failing, [{ name: "LIMITS_ODD_KEY", why: "x" }], "and those that are turned away");
  assert.deepEqual([seen.today.ownerCount, seen.today.owners.map((o: Json) => [o.ownerId, o.displayName])], [3, [[crowd.owner, "Limits"], [other.owner, "Limits"], [eve.owner, "Limits"]]]);
  await assert.rejects(admin("owner_quota_set", -1, 100, "x"), (e: { code?: string }) => e.code === "23514");
  await assert.rejects(admin("away_days_set", 4000, "x"), (e: { code?: string }) => e.code === "23514");
  await assert.rejects(admin("away_days_set", 3, " "), /reason/);
  const log = (await pool.query("select action, detail from companion_private.admin_log where operator = $1 and action in ('OWNER_QUOTA', 'AWAY_DAYS') order by id", [LOGIN])).rows;
  assert.deepEqual([log[0].action, log[0].detail, log.at(-1).detail], ["OWNER_QUOTA", { dailyCalls: 8, dailyCostMinor: 100, before: { dailyCalls: 600, dailyCostMinor: 200 } }, { days: 30, before: 14 }]);
  assert.equal(Number((await one("select count(*) n from companion_private.limit_hits where day < current_date - 31")).n), 1);
  await vic.port.providerUnpaid("minimax");
  assert.equal(Number((await one("select count(*) n from companion_private.limit_hits where day < current_date - 31")).n), 0, "kept for a month");
  const rights = await one(`select bool_or(has_function_privilege(r, f, 'EXECUTE')) as anyone from unnest(array['anon', 'authenticated']) r,
    unnest(array['public.owner_visit()', 'public.provider_unpaid(text)', 'public.agent_key_session(text)', 'companion_admin.limits()', 'companion_admin.owner_quota_set(integer,bigint,text)',
      'companion_admin.away_days_set(integer,text)', 'companion_private.limit_hit(text,text)', 'companion_private.owner_around(uuid)']) f`);
  assert.equal(rights.anyone, false);
  assert.equal((await one("select has_function_privilege('companion_support', 'companion_admin.owner_quota_set(integer,bigint,text)', 'EXECUTE') as r")).r, false, "a 主管's");
  passed("the console reads what was reached today and sets the limits with a reason");

  // ---- an Owner who stays away ----
  const tokens = new Map([["visitor", A.subject]]);
  const project = await listen(createServer((request, response) => {
    const subject = tokens.get(request.headers.authorization?.slice("Bearer ".length) ?? "");
    if (subject === undefined) response.writeHead(403).end('{"error_code":"bad_jwt"}'); else response.end(JSON.stringify({ id: subject, role: "authenticated" }));
  }));
  const api = await listen(createSupabaseMobileHttpServer({ pool, supabaseUrl: project, publishableKey: "test-only" }));
  const ask = async (token: string, path: string) => { const r = await fetch(`${api}/v0/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    return [r.status, (await r.json() as { code?: string }).code] as const; };
  const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
  const chatA = await portA.open([A.companion], null, keyHash()) as Chat;
  await pool.query("delete from companion_private.chat_messages where chat_id = $1", [chatA.id]); // what the suites before this one said here
  await portA.send(chatA.id, "今天好累", [], keyHash());
  const unanswered = (await portA.claim(chatA.id))!;
  await portA.finish(unanswered.replyId, unanswered.claimId, "QUOTA", null);
  // Seven hours of silence: it may write first (chat_greeting_due).
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '7 hours', shown_at = shown_at - interval '7 hours', typing_at = typing_at - interval '7 hours' where chat_id = $1", [chatA.id]);
  await pool.query("insert into companion_private.chat_settings(companion_id, proactive) values ($1, 'OFTEN') on conflict (companion_id) do update set proactive = 'OFTEN'", [A.companion]);
  await pool.query("update companion_private.feature_switches set enabled = true where key = 'COMPANION_LIFE'");
  await pool.query("insert into companion_private.diary_settings(companion_id, auto_write) values ($1, true) on conflict (companion_id) do update set auto_write = true, frequency = 'DAILY'", [A.companion]);
  await pool.query("delete from companion_private.diary_entries where companion_id = $1", [A.companion]);
  await pool.query("delete from companion_private.companion_life where companion_id = $1", [A.companion]);
  await pool.query("delete from companion_private.companion_connections where companion_id = $1", [A.companion]);
  await new PostgresCommunityAdapter(new PgOwnerExecutor(pool, A.subject)).agentSettings({ kind: "COMPANION", id: A.companion }); // its account in the community, made on first use
  const actor = (await one("select a.id from public.community_actors a join public.social_twins t on t.id = a.social_twin_id where t.companion_id = $1", [A.companion])).id as string;
  await pool.query("delete from companion_private.agent_drafts where actor_id = $1", [actor]);
  await pool.query("delete from companion_private.agent_runs where actor_id = $1", [actor]);
  await pool.query("update public.community_posts set created_at = created_at - interval '2 days' where actor_id = $1", [actor]);
  // It is nine in the evening where they are (a diary's hour, 0152), whatever time the test runs; settings the Owner saved.
  const clock = (hour: number) => {
    const offset = (hour - new Date().getUTCHours() + 36) % 24 - 12;
    return pool.query(`insert into companion_private.agent_settings(actor_id, auto_enabled, can_post, active_from, active_to, time_zone, revision) values ($1, true, true, '00:00', '00:00', $2, 2)
      on conflict (actor_id) do update set auto_enabled = true, can_post = true, paused = false, active_from = '00:00', active_to = '00:00', time_zone = excluded.time_zone, revision = 2`,
      [actor, `Etc/GMT${offset > 0 ? `-${offset}` : `+${-offset}`}`]);
  };
  await clock(21);
  const due = async (kinds = ["diary_due", "agent_auto_due", "life_due"]): Promise<string[]> => {
    const found: string[] = [];
    for (const kind of kinds) {
      const list = (await server.query<{ payload: { companionId: string }[] }>(`select public.${kind}(100, true) as payload`, [])).rows[0]!.payload;
      if (list.some(d => d.companionId === A.companion)) found.push(kind);
    }
    return found;
  };
  const all = ["diary_due", "agent_auto_due", "life_due"];
  const lastSeen = (days: number) => pool.query("insert into companion_private.owner_visits(owner_id, last_at) values ($1, now() - make_interval(days => $2)) on conflict (owner_id) do update set last_at = excluded.last_at", [A.owner, days]);
  await admin("away_days_set", 14, "测试");
  await lastSeen(13);
  assert.deepEqual(await due(), all);
  // A daily diary waits for the evening; one several times a day does not.
  await clock(15);
  assert.deepEqual(await due(), ["agent_auto_due", "life_due"], "three in the afternoon");
  await pool.query("update companion_private.diary_settings set frequency = 'OFTEN' where companion_id = $1", [A.companion]);
  assert.deepEqual(await due(), all);
  await pool.query("update companion_private.diary_settings set frequency = 'DAILY' where companion_id = $1", [A.companion]);
  await clock(21);
  // Its chat is answered by an agent on the Owner's own computer: no platform model reads it for a diary, or lives a day for it.
  const agentKey = (scopes: string[]) => pool.query(`insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    values ($1, $2, '本地', $3, $4, now() + interval '1 day')`, [A.owner, A.companion, keyHash(), scopes]);
  const unplug = () => pool.query("delete from companion_private.agent_keys where companion_id = $1 and name = '本地'", [A.companion]);
  await agentKey(["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"]);
  assert.deepEqual(await due(), ["agent_auto_due"]);
  await pool.query("update companion_private.agent_keys set created_at = now() - interval '31 days', expires_at = now() - interval '1 day' where name = '本地'");
  assert.deepEqual(await due(), ["agent_auto_due"], "a key that ran out still holds the chat: only disconnecting gives it back");
  await unplug();
  // One that may post is the only one to post.
  await agentKey(["LOCAL_BINDING", "COMMUNITY_POST"]);
  assert.deepEqual(await due(), ["diary_due", "life_due"]);
  await unplug();
  assert.deepEqual(await due(), all);
  await lastSeen(15);
  assert.deepEqual(await due(), [], "nothing is written for an Owner who has not been here for two weeks");
  await pool.query("insert into companion_private.agent_runs(actor_id, companion_id, status, claim_id, created_at) values ($1, $2, 'WRITING', gen_random_uuid(), now() - interval '10 minutes')", [actor, A.companion]);
  assert.deepEqual(await due(), ["agent_auto_due"], "a run left hanging is still closed");
  await pool.query("delete from companion_private.agent_runs where actor_id = $1", [actor]);
  await admin("away_days_set", 0, "测试");
  assert.deepEqual(await due(), all, "0: never stop");
  await admin("away_days_set", 14, "测试");
  // The Owner opens the app, and it goes on.
  assert.equal((await ask("visitor", "companions"))[0], 200);
  assert.deepEqual(await due(), all);
  const at = (await one("select last_at from companion_private.owner_visits where owner_id = $1", [A.owner])).last_at as Date;
  await ask("visitor", "companions");
  assert.deepEqual((await one("select last_at from companion_private.owner_visits where owner_id = $1", [A.owner])).last_at, at, "written down once an hour, not with every request");
  const newcomer = randomUUID();
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [newcomer, `limits-${newcomer}@example.test`]);
  tokens.set("newcomer", newcomer);
  assert.equal((await ask("newcomer", "companions"))[0], 200);
  assert.ok((await one("select v.last_at from companion_private.owner_visits v join public.owners o on o.id = v.owner_id where o.auth_user_id = $1", [newcomer])).last_at, "from the very first request, which makes the Owner");
  await pool.query("delete from companion_private.owner_visits where owner_id = $1", [A.owner]);
  assert.deepEqual(await due(), all, "nothing known: not away");
  passed("diaries, posts and life stop for an Owner who stays away, and go on when they are back");

  // ---- adults only, and suspended: the Owner, their agent key and the background ----
  const { token, hash } = newAgentToken();
  await pool.query("insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at) values ($1, $2, 'limits', $3, array['COMMUNITY_READ'], now() + interval '1 day')",
    [A.owner, A.companion, hash]);
  await lastSeen(5);
  assert.deepEqual(await ask(token, "agent/capabilities"), [200, undefined]);
  assert.equal(Number((await one("select extract(day from now() - last_at)::int as days from companion_private.owner_visits where owner_id = $1", [A.owner])).days), 5, "an agent is not its Owner coming by");
  await pool.query("update companion_private.feature_switches set enabled = true where key = 'ADULTS_ONLY'");
  await pool.query("delete from companion_private.owner_birth_dates where owner_id = $1", [A.owner]);
  const background = [...all, "chat_reach_due"];
  assert.deepEqual([await ask("visitor", "companions"), await ask(token, "agent/capabilities")], [[403, "BIRTH_DATE_REQUIRED"], [403, "BIRTH_DATE_REQUIRED"]]);
  assert.deepEqual(await due(background), [], "nothing is written for them, and nobody writes to them first");
  await pool.query("insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values ($1, current_date - interval '10 years', 'OPERATOR')", [A.owner]);
  assert.deepEqual([await ask("visitor", "companions"), await ask(token, "agent/capabilities")], [[403, "UNDERAGE"], [403, "UNDERAGE"]]);
  assert.deepEqual(await due(background), []);
  await pool.query("update companion_private.owner_birth_dates set birth_date = '1990-01-01' where owner_id = $1", [A.owner]);
  assert.deepEqual([(await ask("visitor", "companions"))[0], (await ask(token, "agent/capabilities"))[0]], [200, 200]);
  assert.deepEqual(await due(background), background);
  await admin("owner_suspend", A.owner, true, "测试");
  assert.deepEqual([await ask("visitor", "companions"), await ask(token, "agent/capabilities")], [[403, "ACCOUNT_SUSPENDED"], [403, "ACCOUNT_SUSPENDED"]]);
  await admin("owner_suspend", A.owner, false, "测试");
  assert.equal((await ask(token, "agent/capabilities"))[0], 200, "and works again when the Owner does");
  await pool.query("update companion_private.agent_keys set revoked_at = now() where token_hash = $1", [hash]);
  assert.deepEqual(await ask(token, "agent/capabilities"), [401, "INVALID_TOKEN"]);
  passed("an agent key is refused for what its Owner is refused for");

  // ---- a search that matches almost everything ----
  const reader = await newOwner(1), author = await newOwner(1), asker = await pool.connect();
  try {
    await asker.query("begin");
    await asker.query("set local track_functions = 'all'");
    await asker.query("select set_config('request.jwt.claim.sub', $1, true)", [reader.subject]);
    const writer = (await asker.query("insert into public.community_actors(owner_id, kind) values ($1, 'HUMAN') returning id", [author.owner])).rows[0]!.id as string;
    await asker.query("insert into public.community_posts(actor_id, body, source, created_at) select $1, '满天星 ' || n, 'HUMAN_MANUAL', now() - make_interval(mins => n) from generate_series(1, 400) n", [writer]);
    const search = async (cursor: string | null) => (await asker.query("select public.community_search('OWNER', $1, '满天星', 'POST', $2::timestamptz, $3::uuid) as r",
      [reader.owner, ...(cursor?.split("|") ?? [null, null])])).rows[0]!.r as { items: { excerpt: string }[]; nextCursor: string | null };
    const first = await search(null), second = await search(first.nextCursor);
    assert.deepEqual([...first.items, ...second.items].map(item => item.excerpt), Array.from({ length: 40 }, (_, i) => `满天星 ${i + 1}`), "the newest first, page after page");
    const asked = Number((await asker.query("select pg_stat_get_xact_function_calls('companion_private.community_visible(uuid,uuid)'::regprocedure) as n")).rows[0]!.n);
    assert.ok(asked >= 40 && asked <= 50, `whether an author can be seen is asked for what a page shows (${asked} times), not for all 400 matches`);
  } finally {
    await asker.query("rollback");
    asker.release();
  }
  passed("a search for a common word costs a page, not every match");

  // ---- a statement that will not end ----
  const started = Date.now();
  const stuck = Array.from({ length: 7 }, () => server.query("select pg_sleep(60)", []).then(() => null, (error: { code?: string }) => error.code ?? null));
  const notes: string[] = [];
  const scheduler = new BackgroundScheduler({ server, portFor: () => portA, due: "diary_due", what: "diary", platform: false, write: async () => undefined, log: note => notes.push(note) });
  await new Promise(resolve => setTimeout(resolve, 200));
  const refused = await ask("visitor", "companions");
  assert.deepEqual([refused[0], refused[1]], [503, "SERVICE_UNAVAILABLE"], "with every connection taken, a clear no within seconds");
  assert.ok(Date.now() - started < 9_000);
  await scheduler.round();
  assert.deepEqual(await Promise.all(stuck), Array(7).fill("57014"), "the database ends them");
  assert.ok(Date.now() - started < 14_000);
  assert.equal((await ask("visitor", "companions"))[0], 200, "and the connections serve again");
  notes.length = 0;
  await scheduler.round();
  assert.deepEqual(notes, [], "the background goes on by itself");
  passed("a statement is stopped after ten seconds, requests are refused rather than kept waiting, and everything recovers");

  // ---- a database that goes away in the middle of a statement (a restart, a failover) ----
  const cut = server.query("select pg_sleep(60)", []).then(() => null, (error: { code?: string }) => error.code ?? null);
  await new Promise(resolve => setTimeout(resolve, 200));
  const outside = new pg.Client({ connectionString });
  await outside.connect();
  await outside.query("select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'companion-social' and datname = current_database()");
  await outside.end();
  assert.equal(await cut, "57P01", "whoever was waiting is told");
  // Each connection hears of it by itself, an idle one maybe a moment later: a request in that moment is handed a dead one.
  for (const until = Date.now() + 5_000; pool.totalCount > 0 && Date.now() < until;) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(pool.totalCount, 0, "every connection that was cut is let go");
  assert.equal((await ask("visitor", "companions"))[0], 200, "and the process lives on, with new connections");
  passed("losing the database in the middle of a statement costs that statement, not the server");

  // ---- speech gives way to the replies when the Owner's money of the day is nearly gone (migration 0170) ----
  await admin("owner_quota_set", 1000, 200, "测试");
  const max = await newOwner(2);
  assert.equal((await book(max, 0, 150)).decision, "RESERVED");
  assert.deepEqual(await max.port.voiceLeft(), { companion: 60, owner: 100 });
  await max.port.voiceUsed("SPEAK", 4_200); // 42 cents: 8 are left, a voice message may take 7.2
  assert.deepEqual(await max.port.voiceLeft(), { companion: 59, owner: 100 });
  await max.port.voiceUsed("SPEAK", 100);
  assert.deepEqual(await max.port.voiceLeft(), { companion: 0, owner: 100 }, "7 cents left: no room to speak, some to hear (1 cent a minute)");
  assert.equal((await book(max, 1, 6)).decision, "RESERVED", "what was spoken is not taken from the replies");
  assert.deepEqual(await max.port.voiceLeft(), { companion: 0, owner: 100 }, "1 cent left");
  await max.port.voiceUsed("SPEAK", 10, true);
  assert.deepEqual(await max.port.voiceLeft(), { companion: 0, owner: 0 });
  assert.equal((await book(max, 1, 44)).decision, "RESERVED", "all of the Owner's 200 cents are for replies");
  assert.equal((await book(max, 1, 1)).reason, "OWNER_LIMIT");
  assert.equal(Number((await one("select count(*) as n from companion_private.wallets where owner_id = $1", [max.owner])).n), 0, "no credits are asked for while the wallet is off");
  assert.deepEqual(await (await newOwner(1)).port.voiceLeft(), { companion: 60, owner: 100 }, "another Owner's day is their own");
  await pool.query("update companion_private.chat_quota set owner_daily_calls = 100000, owner_daily_cost_minor = 100000");
  passed("speech stops when it and the model calls have used the Owner's money of the day; the replies have all of it");

  // ---- an import keeps no more remarks than a card can have ----
  const imports = new PgOwnerExecutor(pool, max.subject);
  const remarks = (count: number, path: string) => imports.query("select public.create_companion_import($1, encode(sha256(convert_to($1, 'UTF8')), 'hex'), octet_length($1), 'p', 'p', 'LEGACY_CHARACTER_JSON', '{\"candidates\":[]}', $2, $3, $4)",
    ["{}", JSON.stringify(Array.from({ length: count }, (_, n) => ({ id: `f${n}`, type: "PII", severity: "WARNING", sourcePath: path, action: "EXCLUDED", evidenceHash: "a".repeat(64) }))), keyHash(), "b".repeat(64)]);
  await remarks(1_000, "$.data.x");
  await assert.rejects(remarks(1_001, "$.data.x"), { code: "22023" });
  await assert.rejects(remarks(900, "$." + "x".repeat(1_200)), { code: "22023" });
  passed("an import with more than 1,000 remarks, or 1 MB of them, is not kept");
} finally {
  for (const s of servers) { s.closeAllConnections(); s.close(); }
  await pool.query("delete from companion_private.model_keys where name like 'LIMITS_%'").catch(() => undefined);
  await pool.query("delete from companion_private.limit_hits").catch(() => undefined);
  const { quota, cap, prices } = saved;
  await pool.query("update companion_private.chat_quota set daily_calls = $1, daily_cost_minor = $2, owner_daily_calls = $3, owner_daily_cost_minor = $4, away_days = $5",
    [quota.daily_calls, quota.daily_cost_minor, quota.owner_daily_calls, quota.owner_daily_cost_minor, quota.away_days]).catch(() => undefined);
  await pool.query("update companion_private.platform_spend_cap set enabled = $1, daily_cost_minor = $2", [cap.enabled, cap.daily_cost_minor]).catch(() => undefined);
  await pool.query("update companion_private.voice_prices set speak_cents_per_million = $1, hear_cents_per_hour = $2", [prices.speak_cents_per_million, prices.hear_cents_per_hour]).catch(() => undefined);
  await pool.query("update companion_private.wallet_policy set enabled = $1", [saved.wallet.enabled]).catch(() => undefined);
  for (const [key, enabled] of [["COMPANION_LIFE", saved.life.enabled], ["ADULTS_ONLY", saved.adults.enabled]]) {
    await pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, enabled]).catch(() => undefined);
  }
  await pool.query("update companion_private.diary_settings set auto_write = false where companion_id = $1", [A.companion]).catch(() => undefined);
  await pool.query("update companion_private.chat_settings set proactive = 'OFF' where companion_id = $1", [A.companion]).catch(() => undefined);
  await operator.end().catch(() => undefined);
  await pool.query(`drop owned by ${LOGIN}`).catch(() => undefined);
  await pool.query(`drop role if exists ${LOGIN}`).catch(() => undefined);
  await pool.end();
}
console.log(`Limits integration: ${groups} groups passed.`);
