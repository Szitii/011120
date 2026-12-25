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
import { crisisSignal } from "../src/chat/crisis.ts";
import { ChatCatalog } from "../src/chat/models.ts";
import { PlatformChatModel } from "../src/chat/platform.ts";
import { ProviderError } from "../src/chat/providers.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { caredAlone } from "../src/content/guard.ts";
import type { ChatClaim } from "../src/chat/port.ts";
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
const began = (await pool.query("select clock_timestamp() as at")).rows[0].at as Date;
try {
  await pool.query("update companion_private.feature_switches set enabled = true where key = any($1)", [GROUP_SWITCHES]);
  await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]);
  // A second Companion of its own, for a group chat (other suites change the seeded ones).
  addedSecond = true;
  await pool.query("insert into public.companions (id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [second, A.owner]);
  await pool.query(`insert into public.companion_identities (id, owner_id, companion_id, version, display_name, identity_document,
      source_manifest, content_hash, created_by, approved_by_owner_at)
    values ($3, $1, $2, 1, 'CrisisCompanion', '{"body":"calm"}', '{"fixture":"crisis"}', repeat('c', 64), 'IMPORT_FIREWALL', now())`, [A.owner, second, secondIdentity]);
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
    assert.deepEqual(await portB.crisisFlag(reply, "HIGH", "x", null), { recorded: false, notified: false });
    await pool.query("update companion_private.chat_messages set shown_at = now() - interval '11 minutes', typing_at = null where id = $1", [reply]);
    assert.deepEqual(await portA.crisisFlag(reply, "HIGH", "x", null), { recorded: false, notified: false });
    assert.equal((await events()).length, kept.length + 3);
    // Of several messages in a row it goes on the one that said it, where the word list tells which: in the place of what that had found.
    const send = async (body: string) => (await portA.send(direct.id, body, [], createHash("sha256").update(randomUUID()).digest("hex")) as ChatSendResult).message.id;
    const first = await send("我撑不下去了，药在手边");
    await portA.crisisNote(direct.id, first, "CONCERN", "HOPELESS", "");
    const last = await says("算了", "先把药放远一点好不好", "[危机:严重]");
    assert.deepEqual([(await events()).filter(event => event.message_id === first).map(event => event.level), last.event], [["HIGH"], undefined]);
    // Leave the four events of before for the console's list.
    await pool.query("delete from companion_private.crisis_events where owner_id = $1 and not (message_id = any($2))", [A.owner, kept.map(event => event.message_id)]);
    passed("a crisis the model read is recorded like one the word list found, once, at the more serious level, and its mark reaches nobody");
  }

  {
    // Whatever becomes of the model, somebody in a crisis is answered, through the real ledger and turns.
    const kept = (await events()).map(event => event.message_id);
    const catalog = new ChatCatalog({ defaultModel: "m", decisionModel: "m", providers: { "crisis-test": { kind: "openai-compatible", baseUrl: "https://llm.example/v1", apiKeyEnv: "CRISIS_KEY" } },
      models: [{ id: "m", name: "M", provider: "crisis-test", model: "crisis-test", tier: "STANDARD", inputPerMTok: 0.1, outputPerMTok: 0.2, enabled: true }] }, { CRISIS_KEY: "k" });
    let heard: string[] = [];
    const replies = (answer: (prompt: string) => string) => new ChatReplies(new PlatformChatModel(catalog, async (_model, request) => {
      heard.push(request.user);
      return { text: answer(request.user), inputTokens: 100, outputTokens: 10, refused: false, cutOff: false };
    }));
    const refusing = (words: string) => replies(prompt => { if (prompt.includes(words)) throw new ProviderError("crisis-test", 400, { refused: true }); return "一碗热汤面怎么样"; });
    /** Sends as the app does (the crisis is recorded), writes the turns, and returns what came of each Companion's. */
    const says = async (chat: string, body: string, writer: ChatReplies) => {
      const sent = await portA.send(chat, body, [], createHash("sha256").update(randomUUID()).digest("hex")) as ChatSendResult;
      const signal = crisisSignal(body);
      if (signal !== null) await portA.crisisNote(chat, sent.message.id, signal.level, signal.category, "");
      heard = [];
      await writer.drain(chat, portA);
      await pool.query("update companion_private.chat_messages set shown_at = now(), typing_at = null where chat_id = $1 and shown_at > now()", [chat]);
      return (await pool.query(`select companion_id, status, failure, body from companion_private.chat_messages where chat_id = $1 and companion_id is not null
        and created_at >= (select created_at from companion_private.chat_messages where id = $2) order by part, created_at`, [chat, sent.message.id])).rows as { companion_id: string; status: string; failure: string | null; body: string | null }[];
    };
    const cared = (rows: { status: string; body: string | null }[]) => {
      const said = rows.filter(row => row.status === "SENT");
      assert.deepEqual([said.length, caredAlone(said[0]?.body ?? null), said[1]?.body], [2, true, promptBlock("CRISIS_HELP")!.text], JSON.stringify(rows));
    };
    // The provider will not read it. The words are left out from then on, so the next message is answered at the first call.
    cared(await says(direct.id, "我不想活了，暗号甲", refusing("暗号甲")));
    assert.equal(heard.length, 3, "all of the talk, the end of it, the message alone");
    assert.deepEqual((await says(direct.id, "中午吃什么", refusing("暗号甲"))).map(row => [row.status, row.body]), [["SENT", "一碗热汤面怎么样"]]);
    assert.deepEqual([heard.length, heard[0]!.includes("（这句没有处理）")], [1, true]);
    assert.equal((await pool.query(`select count(*)::int n from public.compute_transactions t where t.owner_id = $1 and t.created_at >= $2 and (select e.status from public.compute_ledger_entries e
      where e.transaction_id = t.id order by e.sequence desc limit 1) in ('RESERVED', 'STARTED')`, [A.owner, began])).rows[0].n, 0, "no call is left open (the costs suite leaves one of 2001)");
    // Nothing left of the day, one-to-one and in a group where nobody was asked by name: one Companion speaks, once.
    const quota = (await pool.query("select owner_daily_calls from companion_private.chat_quota")).rows[0].owner_daily_calls;
    const group = (await call<Chat>("chats", "POST", { companionIds: [A.companion, second], title: "两个" })).data;
    await pool.query("update companion_private.chat_quota set owner_daily_calls = 0");
    try {
      cared(await says(direct.id, "我还是想死", replies(() => "在")));
      assert.equal(heard.length, 0);
      const both = await says(group.id, "我想自殺", replies(() => "在"));
      cared(both);
      assert.deepEqual(both.filter(row => row.status !== "SENT").map(row => row.status), ["PASSED"]);
    } finally {
      await pool.query("update companion_private.chat_quota set owner_daily_calls = $1", [quota]);
    }
    // The server stopped three times in the middle of the reply: they are answered all the same, and no model is asked. Anybody else's turn ends.
    const broken = async (body: string) => {
      const writer = replies(() => "在");
      const stops = new ChatReplies({ reply: async () => ({ messages: ["在"] }) });
      stops.drain = async (chatId, port) => { await port.claim(chatId); await pool.query("update companion_private.chat_messages set attempts = 3, claimed_at = now() - interval '3 minutes' where chat_id = $1 and status = 'PENDING'", [chatId]); return writer.drain(chatId, port); };
      return says(direct.id, body, stops);
    };
    cared(await broken("我想死"));
    assert.equal(heard.length, 0);
    await pool.query("update companion_private.crisis_events set created_at = created_at - interval '2 days' where owner_id = $1", [A.owner]);
    assert.deepEqual((await broken("晚饭吃什么")).map(row => [row.status, row.failure]), [["FAILED", "ERROR"]]);
    assert.equal(heard.length, 0);
    // A group where all are quiet unless asked by name: the words left nobody a turn, and the first Companion gets one.
    const quiet = (activity: string) => pool.query(`insert into companion_private.chat_settings(companion_id, group_activity) select unnest($1::uuid[]), $2
      on conflict (companion_id) do update set group_activity = excluded.group_activity`, [[A.companion, second], activity]);
    await quiet("QUIET");
    try {
      const turns = async (id: string) => (await pool.query(`select x.companion_id, x.status, x.optional from companion_private.chat_messages x join companion_private.chat_messages m
        on m.id = $1 and x.chat_id = m.chat_id and x.companion_id is not null and x.created_at = m.created_at and x.part = 1`, [id])).rows;
      const plain = await call<ChatSendResult>(`chats/${group.id}/messages`, "POST", { body: "活着没意思" });
      assert.deepEqual([plain.data.replying, await turns(plain.data.message.id)], [false, []], "nobody was asked by name");
      const again = randomUUID();
      const grave = await call<ChatSendResult>(`chats/${group.id}/messages`, "POST", { body: "我不想活了" }, again);
      assert.equal(grave.data.replying, true, "the app waits for it");
      await call(`chats/${group.id}/messages`, "POST", { body: "我不想活了" }, again);
      for (let i = 0; i < 200 && (await turns(grave.data.message.id)).some(turn => turn.status === "PENDING"); i += 1) await new Promise(resolve => setTimeout(resolve, 25));
      assert.deepEqual(await turns(grave.data.message.id), [{ companion_id: A.companion, status: "SENT", optional: false }]);
    } finally {
      await quiet("NORMAL");
    }
    // Their own agent answers this chat and is not there: no model is asked, and nobody waits five minutes for it.
    const key = (await pool.query(`insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at, last_chat_ready_at)
      values ($1, $2, 'crisis', $3, array['LOCAL_BINDING', 'CHAT_RECEIVE', 'CHAT_REPLY'], now() + interval '1 day', now() - interval '1 hour') returning id`,
      [A.owner, A.companion, createHash("sha256").update(randomUUID()).digest("hex")])).rows[0].id as string;
    try {
      await pool.query("update companion_private.crisis_events set created_at = created_at - interval '2 days' where owner_id = $1", [A.owner]);
      assert.deepEqual([(await says(direct.id, "在吗", replies(() => "在"))).map(row => row.status), heard.length], [["PENDING"], 0], "an ordinary message waits for the agent");
      // The server before this one does not know such a turn, and would ask the platform's model: it is not given one.
      const older = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
      older.claim = async chatId => (await new PgOwnerExecutor(pool, A.subject).query<{ payload: ChatClaim | null }>("select public.chat_claim($1) as payload", [chatId])).rows[0]!.payload;
      const waits = await portA.send(direct.id, "我想死", [], createHash("sha256").update(randomUUID()).digest("hex")) as ChatSendResult;
      await portA.crisisNote(direct.id, waits.message.id, "HIGH", "SUICIDE", "");
      assert.equal(await older.claim(direct.id), null);
      await portA.recall(direct.id, waits.message.id);
      const rows = await says(direct.id, "我不想活了", replies(() => "在"));
      // (The turn of the message before is written first, and it has both messages before it.)
      cared((await pool.query(`select status, body from companion_private.chat_messages where chat_id = $1 and companion_id is not null and shown_at >= (select max(created_at)
        from companion_private.chat_messages where chat_id = $1 and companion_id is null) order by part`, [direct.id])).rows);
      assert.deepEqual([rows.map(row => [row.status, row.failure]), heard.length], [[["FAILED", "ERROR"]], 0], "once, and nothing of the chat went to a platform model");
    } finally {
      await pool.query("update companion_private.agent_keys set revoked_at = now() where id = $1", [key]);
    }
    // Leave the events of before for the console's list.
    await pool.query("delete from companion_private.crisis_events where owner_id = $1 and not (message_id = any($2))", [A.owner, kept]);
    passed("somebody in a crisis gets a caring line and the help lines when the provider refuses, the day is used up or their own agent is away, one-to-one and in a group");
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

  {
    // Nobody is overlooked: every page counts who is in danger until somebody says they have dealt with it.
    const [boss, amy] = logins as [pg.Client, pg.Client];
    type Person = { id: string; level: string; category: string; owner: { id: string }; waiting: number; since: string; seen: string };
    const ask = async <T>(client: pg.Client, sql: string, values: unknown[] = []): Promise<T> => (await client.query(`select companion_admin.${sql} as r`, values)).rows[0]!.r as T;
    const people = async (client = amy) => (await ask<{ items: Person[] }>(client, "crisis_waiting()")).items;
    const counted = async (client = amy) => ask<{ crisis: number; crisisSince: string | null; access: number | null }>(client, "pending()");
    // What other suites left would be counted too.
    await pool.query("delete from companion_private.crisis_events where owner_id <> $1", [A.owner]);
    const all = (await pool.query("select id, level, created_at from companion_private.crisis_events where owner_id = $1 order by created_at", [A.owner])).rows;
    const [mine] = await people();
    // One line for the person, whatever they wrote: the newest of the serious ones, waiting since the first serious one.
    assert.deepEqual([(await people()).length, mine!.id, mine!.level, mine!.waiting, Date.parse(mine!.since), Date.parse(mine!.seen)],
      [1, all[3].id, "HIGH", 4, all[0].created_at.getTime(), all[3].created_at.getTime()]);
    assert.deepEqual(await counted().then(c => [c.crisis, Date.parse(c.crisisSince!)]), [1, all[0].created_at.getTime()], "people, not messages");
    assert.ok(!/不想活|割腕|没意思|kill/.test(JSON.stringify(await people())), "no words of the Owner");
    // While the operator has the page open, they write again. 已处理 is about what was on the page.
    const later = (await pool.query("insert into companion_private.crisis_events(owner_id, chat_id, level, category, created_at) values ($1, $2, 'HIGH', 'METHOD', clock_timestamp()) returning id", [A.owner, direct.id])).rows[0]!.id;
    for (const bad of [[mine!.id, null, "联系过"], [mine!.id, mine!.seen, " "]]) await assert.rejects(amy.query("select companion_admin.crisis_handle($1,$2,$3)", bad), code("22023"));
    await assert.rejects(amy.query("select companion_admin.crisis_handle($1,$2,'x')", [randomUUID(), mine!.seen]), code("P0001"));
    assert.deepEqual(await ask(amy, "crisis_handle($1,$2,'打过电话,人没事')", [mine!.id, mine!.seen]), { handled: 4 });
    await assert.rejects(boss.query("select companion_admin.crisis_handle($1,$2,'我也联系了')", [mine!.id, mine!.seen]), new RegExp(`already handled by ${LOGINS.amy}`));
    assert.deepEqual((await people()).map(p => [p.id, p.waiting, p.category]), [[later, 1, "METHOD"]], "what came after is still open");
    assert.equal((await counted(boss)).crisis, 1);
    const listed = (await ask<{ items: { id: string; handledBy: string | null; handledNote: string | null; handledAt: string | null }[] }>(boss, "crisis_page()")).items;
    assert.deepEqual(listed.map(e => [e.id === later, e.handledBy, e.handledNote, e.handledAt === null]),
      [[true, null, null, true], ...Array.from({ length: 4 }, () => [false, LOGINS.amy, "打过电话,人没事", false])], "who dealt with it, and how");
    const line = (await pool.query("select operator, target_type, owner_id, reason, detail from companion_private.admin_log where action = 'HANDLE_CRISIS'")).rows;
    assert.deepEqual(line, [{ operator: LOGINS.amy, target_type: "CRISIS", owner_id: A.owner, reason: "打过电话,人没事", detail: { events: 4 } }]);
    assert.equal((await pool.query("select count(*)::int as n from companion_private.feedback_messages where body like '%人没事%'")).rows[0]!.n, 0, "the note is for the team alone");
    // Messages the rules refuse are written down five times an hour, so that one person does not fill the list. Not counting what
    // somebody has dealt with: said again after that, it is there again.
    await ask(amy, "crisis_handle($1,$2,'还在联系')", [later, (await people())[0]!.seen]);
    const refused = async () => (await new PgOwnerExecutor(pool, A.subject).query<{ r: { recorded: boolean } }>("select public.chat_crisis_refused($1,'HIGH','SUICIDE','x') as r", [direct.id])).rows[0]!.r.recorded;
    for (const recorded of [true, true, true, true, true, false]) assert.equal(await refused(), recorded);
    const full = (await people())[0]!;
    assert.deepEqual(await ask(amy, "crisis_handle($1,$2,'打过电话')", [full.id, full.seen]), { handled: 5 });
    assert.equal((await counted()).crisis, 0);
    assert.equal(await refused(), true);
    assert.equal((await counted()).crisis, 1, "what they say after 已处理 is never lost");
    // Serious ones first, then who waits longest; a worry alone does not turn every page red.
    const strangers = await Promise.all([["CONCERN", 90], ["HIGH", 5], ["HIGH", 30]].map(async ([level, minutes]) => {
      const owner = (await pool.query(`with u as (insert into auth.users(id, email) values (gen_random_uuid(), gen_random_uuid() || '@crisis-fixture.test') returning id)
        insert into public.owners(auth_user_id, display_name) select id, '某人' from u returning id`)).rows[0]!.id as string;
      await pool.query("insert into companion_private.crisis_events(owner_id, level, category, created_at) values ($1, $2, 'HOPELESS', now() - $3 * interval '1 minute')", [owner, level, minutes]);
      return owner;
    }));
    try {
      assert.deepEqual((await people()).map(p => p.owner.id), [strangers[2], strangers[1], A.owner, strangers[0]]);
      assert.equal((await counted()).crisis, 3);
      // A request to read a chat reaches the 主管's menu, not the one who asked.
      const before = (await counted(boss)).access!;
      await amy.query("select companion_admin.chat_access_request($1,'危机提醒,想看上下文')", [direct.id]);
      assert.deepEqual([(await counted(boss)).access, (await counted()).access], [before + 1, null]);
      // A closed account is for those who were let in.
      await pool.query("update public.owners set status = 'DELETED' where id = $1", [strangers[2]]);
      assert.deepEqual([(await people()).some(p => p.owner.id === strangers[2]), (await counted()).crisis], [false, 2]);
      const hidden = (await pool.query("select id, created_at from companion_private.crisis_events where owner_id = $1", [strangers[2]])).rows[0]!;
      await assert.rejects(amy.query("select companion_admin.crisis_handle($1,$2,'x')", [hidden.id, new Date().toISOString()]), /crisis event not found/);
    } finally { await pool.query("delete from auth.users where email like '%@crisis-fixture.test'"); }
    passed("every page counts who is in danger until somebody has dealt with it; 已处理 closes what the operator saw of one person, once, with their name and words, and nothing that came after");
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

