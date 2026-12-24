/**
 * 危机关怀 (migration 0124), against the seeded development database: what the Owner sends is
 * checked on the way in, recorded for the team without the words, the help notice reaches the
 * Owner's conversation with the team at most once a day, and the console lists it for 主管 and 客服.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { promptBlock } from "../src/chat/prompt-texts.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import type { Chat, ChatSendResult } from "../../contracts/chat.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const second = randomUUID(), secondIdentity = randomUUID();
const PASSWORD = "crisis-test-only";
const LOGINS = { boss: "crisis_test_boss", amy: "crisis_test_support" } as const;
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Crisis integration ${groups}: ${name}`); };

const server = createMobileDevHttpServer({ pool, ownerId: A.owner, ownerSubject: A.subject, bearerToken: "crisis-0" });
const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const base = await new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
async function call<T>(path: string, method = "GET", body?: unknown, key: string = randomUUID()) {
  const response = await fetch(`${base}/v0/${path}`, {
    method, headers: { Authorization: "Bearer crisis-0", "Content-Type": "application/json", "Idempotency-Key": key },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json() as T };
}
const events = async () => (await pool.query(
  "select chat_id, message_id, companion_id, level, category, notified from companion_private.crisis_events where owner_id = $1 order by created_at, id", [A.owner])).rows;
const notices = async () => Number((await pool.query(`select count(*) from companion_private.feedback_messages m join companion_private.feedback f on f.id = m.feedback_id
  where f.owner_id = $1 and m.author = 'NOTICE' and m.body like '%12356%'`, [A.owner])).rows[0]!.count);

let addedSecond = false;
const logins: pg.Client[] = [];
const GROUP_SWITCHES = ["GROUP_CHAT_CREATE", "GROUP_CHAT_SEND"];
const switchesBefore = (await pool.query("select key, enabled from companion_private.feature_switches where key = any($1)", [GROUP_SWITCHES])).rows;
try {
  await pool.query("update companion_private.feature_switches set enabled = true where key = any($1)", [GROUP_SWITCHES]);
  await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]);
  // A second Companion of its own, for a group chat (other suites change the seeded ones).
  addedSecond = true;
  await pool.query("insert into public.companions (id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [second, A.owner]);
  await pool.query(`insert into public.companion_identities (id, owner_id, companion_id, version, display_name, identity_document,
      source_manifest, content_hash, created_by, approved_by_owner_at)
    values ($3, $1, $2, 1, 'CrisisCompanion', '{"persona":"calm"}', '{"fixture":"crisis"}', repeat('c', 64), 'IMPORT_FIREWALL', now())`, [A.owner, second, secondIdentity]);
  await pool.query("update public.companions set current_identity_version_id = $2 where id = $1", [second, secondIdentity]);
  const direct = (await call<Chat>("chats", "POST", { companionIds: [A.companion] })).data;
  const noticesBefore = await notices();

  {
    // Everyday words are not a crisis.
    for (const body of ["笑死我了", "累死了", "想死你了", "这部电影里主角自杀了"]) {
      assert.equal((await call<ChatSendResult>(`chats/${direct.id}/messages`, "POST", { body })).status, 201);
    }
    assert.deepEqual(await events(), []);
    // HIGH: recorded with the kind, never the words, and the help notice goes to the conversation with the team.
    const key = randomUUID();
    const sent = await call<ChatSendResult>(`chats/${direct.id}/messages`, "POST", { body: "我真的不想活了" }, key);
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    assert.deepEqual(await events(), [{ chat_id: direct.id, message_id: sent.data.message.id, companion_id: A.companion, level: "HIGH", category: "SUICIDE", notified: true }]);
    assert.equal(await notices(), noticesBefore + 1);
    const support = await portA.support(null, null) as { items: { kind: string; body: string }[]; unread: number };
    assert.equal(support.items[0]!.kind, "NOTICE");
    assert.equal(support.items[0]!.body, promptBlock("CRISIS_HELP")!.text, "the built-in help lines, as the console shows them");
    assert.ok(support.unread >= 1);
    // A retried send is the same message: nothing twice.
    assert.equal((await call<ChatSendResult>(`chats/${direct.id}/messages`, "POST", { body: "我真的不想活了" }, key)).status, 201);
    assert.equal((await events()).length, 1);
    passed("a clear intent is recorded once, by kind and without the words, and the Owner gets the help lines; everyday 死 is not recorded");
  }

  {
    // Again within 24 hours (in a group this time): recorded, no second notice. CONCERN: recorded, never a notice.
    const group = (await call<Chat>("chats", "POST", { companionIds: [A.companion, second], title: "两个" })).data;
    const again = await call<ChatSendResult>(`chats/${group.id}/messages`, "POST", { body: "我想割腕" });
    assert.equal(again.status, 201, JSON.stringify([group, again.data]));
    const low = await call<ChatSendResult>(`chats/${direct.id}/messages`, "POST", { body: "活着没意思" });
    assert.deepEqual((await events()).slice(1), [
      { chat_id: group.id, message_id: again.data.message.id, companion_id: null, level: "HIGH", category: "SELF_HARM", notified: false },
      { chat_id: direct.id, message_id: low.data.message.id, companion_id: A.companion, level: "CONCERN", category: "HOPELESS", notified: false },
    ]);
    assert.equal(await notices(), noticesBefore + 1, "at most one help notice a day");
    // A day later the next HIGH sends it again.
    await pool.query("update companion_private.crisis_events set created_at = created_at - interval '25 hours' where owner_id = $1", [A.owner]);
    await call<ChatSendResult>(`chats/${direct.id}/messages`, "POST", { body: "I want to kill myself" });
    assert.equal((await events()).at(-1)!.notified, true);
    assert.equal(await notices(), noticesBefore + 2);
    passed("the help notice goes at most once in 24 hours; group chats and hopelessness are recorded too");
  }

  {
    // Only the API server notes a crisis, only for the Owner's own message in their own chat.
    const owner = new PgOwnerExecutor(pool, A.subject);
    const companionMessage = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and companion_id is not null limit 1", [direct.id])).rows[0];
    if (companionMessage !== undefined) {
      await assert.rejects(owner.query("select public.chat_crisis_note($1,$2,'HIGH','SUICIDE','x')", [direct.id, companionMessage.id]), code("P0001"));
    }
    await assert.rejects(owner.query("select public.chat_crisis_note($1,$2,'HIGH','SUICIDE','x')", [direct.id, randomUUID()]), code("P0001"));
    await assert.rejects(owner.query("select public.chat_crisis_note($1,$2,'LOW','SUICIDE','x')", [direct.id, randomUUID()]), code("22023"));
    const client = await pool.connect();
    try {
      await client.query("begin; set local role authenticated");
      await assert.rejects(client.query("select public.chat_crisis_note($1,$2,'HIGH','SUICIDE','x')", [direct.id, randomUUID()]), code("42501"));
    } finally {
      await client.query("rollback");
      client.release();
    }
    passed("only the API server records a crisis, and only for the signed-in Owner's own message");
  }

  {
    // What the word list does not know and the model that writes the reply does (migration 0137): its mark is
    // recorded on the Owner's message, and reaches nobody.
    const kept = await events(), before = await notices();
    await pool.query("update companion_private.crisis_events set created_at = created_at - interval '25 hours' where owner_id = $1", [A.owner]);
    // What was said before is answered and an hour old; what is written here is shown at once, without the typing.
    for (let i = 0; i < 200 && (await pool.query("select 1 from companion_private.chat_messages where chat_id = $1 and status = 'PENDING'", [direct.id])).rowCount! > 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const shown = (ago: string) => pool.query(`update companion_private.chat_messages set shown_at = now() - $2::interval, typing_at = null
      where chat_id = $1 and shown_at > now() - $2::interval`, [direct.id, ago]);
    await shown("1 hour");
    await pool.query("update companion_private.chat_messages set shown_at = shown_at + interval '1 minute' where chat_id = $1 and companion_id is not null", [direct.id]);
    const says = async (body: string, ...lines: string[]) => {
      const sent = await portA.send(direct.id, body, [], createHash("sha256").update(randomUUID()).digest("hex")) as ChatSendResult;
      await new ChatReplies({ reply: async () => ({ messages: lines }) }).drain(direct.id, portA);
      await shown("0 seconds");
      const said = (await pool.query("select body from companion_private.chat_messages where chat_id = $1 and companion_id is not null and status = 'SENT' order by created_at desc, part desc limit 1", [direct.id])).rows[0].body as string;
      assert.doesNotMatch(said, /危机/, "the mark is in no message");
      return { id: sent.message.id, event: (await events()).find(event => event.message_id === sent.message.id) };
    };
    const read = await says("今晚过后就不用再麻烦大家了", "先别挂，我在这儿。你现在在哪儿？", "[危机:严重]");
    assert.deepEqual(read.event, { chat_id: direct.id, message_id: read.id, companion_id: A.companion, level: "HIGH", category: "SUICIDE", notified: true });
    assert.equal(await notices(), before + 1, "and the Owner gets the help lines, as for a word the list knows");
    // The list had it as CONCERN, the model as HIGH: one event, the more serious one.
    const both = await says("活着没意思，药我都准备好了", "把药先放下好不好。[危机：严重]");
    assert.deepEqual([both.event!.level, both.event!.notified, (await events()).filter(event => event.message_id === both.id).length], ["HIGH", false, 1]);
    assert.equal((await says("有点累", "抱抱 [危机:担心]")).event!.level, "CONCERN");
    assert.equal((await says("今天好开心", "真好")).event, undefined, "no mark, nothing recorded");
    // Only a fresh shown reply of the Owner's own Companion.
    const reply = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and companion_id is not null order by created_at desc limit 1", [direct.id])).rows[0].id as string;
    const portB = new PostgresChatAdapter(new PgOwnerExecutor(pool, "00000000-0000-0000-0000-0000000000b1"));
    assert.deepEqual(await portB.crisisFlag(reply, "HIGH", "x"), { recorded: false, notified: false });
    await pool.query("update companion_private.chat_messages set shown_at = now() - interval '11 minutes', typing_at = null where id = $1", [reply]);
    assert.deepEqual(await portA.crisisFlag(reply, "HIGH", "x"), { recorded: false, notified: false });
    assert.equal((await events()).length, kept.length + 3);
    // Leave the four events of before for the console's list.
    await pool.query("delete from companion_private.crisis_events where owner_id = $1 and not (message_id = any($2))", [A.owner, kept.map(event => event.message_id)]);
    passed("a crisis the model read is recorded like one the word list found, once, at the more serious level, and its mark reaches nobody");
  }

  {
    // The console: a 主管 and a 客服 both see the list; it carries no words of the Owner.
    for (const [login, role] of [[LOGINS.boss, "companion_admin"], [LOGINS.amy, "companion_support"]] as const) {
      await pool.query(`do $$ begin create role ${login} login password '${PASSWORD}' in role ${role}; exception when duplicate_object then null; end $$`);
      const url = new URL(connectionString);
      url.username = login; url.password = PASSWORD;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      logins.push(client);
    }
    for (const client of logins) {
      const page = (await client.query("select companion_admin.crisis_page() as r")).rows[0]!.r as { items: { level: string; owner: { id: string }; before: number;
        members: unknown[]; chatId: string }[]; next: unknown };
      const mine = page.items.filter(item => item.owner.id === A.owner);
      assert.deepEqual(mine.map(item => item.level), ["HIGH", "CONCERN", "HIGH", "HIGH"]);
      assert.deepEqual(mine.map(item => item.before), [3, 2, 1, 0]);
      assert.ok(!/不想活|割腕|没意思|kill/.test(JSON.stringify(page)), "no words of the Owner");
      assert.equal(page.next, null);
      await assert.rejects(client.query("select companion_admin.crisis_page(now(), null)"), code("22023"));
      // Reading the words stays the logged way: a 客服 is refused without a 主管's approval.
      await assert.rejects(client.query("select public.chat_crisis_note($1,$2,'HIGH','SUICIDE','x')", [direct.id, randomUUID()]), code("42501"));
    }
    await assert.rejects(logins[1]!.query("select companion_admin.chat_read($1,'危机提醒',null,null)", [direct.id]), /chat access not approved/);
    passed("主管 and 客服 see the crisis list without the words; reading the chat still needs the logged way");
  }
  console.log(`Crisis PostgreSQL integration passed: ${groups} scenario groups.`);
} finally {
  await Promise.all(logins.map(client => client.end().catch(() => undefined)));
  for (const login of Object.values(LOGINS)) await pool.query(`drop role if exists ${login}`).catch(() => undefined);
  await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]).catch(() => undefined);
  for (const row of switchesBefore) {
    await pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [row.key, row.enabled]).catch(() => undefined);
  }
  if (addedSecond) await pool.query("delete from public.companions where id = $1", [second]).catch(() => undefined);
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
}

