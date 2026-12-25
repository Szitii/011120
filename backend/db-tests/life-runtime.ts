import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import type { ChatModel } from "../src/chat/model.ts";
import { ChatCatalog } from "../src/chat/models.ts";
import { PlatformChatModel } from "../src/chat/platform.ts";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import type { ChatClaim, LifeJob } from "../src/chat/port.ts";
import type { Chat } from "../../contracts/chat.ts";

// 家机自己的生活 (migrations 0127, 0128): who is due, writing a day once, failures, the ledger, and what a turn is told.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const setup = createPgPool(connectionString);
await setup.query("do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '0.02'); end $$");
await setup.end();

const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", subject: "00000000-0000-0000-0000-0000000000b1" };
const server = createMobileDevHttpServer({ pool, ownerId: A.owner, ownerSubject: A.subject, bearerToken: "life-0" });
const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const portB = new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject));
const keyHash = () => createHash("sha256").update(randomUUID()).digest("hex");
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Life integration ${groups}: ${name}`); };
const setFeature = (enabled: boolean) => pool.query("update companion_private.feature_switches set enabled = $1 where key = 'COMPANION_LIFE'", [enabled]);
/** The hour of the day from which a day is written (7 in the migration): 0 makes it any time, 24 never. */
const fromHour = (hour: number) => pool.query(`create or replace function companion_private.life_hour() returns integer language sql immutable set search_path='' as $$ select ${hour} $$`);

try {
  const base = await new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
  const call = async <T>(path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`${base}/v0/${path}`, {
      method, headers: { Authorization: "Bearer life-0", "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as T };
  };
  const due = async (platform = true) => (await new PgOwnerExecutor(pool, null).query<{ payload: { companionId: string; subject: string }[] }>(
    "select public.life_due($1,$2) as payload", [10, platform])).rows[0]!.payload.map(d => d.companionId);
  const rows = async () => (await pool.query("select day::text, status, body from companion_private.companion_life where companion_id = $1 order by day", [A.companion])).rows;
  const context = async () => (await pool.query("select companion_private.chat_owner_context($1, $2) as c", [A.owner, A.companion])).rows[0].c.life as { day: string; body: string }[];
  const today = (await pool.query("select companion_private.owner_today($1)::text as d", [A.companion])).rows[0].d as string;
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const chat = (await call<Chat>("chats", "POST", { companionIds: [A.companion] })).data;
  await pool.query("delete from companion_private.chat_messages where chat_id = $1", [chat.id]);
  await fromHour(0);

  // ---- off: nothing is written or told ----
  assert.equal((await pool.query("select enabled from companion_private.feature_switches where key = 'COMPANION_LIFE'")).rows[0].enabled, false, "off until we tried it");
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion), await context()], [[], { status: "OFF" }, []]);
  passed("switched off: nobody is due, nothing starts, no turn is told");

  // ---- who is due ----
  await setFeature(true);
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion)], [[], { status: "NOT_DUE" }], "the Owner has not written in three days");
  await portA.send(chat.id, "早呀", [], keyHash());
  await new ChatReplies(devChatModel).drain(chat.id, portA);
  assert.deepEqual(await due(), [A.companion]);
  assert.deepEqual(await due(false), [], "a server without a platform model writes none");
  await fromHour(24);
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion)], [[], { status: "NOT_DUE" }], "too early in the Owner's day");
  await fromHour(0);
  await assert.rejects(portB.lifeBegin(A.companion), { code: "NOT_FOUND" }, "another Owner's Companion");
  passed("due: switched on, the Owner wrote in three days, late enough in their day, on the platform's models");

  // ---- written once a day, by the background round ----
  const written: string[] = [];
  const round = new BackgroundScheduler({ server: new PgOwnerExecutor(pool, null), portFor: subject => new PostgresChatAdapter(new PgOwnerExecutor(pool, subject)),
    due: "life_due", what: "day of its own life", platform: true, log: message => { throw new Error(message); },
    write: async (companionId, port) => { const done = await new ChatReplies(devChatModel).writeLife(companionId, port); written.push(done); } });
  assert.equal(await round.round(), 1);
  assert.deepEqual(written, ["WRITTEN"]);
  assert.deepEqual(await rows(), [{ day: today, status: "DONE", body: "（开发环境假生活）上午我在小家里过了第 1 天\n下午读了几页书" }]);
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion)], [[], { status: "DONE" }], "once a day");
  assert.deepEqual(await context(), [{ day: today, body: "（开发环境假生活）上午我在小家里过了第 1 天\n下午读了几页书" }]);
  // A reply's turn is told it.
  let told: ChatClaim | undefined;
  await portA.send(chat.id, "今天干嘛了", [], keyHash());
  await new ChatReplies({ reply: async turn => { told = turn; return { messages: ["看书呀"] }; } }).drain(chat.id, portA);
  assert.deepEqual(told!.life!.map(d => d.day), [today]);
  passed("a day is written once, by the background round, and every turn is told it");

  // ---- the days before, kept 7 days, handed to the next one ----
  await pool.query("update companion_private.companion_life set day = $2::date where companion_id = $1", [A.companion, day(-1)]);
  await pool.query(`insert into companion_private.companion_life(companion_id, day, status, body) values
    ($1, $2::date, 'DONE', '很久以前'), ($1, $3::date, 'DONE', '前天读书')`, [A.companion, day(-8), day(-2)]);
  let job: LifeJob | undefined;
  const seeing: ChatModel = { reply: async () => ({ pass: true }), life: async given => { job = given; return { text: "上午接着读书" }; } };
  assert.equal(await new ChatReplies(seeing).writeLife(A.companion, portA), "WRITTEN");
  assert.deepEqual([job!.day, job!.recent.map(d => d.day), job!.companion.companionId, typeof job!.companion.identity, job!.companion.settings.revision >= 0],
    [today, [day(-2), day(-1)], A.companion, "object", true], "the persona and settings, and the days before, oldest first");
  assert.deepEqual((await rows()).map(r => r.day), [day(-2), day(-1), today], "older than 7 days: gone");
  assert.deepEqual((await context()).map(d => d.day), [today, day(-1)], "a turn is told today and yesterday");
  passed("the days before go to the next day's writing; 7 are kept; a turn gets two");

  // ---- failures wait an hour; a hanging attempt gives back what it booked ----
  await pool.query("delete from companion_private.companion_life where companion_id = $1 and day = $2::date", [A.companion, today]);
  assert.equal(await new ChatReplies({ reply: async () => ({ pass: true }), life: async () => ({ text: "打给 13800138000" }) }).writeLife(A.companion, portA), "FAILED");
  assert.deepEqual((await rows()).at(-1), { day: today, status: "FAILED", body: null });
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion)], [[], { status: "NOT_DUE" }], "tried again after an hour");
  await pool.query("update companion_private.companion_life set tried_at = now() - interval '61 minutes' where companion_id = $1 and day = $2::date", [A.companion, today]);
  assert.deepEqual(await due(), [A.companion]);
  const catalog = new ChatCatalog({ defaultModel: "fake", decisionModel: null, providers: { fakep: { kind: "anthropic", apiKeyEnv: "FAKE_KEY" } },
    models: [{ id: "fake", name: "Fake", provider: "fakep", model: "fake-1", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true }] }, { FAKE_KEY: "k" });
  const hanging = await portA.lifeBegin(A.companion) as LifeJob;
  assert.equal(hanging.status, "WRITE");
  assert.deepEqual(await portA.lifeBegin(A.companion), { status: "WRITING" });
  const held = await portA.lifeReserve(hanging.lifeId, hanging.claimId, { provider: "fakep", model: "fake-1", pricingVersion: "t", inputTokens: 100, outputTokens: 300, costMinor: 1 });
  assert.equal(held.decision, "RESERVED");
  await pool.query("update companion_private.companion_life set tried_at = now() - interval '4 minutes' where id = $1", [hanging.lifeId]);
  await setFeature(false);
  assert.deepEqual(await portA.lifeBegin(A.companion), { status: "OFF" }, "switched off meanwhile: the hanging attempt is still closed");
  await setFeature(true);
  assert.deepEqual((await rows()).at(-1)!.status, "FAILED", "and counts as a failed one");
  await pool.query("update companion_private.companion_life set tried_at = now() - interval '61 minutes' where id = $1", [hanging.lifeId]);
  const again = await portA.lifeBegin(A.companion) as LifeJob;
  assert.equal(again.lifeId, hanging.lifeId, "the same day's row, taken again after an hour");
  const ledger = async (tx: string) => (await pool.query(`select x.reason_code, x.trigger_event_type, string_agg(e.status, '>' order by e.sequence) as s
    from public.compute_transactions x join public.compute_ledger_entries e on e.transaction_id = x.id where x.id = $1 group by 1, 2`, [tx])).rows[0];
  assert.deepEqual(await ledger((held as { transactionId: string }).transactionId),
    { reason_code: "LIFE_EVENT_EXPRESSION", trigger_event_type: "COMPANION_LIFE", s: "RESERVED>STARTED>FAILED" }, "the hanging call was given back");
  assert.equal(await portA.lifeFinish(hanging.lifeId, hanging.claimId, "太晚了"), false, "the abandoned attempt cannot hand anything in");
  await assert.rejects(portA.lifeFinish(again.lifeId, again.claimId, "长".repeat(301)), "at most 300 characters");
  // Through a platform model: booked and settled.
  const engine = new PlatformChatModel(catalog, async () => ({ text: "- 上午整理了书架\n- 下午学做蛋糕", inputTokens: 200, outputTokens: 20, refused: false, cutOff: false }));
  assert.equal(await portA.lifeFinish(again.lifeId, again.claimId, null), true);
  await pool.query("update companion_private.companion_life set tried_at = now() - interval '61 minutes' where id = $1", [again.lifeId]);
  assert.equal(await new ChatReplies(engine).writeLife(A.companion, portA), "WRITTEN");
  assert.deepEqual((await rows()).at(-1), { day: today, status: "DONE", body: "上午整理了书架\n下午学做蛋糕" });
  const settled = (await pool.query(`select string_agg(e.status, '>' order by e.sequence) as s from public.compute_transactions x
    join public.compute_ledger_entries e on e.transaction_id = x.id where x.companion_id = $1 and x.trigger_event_type = 'COMPANION_LIFE'
      and x.id <> $2 group by x.id`, [A.companion, (held as { transactionId: string }).transactionId])).rows.map(r => r.s);
  assert.deepEqual(settled, ["RESERVED>STARTED>SUCCEEDED"]);
  passed("a failed day waits an hour; a hanging one is taken again and gives back what it booked; booked as LIFE_EVENT_EXPRESSION and settled");

  // ---- the Owner's own key: only when they chose so (0128); their agent never ----
  await pool.query("delete from companion_private.companion_life where companion_id = $1", [A.companion]);
  await pool.query(`insert into companion_private.companion_connections(companion_id, kind, provider, base_url, model, secret, secret_hint, consented_at)
    values ($1, 'BYOK', 'deepseek', 'https://api.deepseek.com/v1', 'deepseek-chat', 'v1.a.b.c', 'abcd', now())`, [A.companion]);
  assert.deepEqual([await due(), await due(false), await portA.lifeBegin(A.companion)], [[], [], { status: "OWN_MODEL" }], "off by default");
  const current = (await call<{ groupActivity: string; companionInteraction: string; model: string | null; ownKeyLife: boolean; revision: number }>(
    `companions/${A.companion}/chat-settings`)).data;
  assert.equal(current.ownKeyLife, false);
  const turned = await call<{ ownKeyLife: boolean }>(`companions/${A.companion}/chat-settings`, "PUT", { groupActivity: current.groupActivity,
    companionInteraction: current.companionInteraction, model: current.model, ownKeyLife: true, revision: current.revision });
  assert.deepEqual([turned.status, turned.data.ownKeyLife], [200, true]);
  assert.deepEqual([await due(), await due(false)], [[A.companion], [A.companion]], "due also on a server without a platform model");
  const own = await portA.lifeBegin(A.companion) as LifeJob;
  assert.equal(own.status, "WRITE");
  assert.equal(own.companion.settings.ownKeyLife, true);
  assert.equal(await portA.lifeFinish(own.lifeId, own.claimId, "上午去看了海"), true);
  assert.deepEqual(await context(), [{ day: today, body: "上午去看了海" }]);
  await pool.query("delete from companion_private.companion_life where companion_id = $1", [A.companion]);
  await pool.query("update companion_private.companion_connections set kind = 'EXTERNAL', provider = null, model = null, name = '本体' where companion_id = $1", [A.companion]);
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion)], [[], { status: "OWN_MODEL" }], "an agent has its own life");
  await pool.query("delete from companion_private.companion_connections where companion_id = $1", [A.companion]);
  await pool.query("update companion_private.chat_settings set own_key_life = false where companion_id = $1", [A.companion]);
  assert.deepEqual(await due(), [A.companion]);
  await pool.query(`insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    values ($1, $2, '本地', $3, array['LOCAL_BINDING','CHAT_RECEIVE','CHAT_REPLY'], now() + interval '1 day')`, [A.owner, A.companion, keyHash()]);
  assert.deepEqual([await due(), await portA.lifeBegin(A.companion)], [[], { status: "OWN_MODEL" }], "nor has one on the Owner's own computer");
  await pool.query("delete from companion_private.agent_keys where companion_id = $1 and name = '本地'", [A.companion]);
  passed("own key: off by default, the Owner turns it on in chat settings, then due without a platform model; never for an agent");

  // ---- switched off again: no turn is told ----
  await setFeature(false);
  assert.deepEqual([await context(), await due()], [[], []]);
  passed("switched off again: the days stay, no turn is told");
} finally {
  await fromHour(7).catch(() => undefined);
  await setFeature(false).catch(() => undefined);
  await pool.query("delete from companion_private.companion_life").catch(() => undefined);
  server.close();
  await pool.end();
}
console.log(`Life integration: ${groups} groups passed.`);
