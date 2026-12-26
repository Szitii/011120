import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import type { Badges, OwnerBirthDate } from "../../contracts/chat.ts";
import type { DmConversation, DmList, DmSendResult } from "../../contracts/dms.ts";
import type { PushJob } from "../src/push/sender.ts";

// 私信 after 0120 (migration 0122): telephone numbers and e-mail addresses go as written, the
// Owner's birth date and the minor rule, the console's correction, the export and account close,
// and a notification for a private message.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const server = new PgOwnerExecutor(pool, null);
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Private message follow-up integration ${groups}: ${name}`); };
const setFeature = (key: string, on: boolean) => pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, on]);
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

// Four new people: an adult (Ann), another adult (Ben), a minor-to-be (Mia), one more adult (Kai).
const people = await Promise.all(["Ann", "Ben", "Mia", "Kai"].map(async name => {
  const subject = randomUUID(), owner = randomUUID();
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `dm2-${subject}@example.test`]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, $3)", [owner, subject, name]);
  const actor = (await pool.query<{ id: string }>("insert into public.community_actors(owner_id, kind, human_display_name) values ($1, 'HUMAN', $2) returning id",
    [owner, name])).rows[0]!.id;
  return { owner, subject, actor };
}));
const [ann, ben, mia, kai] = people as [typeof people[0], typeof people[0], typeof people[0], typeof people[0]];
const servers = people.map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `dm2-${i}` }));
const LOGINS = { boss: "dm2_test_boss", support: "dm2_test_support" };
for (const [login, role] of [[LOGINS.boss, "companion_admin"], [LOGINS.support, "companion_support"]] as const) {
  await pool.query(`do $$ begin create role ${login} login password 'dm2-test-only' in role ${role}; exception when duplicate_object then null; end $$`);
}
const loginUrl = (login: string) => {
  const url = new URL(connectionString);
  url.username = login; url.password = "dm2-test-only";
  return url.toString();
};
const [boss, support] = [new pg.Client({ connectionString: loginUrl(LOGINS.boss) }), new pg.Client({ connectionString: loginUrl(LOGINS.support) })];
await boss.connect(); await support.connect();

try {
  const bases = await Promise.all(servers.map(s => new Promise<string>(resolve =>
    s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))));
  type Who = 0 | 1 | 2 | 3;
  async function call<T>(who: Who, path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer dm2-${who}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as T & { code?: string } };
  }
  const follow = (from: string, to: string) => pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2) on conflict do nothing", [from, to]);
  const unfollow = (from: string, to: string) => pool.query("delete from public.community_follows where actor_id = $1 and target_id = $2", [from, to]);
  const requests = async (who: Who) => (await call<DmList>(who, "dms?box=requests")).data.items;
  await setFeature("USER_DMS", true);

  // ---- the birth date ----
  assert.deepEqual((await call<OwnerBirthDate>(2, "owner/birth-date")).data, { birthDate: null, minor: false });
  const today = (await pool.query<{ d: string }>("select to_char((now() at time zone 'Asia/Shanghai')::date, 'YYYY-MM-DD') as d")).rows[0]!.d;
  const tomorrow = (await pool.query<{ d: string }>("select to_char((now() at time zone 'Asia/Shanghai')::date + 1, 'YYYY-MM-DD') as d")).rows[0]!.d;
  const turned18 = (await pool.query<{ d: string }>("select to_char((now() at time zone 'Asia/Shanghai')::date - interval '18 years', 'YYYY-MM-DD') as d")).rows[0]!.d;
  const almost18 = (await pool.query<{ d: string }>("select to_char((now() at time zone 'Asia/Shanghai')::date - interval '18 years' + interval '1 day', 'YYYY-MM-DD') as d")).rows[0]!.d;
  for (const bad of [tomorrow, "1899-12-31"]) assert.equal((await call(2, "owner/birth-date", "PUT", { birthDate: bad })).status, 400, bad);
  assert.equal((await call(3, "owner/birth-date", "PUT", { birthDate: today })).status, 200, "born today is a date");
  assert.deepEqual((await call<OwnerBirthDate>(0, "owner/birth-date", "PUT", { birthDate: turned18 })).data, { birthDate: turned18, minor: false }, "18 today");
  assert.deepEqual((await call<OwnerBirthDate>(0, "owner/birth-date", "PUT", { birthDate: turned18 })).data.birthDate, turned18, "the same date again");
  const twice = await call(0, "owner/birth-date", "PUT", { birthDate: "1990-01-01" });
  assert.deepEqual([twice.status, twice.data.code], [409, "BIRTH_DATE_SET"]);
  // Kai was "born today": a 主管 corrects it; a 客服 cannot.
  await assert.rejects(support.query("select companion_admin.owner_birth_date_set($1, '1990-05-01', '核对证件')", [kai.owner]), code("42501"));
  await assert.rejects(boss.query("select companion_admin.owner_birth_date_set($1, $2, '核对证件')", [kai.owner, tomorrow]), /invalid birth date/);
  await assert.rejects(boss.query("select companion_admin.owner_birth_date_set($1, '1990-05-01', '')", [kai.owner]), "a reason is needed");
  const corrected = (await boss.query("select companion_admin.owner_birth_date_set($1, '1990-05-01', '核对证件') as r", [kai.owner])).rows[0].r;
  assert.deepEqual(corrected, { birthDate: "1990-05-01", minor: false });
  assert.deepEqual((await boss.query("select companion_admin.owner_detail($1)->'owner'->'birthDate' as b", [kai.owner])).rows[0].b, "1990-05-01");
  await boss.query("select companion_admin.owner_birth_date_set($1, null, '主人要求清除')", [kai.owner]);
  assert.deepEqual((await call<OwnerBirthDate>(3, "owner/birth-date")).data, { birthDate: null, minor: false }, "cleared: the Owner may set it again");
  const log = (await pool.query("select operator, detail from companion_private.admin_log where action = 'SET_BIRTH_DATE' and owner_id = $1 order by id", [kai.owner])).rows;
  assert.deepEqual(log, [{ operator: LOGINS.boss, detail: { from: today, to: "1990-05-01" } }, { operator: LOGINS.boss, detail: { from: "1990-05-01", to: null } }]);
  passed("the birth date: a real day up to today, set once by the Owner, corrected or cleared only by a 主管 (logged)");

  // ---- adults only: the operators' switch (off unless they turn it on) ----
  const gate = async (who: typeof kai) => (await new PgOwnerExecutor(pool, who.subject).query<{ g: string | null }>("select public.owner_age_gate() as g", [])).rows[0]!.g;
  assert.deepEqual([await gate(ann), await gate(kai)], [null, null], "off: nobody is asked for anything");
  await setFeature("ADULTS_ONLY", true);
  assert.deepEqual([await gate(ann), await gate(kai)], [null, "BIRTH_DATE_REQUIRED"], "18 today is let in; no birth date is not");
  const young = await call<{ code: string }>(3, "owner/birth-date", "PUT", { birthDate: almost18 });
  assert.deepEqual([young.status, young.data.code], [403, "UNDERAGE"], "18 tomorrow");
  assert.deepEqual([(await call<OwnerBirthDate>(3, "owner/birth-date")).data, await gate(kai)], [{ birthDate: almost18, minor: true }, "UNDERAGE"],
    "the refused date is kept");
  const again = await call<{ code: string }>(3, "owner/birth-date", "PUT", { birthDate: "1990-05-01" });
  assert.deepEqual([again.status, again.data.code], [409, "BIRTH_DATE_SET"], "so another one cannot simply be tried");
  assert.equal((await call<{ code: string }>(3, "owner/birth-date", "PUT", { birthDate: almost18 })).data.code, "UNDERAGE", "the same answer to the same date");
  await boss.query("select companion_admin.owner_birth_date_set($1, null, '主人说填错了')", [kai.owner]);
  assert.equal(await gate(kai), "BIRTH_DATE_REQUIRED", "a 主管 can clear a mistake");
  // Someone whose date was taken while the switch was off, and says under 18:
  await setFeature("ADULTS_ONLY", false);
  assert.equal((await call(3, "owner/birth-date", "PUT", { birthDate: almost18 })).status, 200);
  await setFeature("ADULTS_ONLY", true);
  assert.equal(await gate(kai), "UNDERAGE");
  await setFeature("ADULTS_ONLY", false);
  assert.equal(await gate(kai), null);
  await boss.query("select companion_admin.owner_birth_date_set($1, null, '测试后清除')", [kai.owner]);
  passed("adults only: with the switch on, no birth date or one under 18 is refused, and the first date given stands until a 主管 corrects it");

  // ---- telephone numbers and e-mail addresses go as written ----
  await follow(ann.actor, ben.actor); await follow(ben.actor, ann.actor);
  const plain = await call<DmSendResult>(0, "dms", "POST", { recipientId: ben.actor, body: "我的电话 13800138000，邮箱 ann@example.com" });
  assert.deepEqual([plain.status, plain.data.message.body], [201, "我的电话 13800138000，邮箱 ann@example.com"]);
  assert.equal((await call(0, `dms/${plain.data.conversation.id}/messages`, "POST", { body: "my password: hunter22" })).data.code, "DM_CONTENT_BLOCKED",
    "the rest of the scan stays");
  passed("telephone numbers and e-mail addresses are no longer masked; a password still is refused");

  // ---- the minor rule ----
  // Ben asks Mia before she says how old she is (unknown: an adult); then she is 17.
  const asked = await call<DmSendResult>(1, "dms", "POST", { recipientId: mia.actor, body: "你好" });
  assert.equal(asked.data.conversation.state, "REQUEST");
  assert.equal((await requests(2)).length, 1);
  // She has asked an adult herself, before.
  const hers = await call<DmSendResult>(2, "dms", "POST", { recipientId: kai.actor, body: "你好" });
  assert.equal(hers.data.conversation.state, "REQUEST");
  await pool.query("insert into companion_private.push_devices(owner_id, installation_id, platform, token) values ($1, 'dm2-mia-phone', 'ios', 'ExponentPushToken[dm2-mia]')", [mia.owner]);
  await setFeature("PUSH", true);
  assert.deepEqual((await call<OwnerBirthDate>(2, "owner/birth-date", "PUT", { birthDate: almost18 })).data, { birthDate: almost18, minor: true }, "18 tomorrow");
  assert.deepEqual([(await requests(2)).length, (await call<Badges>(2, "badges")).data.dmRequests], [0, 0], "the request leaves her list and badge");
  for (const [who, path, body] of [[2, `dms/${asked.data.conversation.id}/accept`, undefined], [2, `dms/${asked.data.conversation.id}/messages`, { body: "你好呀" }],
    [2, "dms", { recipientId: ann.actor, body: "hi" }]] as const) {
    const r = await call(who, path, "POST", body);
    assert.deepEqual([r.status, r.data.code], [403, "DM_MINOR_PROTECTED"], `${who} ${path}: she is told why`);
  }
  // An adult is answered as when they write to another adult, whichever of the two it is, also when the day's new conversations are used up.
  const shape = (r: Awaited<ReturnType<typeof call<DmSendResult>>>) => [r.status, r.data.code, r.data.conversation && { ...r.data.conversation, id: "", other: "", createdAt: "", updatedAt: "", lastMessage: "" }];
  const writes = async (to: string) => [shape(await call<DmSendResult>(0, "dms", "POST", { recipientId: to, body: "hi" })), shape(await call<DmSendResult>(0, "dms", "POST", { recipientId: to, body: "hi 2" }))];
  const adults = await Promise.all(["Uma", "Vic", "Lee"].map(async name => {
    const subject = randomUUID(), owner = randomUUID();
    await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `dm2-${subject}@example.test`]);
    await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, $3)", [owner, subject, name]);
    return { subject, actor: (await pool.query<{ id: string }>("insert into public.community_actors(owner_id, kind, human_display_name) values ($1, 'HUMAN', $2) returning id", [owner, name])).rows[0]!.id };
  }));
  const [uma, vic, lee] = adults as [typeof adults[0], typeof adults[0], typeof adults[0]];
  const [toMinor, toAdult] = [await writes(mia.actor), await writes(uma.actor)];
  assert.deepEqual([toMinor[0]![0], toMinor[1]![1]], [201, "DM_REQUEST_PENDING"]);
  assert.deepEqual(toMinor, toAdult);
  await pool.query(`with u as (insert into auth.users(id, email) select gen_random_uuid(), 'dm2-many-' || g || '@example.test' from generate_series(1, 20) g returning id),
      o as (insert into public.owners(auth_user_id, display_name) select id, 'Many' from u returning id),
      a as (insert into public.community_actors(owner_id, kind, human_display_name) select id, 'HUMAN', 'Many' from o returning id)
    insert into companion_private.dm_conversations(actor_low, actor_high, started_by, state) select least(a.id, $1), greatest(a.id, $1), $1, 'REQUEST' from a`, [lee.actor]);
  for (const to of [mia.actor, vic.actor]) await assert.rejects(new PgOwnerExecutor(pool, lee.subject).query("select public.dm_start($1, 'hi', null, repeat('a', 64))", [to]),
    (error: Error) => error.message === "dm new conversation limit reached");
  assert.deepEqual([(await requests(2)).length, (await call<Badges>(2, "badges")).data.dmRequests], [0, 0], "she is not shown it");
  assert.equal((await pool.query("select count(*)::int as n from companion_private.push_outbox where owner_id = $1", [mia.owner])).rows[0].n, 0, "and her phone is not told");
  // What she had sent is not to be answered any more either: the adult hears only that it cannot be done.
  for (const [path, body] of [[`dms/${hers.data.conversation.id}/accept`, undefined], [`dms/${hers.data.conversation.id}/messages`, { body: "你好" }], ["dms", { recipientId: mia.actor, body: "你好" }]] as const) {
    const r = await call(3, path, "POST", body);
    assert.deepEqual([r.status, r.data.code], [403, "DM_UNAVAILABLE"], path);
  }
  await setFeature("PUSH", false);
  const asSender = (await call<{ conversation: DmConversation }>(1, `dms/${asked.data.conversation.id}/messages`)).data.conversation;
  assert.equal(asSender.canSend, false);
  assert.equal((await call(2, `dms/${asked.data.conversation.id}/decline`, "POST")).status, 200, "declining stays");
  // Following each other, they write; the follow goes, and neither writes any more.
  await follow(ben.actor, mia.actor); await follow(mia.actor, ben.actor);
  const opened = await call<DmSendResult>(1, `dms/${asked.data.conversation.id}/messages`, "POST", { body: "我们互关了" });
  assert.deepEqual([opened.status, opened.data.conversation.state], [201, "OPEN"]);
  assert.equal((await call(2, `dms/${asked.data.conversation.id}/messages`, "POST", { body: "好的" })).status, 201);
  await unfollow(mia.actor, ben.actor);
  for (const who of [1, 2] as const) {
    const r = await call(who, `dms/${asked.data.conversation.id}/messages`, "POST", { body: "还在吗" });
    assert.deepEqual([r.status, r.data.code], [403, who === 2 ? "DM_MINOR_PROTECTED" : "DM_UNAVAILABLE"], `as ${who}`);
    assert.equal((await call<{ conversation: DmConversation }>(who, `dms/${asked.data.conversation.id}/messages`)).data.conversation.canSend, false);
  }
  // Without the rule (her birth date corrected), the open conversation goes on as in 0120.
  await boss.query("select companion_admin.owner_birth_date_set($1, '2000-01-01', '核对证件')", [mia.owner]);
  assert.equal((await call(1, `dms/${asked.data.conversation.id}/messages`, "POST", { body: "还在吗" })).status, 201);
  await boss.query("select companion_admin.owner_birth_date_set($1, $2, '改回')", [mia.owner, almost18]);
  passed("a minor writes only with mutual follows; only the minor is told why, an adult is answered as with anybody, and she is shown nothing");

  // ---- the export and account close ----
  const exported = (await call<{ birthDate: string | null }>(2, "export")).data;
  assert.equal(exported.birthDate, almost18);
  assert.equal((await call<{ birthDate: string | null }>(3, "export")).data.birthDate, null);
  await pool.query("update public.owners set status = 'DELETED', closed_at = now() where id = $1", [kai.owner]);
  await pool.query("update public.owners set status = 'DELETED', closed_at = now() where id = $1", [mia.owner]);
  assert.equal((await pool.query("select count(*)::int as n from companion_private.owner_birth_dates where owner_id = $1", [mia.owner])).rows[0].n, 0);
  passed("the export carries birthDate; closing the account forgets it");

  // ---- a notification for a private message ----
  const [benPhone, annPhone] = [`ExponentPushToken[${ben.owner}]`, `ExponentPushToken[${ann.owner}]`];
  await pool.query("insert into companion_private.push_devices(owner_id, installation_id, platform, token) values ($1, 'dm2-ben-phone', 'ios', $2)", [ben.owner, benPhone]);
  await pool.query("insert into companion_private.push_devices(owner_id, installation_id, platform, token) values ($1, 'dm2-ann-phone', 'ios', $2)", [ann.owner, annPhone]);
  const outbox = async (owner: string) => (await pool.query<{ title: string; body: string; data: Record<string, string> }>(
    "select title, body, data from companion_private.push_outbox where owner_id = $1 order by created_at, id", [owner])).rows;
  const conversation = plain.data.conversation.id;
  await call(0, `dms/${conversation}/messages`, "POST", { body: "推送关着" });
  assert.deepEqual(await outbox(ben.owner), [], "PUSH off: nothing queued");
  await setFeature("PUSH", true);
  await call(1, `dms/${conversation}/read`, "PUT");
  const first = await call<DmSendResult>(0, `dms/${conversation}/messages`, "POST", { body: "秘密内容" });
  await call(0, `dms/${conversation}/messages`, "POST", { body: "第二条" });
  assert.deepEqual(await outbox(ben.owner), [{ title: "Ann", body: "给你发了一条私信",
    data: { kind: "DM", conversationId: conversation, messageId: first.data.message.id } }], "one while unread, without the words");
  // Read before it is due: not sent; the next message after reading queues again.
  await pool.query("update companion_private.push_outbox set due_at = now() - interval '1 second'");
  await call(1, `dms/${conversation}/read`, "PUT");
  assert.deepEqual((await server.query<{ payload: PushJob[] }>("select public.push_claim(50) as payload", [])).rows[0]!.payload
    .filter(job => job.devices.some(d => d.token === benPhone)), []);
  assert.deepEqual(await outbox(ben.owner), []);
  const third = await call<DmSendResult>(0, `dms/${conversation}/messages`, "POST", { body: "第三条" });
  await pool.query("update companion_private.push_outbox set due_at = now() - interval '1 second'");
  const jobs = (await server.query<{ payload: PushJob[] }>("select public.push_claim(50) as payload", [])).rows[0]!.payload;
  const mine = jobs.filter(job => job.devices.some(d => d.token === benPhone));
  assert.deepEqual(mine.map(job => [job.title, job.body, job.data]), [["Ann", "给你发了一条私信", { kind: "DM", conversationId: conversation, messageId: third.data.message.id }]]);
  await server.query("select public.push_done($1::uuid[], '{}') as payload", [jobs.map(job => job.id)]);
  // A request from someone new: "想和你私信"; declined before it is due: not sent.
  const subject = randomUUID(), owner = randomUUID();
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `dm2-${subject}@example.test`]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, 'Zoe')", [owner, subject]);
  await pool.query("insert into public.community_actors(owner_id, kind, human_display_name) values ($1, 'HUMAN', 'Zoe')", [owner]);
  const zoeServer = createMobileDevHttpServer({ pool, ownerId: owner, ownerSubject: subject, bearerToken: "dm2-zoe" });
  servers.push(zoeServer);
  const zoeBase = await new Promise<string>(resolve => zoeServer.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(zoeServer.address() as AddressInfo).port}`)));
  const zoeAsks = await fetch(`${zoeBase}/v0/dms`, { method: "POST", headers: { Authorization: "Bearer dm2-zoe", "Content-Type": "application/json",
    "Idempotency-Key": randomUUID() }, body: JSON.stringify({ recipientId: ann.actor, body: "可以认识一下吗" }) });
  const asking = await zoeAsks.json() as DmSendResult;
  assert.equal(asking.conversation.state, "REQUEST");
  assert.deepEqual(await outbox(ann.owner), [{ title: "Zoe", body: "想和你私信",
    data: { kind: "DM_REQUEST", conversationId: asking.conversation.id, messageId: asking.message.id } }]);
  await call(0, `dms/${asking.conversation.id}/decline`, "POST");
  await pool.query("update companion_private.push_outbox set due_at = now() - interval '1 second'");
  const afterDecline = (await server.query<{ payload: PushJob[] }>("select public.push_claim(50) as payload", [])).rows[0]!.payload;
  assert.equal(afterDecline.filter(job => job.devices.some(d => d.token === annPhone)).length, 0, "declined: not sent");
  // A phone that does not want messages, or a block: nothing queued.
  await pool.query("update companion_private.push_devices set messages = false where owner_id = $1", [ben.owner]);
  await call(1, `dms/${conversation}/read`, "PUT");
  await call(0, `dms/${conversation}/messages`, "POST", { body: "不想收" });
  assert.deepEqual(await outbox(ben.owner), []);
  await pool.query("update companion_private.push_devices set messages = true where owner_id = $1", [ben.owner]);
  await call(1, `dms/${conversation}/read`, "PUT");
  await call(0, `dms/${conversation}/messages`, "POST", { body: "又来了" });
  assert.equal((await outbox(ben.owner)).length, 1);
  await pool.query("insert into public.community_blocks(actor_id, target_id) values ($1, $2)", [ben.actor, ann.actor]);
  await pool.query("update companion_private.push_outbox set due_at = now() - interval '1 second'");
  const afterBlock = (await server.query<{ payload: PushJob[] }>("select public.push_claim(50) as payload", [])).rows[0]!.payload;
  assert.equal(afterBlock.filter(job => job.devices.some(d => d.token === benPhone)).length, 0, "blocked after: not sent");
  await pool.query("delete from public.community_blocks where actor_id = $1", [ben.actor]);
  // USER_DMS off: what waits is thrown away.
  await call(1, `dms/${conversation}/read`, "PUT");
  await call(0, `dms/${conversation}/messages`, "POST", { body: "最后一条" });
  assert.equal((await outbox(ben.owner)).length, 1);
  await setFeature("USER_DMS", false);
  await pool.query("update companion_private.push_outbox set due_at = now() - interval '1 second'");
  await server.query("select public.push_claim(50) as payload", []);
  assert.deepEqual(await outbox(ben.owner), []);
  passed("a private message notifies its recipient once while unread, with the sender's name and never the words; read, declined, blocked or switched off: not sent");
} finally {
  await setFeature("USER_DMS", false);
  await setFeature("PUSH", false);
  await boss.end(); await support.end();
  await Promise.all(servers.map(s => new Promise<void>(resolve => s.close(() => resolve()))));
  await pool.end();
}
