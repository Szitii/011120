/**
 * 留存 (migration 0125): who counts as active, cohorts, the per-day numbers, proactive replies
 * and 流失预警, as the console reads them. The fixtures live in March 2100 and the page is read
 * "as of" a moment then (companion_private.retention_at), so nothing else in the database counts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createPgPool } from "../src/persistence/postgres/index.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Retention integration ${groups}: ${name}`); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const TODAY = "2100-03-10";
const NOW = "2100-03-10T12:00:00+08:00";
/** A moment `days` after TODAY (negative: before), at `hour` in Shanghai. */
const at = (days: number, hour: number) => new Date(Date.parse(`${TODAY}T00:00:00+08:00`) + days * 86_400_000 + hour * 3_600_000).toISOString();
/** The Shanghai calendar day `days` after TODAY. */
const day = (days: number) => at(days, 12).slice(0, 10);
const SECRET = "retention secret words";

const people: Person[] = [];
let hash = 0;
const key = () => (hash += 1).toString(16).padStart(64, "0");
async function person(name: string, created: string, status = "ACTIVE"): Promise<Person> {
  const subject = randomUUID(), owner = randomUUID(), actor = randomUUID(), companion = randomUUID(), chat = randomUUID();
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `${name.toLowerCase()}-${subject.slice(0, 8)}@retention-fixture.test`]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name, status, created_at) values ($1, $2, $3, $4, $5)", [owner, subject, name, status, created]);
  await pool.query("insert into public.community_actors(id, owner_id, kind) values ($1, $2, 'HUMAN')", [actor, owner]);
  await pool.query("insert into public.companions(id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [companion, owner]);
  await pool.query("insert into companion_private.chats(id, owner_id, direct_companion_id) values ($1, $2, $3)", [chat, owner, companion]);
  const made = { owner, actor, companion, chat };
  people.push(made);
  return made;
}
interface Person { owner: string; actor: string; companion: string; chat: string }
const say = (p: Person, when: string) => pool.query(`insert into companion_private.chat_messages(chat_id, body, status, key_hash, created_at, shown_at)
  values ($1, $2, 'SENT', $3, $4, $4)`, [p.chat, SECRET, key(), when]);
const hug = (p: Person, when: string) => pool.query(`insert into companion_private.chat_messages(chat_id, action, status, key_hash, created_at, shown_at)
  values ($1, 'HUG', 'SENT', $2, $3, $3)`, [p.chat, key(), when]);
const reply = (p: Person, when: string, replyTo = "OWNER") => pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, body, status, reply_to, created_at, shown_at)
  values ($1, $2, $3, 'SENT', $4, $5, $5)`, [p.chat, p.companion, SECRET, replyTo, when]);
const voice = (p: Person, kind: string, when: string) =>
  pool.query("insert into companion_private.voice_usage(owner_id, kind, amount, created_at) values ($1, $2, 1000, $3)", [p.owner, kind, when]);

try {
  // Kim: signed up 40 days ago; back on day 1, 7 and 30 (10 days ago), then gone: 流失预警, 4 messages ever.
  const kim = await person("Kim", at(-40, 10));
  for (const d of [-40, -39, -33, -10]) await say(kim, at(d, 12));
  await reply(kim, at(-9, 9), "SELF"); // a proactive message left unanswered, on a day Kim was not active
  // Gus: signed up the same day, never came back.
  const gus = await person("Gus", at(-40, 11));
  await say(gus, at(-40, 12));
  // Fay: signed up today and posted (her own person in the community, no chat).
  const fay = await person("Fay", at(0, 8));
  const postId = (await pool.query<{ id: string }>(`insert into public.community_posts(actor_id, body, source, created_at)
    values ($1, $2, 'HUMAN_MANUAL', $3) returning id`, [fay.actor, SECRET, at(0, 9)])).rows[0]!.id;
  // Reg: signed up 20 days ago (only the last 3 days are written), messages 2, 4, 6 with a reply each, a hug, voice and proactive messages.
  const reg = await person("Reg", at(-20, 10));
  for (const [d, n] of [[-2, 2], [-1, 4], [0, 6]] as const) {
    for (let i = 0; i < n; i++) { await say(reg, at(d, d === 0 ? 11.5 : 12)); await reply(reg, at(d, d === 0 ? 11.6 : 12.1)); }
  }
  await hug(reg, at(-1, 13));
  await reply(reg, at(-2, 9), "SELF"); // answered at noon: within 24 hours
  await reply(reg, at(0, 11), "REMINDER"); // answered, but its 24 hours are not over
  for (const kind of ["SPEAK", "SPEAK", "HEAR"]) await voice(reg, kind, at(0, 10));
  // Trying out a voice is no voice message.
  await pool.query("insert into companion_private.voice_usage(owner_id, kind, amount, created_at, sample) values ($1, 'SPEAK', 1000, $2, true)", [reg.owner, at(0, 10)]);
  // Ida (not deleted) and Del (deleted) signed up long ago and only liked a post 8 days ago.
  const ida = await person("Ida", at(-100, 10));
  const del = await person("Del", at(-100, 10), "DELETED");
  for (const p of [ida, del]) await pool.query("insert into public.community_likes(post_id, actor_id, created_at) values ($1, $2, $3)", [postId, p.actor, at(-8, 12)]);

  const r: Json = (await pool.query("select companion_private.retention_at($1) as r", [NOW])).rows[0]!.r;
  assert.equal(r.today, TODAY);
  assert.equal(r.days.length, 30);
  assert.deepEqual([r.days[0].day, r.days.at(-1).day], [day(-29), TODAY]);
  const active = (d: number) => r.days.find((x: Json) => x.day === day(d)).active;
  assert.deepEqual([active(0), active(-1), active(-2), active(-8), active(-10), active(-9)], [2, 1, 1, 2, 1, 0],
    "chat messages, a post and likes make a day active; a proactive message does not");
  assert.deepEqual([r.active7, r.active30], [2, 5]);
  passed("an Owner is active on a day they wrote, did a 小家 action, posted or liked");

  assert.equal(r.cohorts.length, 8);
  assert.ok(r.cohorts[0].week <= TODAY && r.cohorts.every((c: Json, i: number) => i === 0 || c.week < r.cohorts[i - 1].week), "this week first");
  /** The Monday of the week of `day(d)`. */
  const monday = (d: number) => { const t = Date.parse(`${day(d)}T00:00:00Z`); return new Date(t - (new Date(t).getUTCDay() + 6) % 7 * 86_400_000).toISOString().slice(0, 10); };
  const cohortOf = (d: number) => r.cohorts.find((c: Json) => c.week === monday(d));
  assert.deepEqual(cohortOf(-40), { week: cohortOf(-40).week, owners: 2, d1: { eligible: 2, kept: 1 }, d7: { eligible: 2, kept: 1 }, d30: { eligible: 2, kept: 1 } });
  assert.deepEqual(cohortOf(0), { week: cohortOf(0).week, owners: 1, d1: { eligible: 0, kept: 0 }, d7: { eligible: 0, kept: 0 }, d30: { eligible: 0, kept: 0 } },
    "signed up today: no day reached yet");
  assert.deepEqual([cohortOf(-20).owners, cohortOf(-20).d1, cohortOf(-20).d30], [1, { eligible: 1, kept: 0 }, { eligible: 0, kept: 0 }]);
  assert.equal(r.cohorts.reduce((n: number, c: Json) => n + c.owners, 0), 4, "Ida and Del signed up before the 8 weeks");
  passed("cohorts by signup week: day 1, 7 and 30 counted only once the day is over");

  // Active Owner-days in the last 30: Kim -10, Fay 0, Reg -2 -1 0, Ida -8, Del -8.
  assert.deepEqual(r.perDay, {
    ownerDays: 7,
    ownerMessages: { median: 1, p90: 6, total: 13 },
    companionMessages: { median: 0, p90: 7, total: 14 },
    companionVoice: { median: 0, p90: 2, total: 2 },
    ownerVoice: { median: 0, p90: 1, total: 1 },
    proactive: { median: 0, p90: 1, total: 2 },
  });
  assert.deepEqual(r.reach, { sent: 3, settled: 2, replied: 1 }, "Reg answered one; Kim did not; today's is not settled");
  passed("per active Owner per day: messages both ways, voice, proactive; proactive answered within 24 hours");

  assert.deepEqual(r.churn, { items: [
    { id: kim.owner, displayName: "Kim", status: "ACTIVE", lastActive: day(-10), messages: 4 },
    { id: ida.owner, displayName: "Ida", status: "ACTIVE", lastActive: day(-8), messages: 0 }], more: false },
  "active 8 to 13 days ago and not since; not the deleted account; the one who wrote most first");
  assert.ok(!JSON.stringify(r).includes(SECRET), "counts only, never a text");
  passed("流失预警: who was here last week and not this one");

  // ---- 漏斗 (migration 0158), a year later, so that nobody above counts ----
  const funnelAt = async (without: string[] = []): Promise<Json> => (await pool.query("select companion_private.funnel_at($1, $2) as r", ["2101-03-10T12:00:00+08:00", without])).rows[0]!.r;
  const next = (days: number, hour: number) => new Date(Date.parse(at(days, hour)) + 365 * 86_400_000).toISOString();
  /** Signed up then, with a Companion made `after` hours later (null: only long after) the way `parser` names. */
  const comer = async (name: string, created: string, after: number | null, parser?: string): Promise<Person> => {
    const p = await person(name, created), madeAt = new Date(Date.parse(created) + (after ?? 72) * 3_600_000).toISOString();
    await pool.query("update public.companions set created_at = $2 where id = $1", [p.companion, madeAt]);
    await pool.query(`insert into public.companion_identities(owner_id, companion_id, version, display_name, identity_document, source_manifest, content_hash, created_by, approved_by_owner_at)
      values ($1, $2, 1, $3, '{}', $4, repeat('a', 64), 'IMPORT_FIREWALL', now())`, [p.owner, p.companion, name, JSON.stringify(parser === undefined ? {} : { parserVersion: `${parser}/0.1.0` })]);
    return p;
  };
  // Lea (a letter): five messages in her first 24 hours, the last just inside, and there on the first and the seventh day after.
  const lea = await comer("Lea", next(-20, 10), 1, "letter");
  for (const h of [12, 12.1, 12.2, 12.3, 33.9]) await say(lea, next(-20, h));
  await say(lea, next(-13, 12));
  // Tim (a card): four messages and a hug in time, the fifth message too late, but that is the day after.
  const tim = await comer("Tim", next(-20, 10), 23.9, "character-card-json");
  for (const h of [12, 12.1, 12.2, 12.3, 34.1]) await say(tim, next(-20, h));
  await hug(tim, next(-20, 13));
  // Una made hers three days on; Max is not a day old, and Sol signed up the day before yesterday: the day after is just over.
  const una = await comer("Una", next(-20, 10), null, "letter"), max = await comer("Max", next(0, 9), 0.1, "letter"), sol = await comer("Sol", next(-2, 9), 0.1);
  for (let i = 0; i < 6; i++) await say(max, next(0, 10 + i / 10));
  const f = await funnelAt(), of = (weeks: Json[], d: number): Json => { const day = next(d, 12).slice(0, 10); return weeks.find(w => w.week <= day)!; };
  assert.deepEqual([f.today, f.without, f.weeks.length, f.weeks.reduce((n: number, w: Json) => n + w.owners, 0)], ["2101-03-10", 0, 8, 5]);
  assert.deepEqual(of(f.weeks, -20), { week: of(f.weeks, -20).week, owners: 3, made: { eligible: 3, kept: 2 }, spoke: { eligible: 3, kept: 1 }, d1: { eligible: 3, kept: 2 }, d7: { eligible: 3, kept: 1 } });
  assert.deepEqual(of(f.weeks, 0), { week: of(f.weeks, 0).week, owners: 2, made: { eligible: 1, kept: 1 }, spoke: { eligible: 1, kept: 0 }, d1: { eligible: 1, kept: 0 }, d7: { eligible: 0, kept: 0 } },
    "who signed up today counts as signed up, and further when their day is over");
  const wayOf = (way: string | null) => { const { way: _way, ...rest } = f.ways.find((w: Json) => w.way === way) ?? {}; return rest; };
  const one = (kept: number, eligible = 1) => ({ eligible, kept });
  assert.equal(f.ways.length, 4, "letter, card, one without a name for it, and nobody's within a day");
  assert.deepEqual([wayOf("letter"), wayOf("character-card-json"), wayOf(null), wayOf("other")], [{ owners: 1, spoke: one(1), d1: one(1), d7: one(1) }, { owners: 1, spoke: one(0), d1: one(1), d7: one(0) },
    { owners: 1, spoke: one(0), d1: one(0), d7: one(0) }, { owners: 1, spoke: one(0), d1: one(0), d7: one(0, 0) }]);
  const without = await funnelAt([lea.owner, randomUUID()]);
  assert.deepEqual([without.without, of(without.weeks, -20).owners, of(without.weeks, -20).spoke, without.ways.some((w: Json) => w.way === "letter")], [1, 2, one(0, 2), false], "the team's own accounts are left out");
  assert.ok(![SECRET, "Lea", lea.owner].some(word => JSON.stringify(f).includes(word)), "counts only, of nobody by name");
  // The same days as 留存 counts.
  const same: Json = (await pool.query("select companion_private.retention_at('2101-03-10T12:00:00+08:00') as r")).rows[0]!.r;
  assert.deepEqual(f.weeks.map((w: Json) => [w.week, w.owners, w.d1, w.d7]), same.cohorts.map((c: Json) => [c.week, c.owners, c.d1, c.d7]));
  passed(`the funnel: a Companion and five messages within a day, back on the first and the seventh day, by week and by way (${[una, sol].length} who did little are in it too)`);

  // Who may read it: a 主管 through the console function; not a 客服, not the private function.
  const LOGINS = { boss: "retention_test_boss", support: "retention_test_support" };
  for (const [login, role] of [[LOGINS.boss, "companion_admin"], [LOGINS.support, "companion_support"]] as const) {
    await pool.query(`do $$ begin create role ${login} login password 'retention-test-only' in role ${role}; exception when duplicate_object then null; end $$`);
  }
  const as = async (login: string, sql: string) => {
    const url = new URL(connectionString);
    url.username = login; url.password = "retention-test-only";
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try { return (await client.query(sql)).rows[0]; } finally { await client.end(); }
  };
  const live: Json = (await as(LOGINS.boss, "select companion_admin.retention() as r")).r;
  assert.equal(live.days.length, 30);
  assert.deepEqual(Object.keys(live).sort(), ["active30", "active7", "churn", "cohorts", "days", "perDay", "reach", "today"]);
  await assert.rejects(as(LOGINS.boss, `select companion_private.retention_at(now())`), /permission denied/);
  await assert.rejects(as(LOGINS.support, "select companion_admin.retention()"), /permission denied/);
  const steps: Json = (await as(LOGINS.boss, "select companion_admin.funnel(array[gen_random_uuid()]) as r")).r;
  assert.deepEqual(Object.keys(steps).sort(), ["today", "ways", "weeks", "without"]);
  await assert.rejects(as(LOGINS.boss, "select companion_private.funnel_at(now(), '{}')"), /permission denied/);
  await assert.rejects(as(LOGINS.support, "select companion_admin.funnel()"), /permission denied/);
  passed("only a 主管 reads them, and only through the console");
} finally {
  const owners = people.map(p => p.owner);
  await pool.query("delete from public.community_likes where actor_id in (select id from public.community_actors where owner_id = any($1))", [owners]);
  await pool.query("delete from public.community_posts where actor_id in (select id from public.community_actors where owner_id = any($1))", [owners]);
  await pool.query("delete from public.community_actors where owner_id = any($1)", [owners]);
  await pool.query("delete from companion_private.voice_usage where owner_id = any($1)", [owners]);
  // What a Companion was made from is kept for good (immutable_until_purged), but not what these tests made up.
  await pool.query(`do $$ begin set local session_replication_role = replica;
    delete from public.companion_identities where owner_id in (select o.id from public.owners o join auth.users u on u.id = o.auth_user_id where u.email like '%@retention-fixture.test'); end $$`);
  await pool.query("delete from auth.users where email like '%@retention-fixture.test'");
  await pool.end();
}
console.log(`Retention integration passed (${groups} groups).`);
