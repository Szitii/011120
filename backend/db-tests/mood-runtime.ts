import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { ChatReplies, type ChatModel } from "../src/chat/replies.ts";
import type { Chat, ChatSendResult, CompanionMoodResult, PlatformFeatures } from "../../contracts/chat.ts";

// 家机的心情 (migration 0099): what a reply's mark sets, how it fades, and the Owner being away.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const setup = createPgPool(connectionString);
await setup.query("do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '0.02'); end $$");
await setup.end();

const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", subject: "00000000-0000-0000-0000-0000000000b1" };
const servers = [A, B].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `mood-${i}` }));
const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const portB = new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject));
const keyHash = () => createHash("sha256").update(randomUUID()).digest("hex");
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Mood integration ${groups}: ${name}`); };
const setFeature = (key: string, enabled: boolean) => pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, enabled]);

try {
  const bases = await Promise.all(servers.map(s => new Promise<string>(resolve =>
    s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))));
  async function call<T>(who: 0 | 1, path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer mood-${who}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, data: (text === "" ? undefined : JSON.parse(text)) as T };
  }
  const mood = async () => {
    const got = await call<CompanionMoodResult>(0, `companions/${A.companion}/mood`);
    assert.equal(got.status, 200, JSON.stringify(got.data));
    return got.data.mood === null ? null : { mood: got.data.mood.mood, strength: got.data.mood.strength, cause: got.data.mood.cause };
  };
  const context = async () => (await pool.query("select companion_private.chat_owner_context($1, $2) as c", [A.owner, A.companion])).rows[0].c as
    { mood: unknown; canFeel: boolean };
  /** Moves the mood its replies set back in time. */
  const aged = (hours: number) => pool.query("update companion_private.companion_moods set since = now() - $1::float * interval '1 hour'", [hours]);
  /** A reply written by a model that says `lines`; the Owner's message is sent first. Returns the reply's id. */
  const reply = async (chatId: string, ...lines: string[]) => {
    const model: ChatModel = { reply: async () => ({ messages: lines }) };
    const sent = await portA.send(chatId, "今天有个好消息", [], keyHash()) as ChatSendResult;
    assert.ok(sent.message);
    await new ChatReplies(model).drain(chatId, portA);
    const row = (await pool.query("select id, body, status from companion_private.chat_messages where chat_id = $1 and companion_id is not null order by created_at desc, part desc limit 1", [chatId])).rows[0];
    assert.equal(row.status, "SENT");
    return row as { id: string; body: string };
  };

  // ---- off: no mood anywhere ----
  assert.equal((await pool.query("select enabled from companion_private.feature_switches where key = 'COMPANION_MOOD'")).rows[0].enabled, false, "off until we tried it");
  assert.equal((await call<PlatformFeatures>(0, "features")).data.companionMood, false);
  const chat = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data;
  const quiet = await reply(chat.id, "好呀 [心情:很开心 主人有好消息]");
  assert.equal(quiet.body, "好呀", "the mark never reaches the Owner");
  assert.equal(await mood(), null);
  assert.deepEqual(await context().then(c => [c.mood, c.canFeel]), [null, false]);
  assert.equal((await pool.query("select count(*)::int as n from companion_private.companion_moods")).rows[0].n, 0, "while off a mark is not kept");
  passed("switched off, nothing is kept or shown");

  // ---- a reply's mark sets it; it fades ----
  await setFeature("COMPANION_MOOD", true);
  assert.equal((await call<PlatformFeatures>(0, "features")).data.companionMood, true);
  assert.deepEqual(await context().then(c => [c.mood, c.canFeel]), [null, true], "calm, and it may change that");
  await reply(chat.id, "太好了！", "[心情:很开心 主人升职了]");
  assert.deepEqual(await mood(), { mood: "开心", strength: 3, cause: "主人升职了" });
  assert.equal(((await context()).mood as { mood: string }).mood, "开心", "every turn and diary gets it");
  await aged(5);
  assert.deepEqual(await mood(), { mood: "开心", strength: 2, cause: "主人升职了" }, "a glad mood loses a level every 4 hours");
  await aged(11.9);
  assert.equal((await mood())?.strength, 1);
  await aged(12);
  assert.equal(await mood(), null, "gone after 12 hours");
  // A bad mood: never above 2, fades twice as fast.
  await reply(chat.id, "哼", "[心情:很生气 主人放我鸽子]");
  assert.deepEqual(await mood(), { mood: "生气", strength: 2, cause: "主人放我鸽子" });
  await aged(3);
  assert.equal((await mood())?.strength, 1);
  await aged(4);
  assert.equal(await mood(), null);
  await reply(chat.id, "好吧 [心情:有点委屈]");
  assert.deepEqual(await mood(), { mood: "委屈", strength: 1, cause: null });
  await reply(chat.id, "没事啦 [心情:平静]");
  assert.equal(await mood(), null, "平静 is no mood");
  passed("a reply's mark sets the mood, and it fades with time");

  // ---- only the API server, only a fresh shown reply of this Owner ----
  const last = await reply(chat.id, "嗯嗯");
  assert.deepEqual(await portB.saveMood(last.id, { mood: "开心", strength: 2, cause: null }), { saved: false }, "not someone else's reply");
  await pool.query("update companion_private.chat_messages set shown_at = now() - interval '11 minutes', typing_at = null where id = $1", [last.id]);
  assert.deepEqual(await portA.saveMood(last.id, { mood: "开心", strength: 2, cause: null }), { saved: false }, "not an old one");
  const owners = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and companion_id is null limit 1", [chat.id])).rows[0].id;
  assert.deepEqual(await portA.saveMood(owners, { mood: "开心", strength: 2, cause: null }), { saved: false }, "not the Owner's own words");
  await assert.rejects(portA.saveMood(last.id, { mood: "狂喜" as "开心", strength: 2, cause: null }));
  await assert.rejects(portA.saveMood(last.id, { mood: "开心", strength: 2, cause: "长".repeat(31) }));
  assert.equal((await call(1, `companions/${A.companion}/mood`)).status, 404, "another Owner cannot read it");
  passed("only a fresh shown reply of the Owner's own Companion sets it");

  // ---- the Owner away, and back ----
  await pool.query("delete from companion_private.companion_moods");
  await pool.query("update companion_private.chat_messages set shown_at = shown_at - interval '2 days', typing_at = typing_at - interval '2 days' where chat_id = $1", [chat.id]);
  assert.deepEqual(await mood(), { mood: "难过", strength: 1, cause: "主人有 2 天没来找我了" }, "a day away: a little sad");
  await pool.query("update companion_private.chat_messages set shown_at = shown_at - interval '2 days', typing_at = typing_at - interval '2 days' where chat_id = $1", [chat.id]);
  assert.deepEqual(await mood(), { mood: "难过", strength: 2, cause: "主人有 4 天没来找我了" }, "three days: sad, and no more than that");
  // Something it felt after that (a greeting it wrote meanwhile, say) counts instead.
  await pool.query("insert into companion_private.companion_moods(companion_id, mood, strength, cause) values ($1, '担心', 1, '主人是不是很忙')", [A.companion]);
  assert.deepEqual(await mood(), { mood: "担心", strength: 1, cause: "主人是不是很忙" });
  await pool.query("delete from companion_private.companion_moods");
  // Back: the sadness stays a little while and fades like a bad mood.
  const back = await reply(chat.id, "你回来啦");
  assert.deepEqual(await mood(), { mood: "难过", strength: 2, cause: "主人隔了 4 天才来找我" });
  const ownerLast = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and companion_id is null order by shown_at desc limit 1", [chat.id])).rows[0].id;
  await pool.query("update companion_private.chat_messages set shown_at = shown_at - interval '3 hours', typing_at = null where id = $1", [ownerLast]);
  assert.equal((await mood())?.strength, 1, "fading from the moment the Owner came back");
  await pool.query("update companion_private.chat_messages set shown_at = shown_at - interval '2 hours', typing_at = null where id = $1", [ownerLast]);
  assert.equal(await mood(), null);
  // Or the Companion's own mood once it saw the Owner again.
  await pool.query("update companion_private.chat_messages set shown_at = shown_at + interval '5 hours' where id = $1", [ownerLast]);
  assert.equal((await mood())?.mood, "难过");
  await reply(chat.id, "嗯嗯");
  assert.deepEqual(await mood(), { mood: "难过", strength: 2, cause: "主人隔了 4 天才来找我" }, "what the Owner says after coming back does not end it");
  await pool.query("update companion_private.chat_messages set shown_at = now(), typing_at = null where id = $1", [back.id]);
  assert.deepEqual(await portA.saveMood(back.id, { mood: "开心", strength: 3, cause: "主人回来了" }), { saved: true });
  assert.deepEqual(await mood(), { mood: "开心", strength: 3, cause: "主人回来了" });
  passed("the Owner away makes it sad; once back, the sadness fades fast or gives way");

  // ---- a deleted Companion's mood goes; signed-in users cannot reach the table or the server's function ----
  const direct = await pool.connect();
  try {
    await direct.query("begin");
    await direct.query("update public.companions set status = 'DELETED' where id = $1", [A.companion]);
    assert.equal((await direct.query("select count(*)::int as n from companion_private.companion_moods where companion_id = $1", [A.companion])).rows[0].n, 0);
    await direct.query("rollback");
    await direct.query("begin");
    await direct.query("set local role authenticated");
    for (const sql of ["select * from companion_private.companion_moods", `select public.chat_mood_set('${back.id}', '开心', 2, null)`,
      `select companion_private.mood_now('${A.companion}')`]) {
      await direct.query("savepoint s");
      await assert.rejects(direct.query(sql), /permission denied/, sql);
      await direct.query("rollback to savepoint s");
    }
  } finally {
    await direct.query("rollback");
    direct.release();
  }
  passed("a deleted Companion's mood goes, and only the API server sets one");
} finally {
  await pool.query("delete from companion_private.chats where owner_id = $1", [A.owner]);
  await pool.query("delete from companion_private.chat_settings");
  await pool.query("delete from companion_private.companion_moods");
  await setFeature("COMPANION_MOOD", false);
  await pool.query("do $$ begin execute format('alter database %I reset companion.chat_pace', current_database()); end $$");
  await Promise.all(servers.map(s => new Promise(resolve => s.close(resolve))));
  await pool.end();
}
console.log(`Mood integration passed (${groups} groups).`);
