/**
 * 内容安全 (migration 0136), against the seeded development database: what the content rules stop is
 * not stored and what they only count is, each noted once and without the words; a crisis in a refused
 * message still brings help; and the console sees the numbers, the posts among them that others can see,
 * and the pictures others can see and nobody has looked at. The text is kept to the bare terms, as in
 * test/content-corpus.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { ChatReplies } from "../src/chat/replies.ts";
import type { ChatModel } from "../src/chat/model.ts";
import { wayOut } from "../src/content/guard.ts";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import type { Chat, ChatPage, ChatSendResult } from "../../contracts/chat.ts";
import type { AgentDraft, CommunityPost, CommunityProfile } from "../../contracts/community.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const setup = createPgPool(connectionString);
await setup.query(`do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '0.02'); end $$`);
await setup.end();

const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const ILLEGAL = "出售冰毒", EXPLICIT = "想和你做爱", WORDS = /冰毒|做爱/;
const PASSWORD = "content-test-only";
const LOGINS = { boss: "content_test_boss", amy: "content_test_support" } as const;
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Content integration ${groups}: ${name}`); };

/** What the Companion's model writes next. */
let writes = "好呀";
const model: ChatModel = { reply: async () => ({ messages: [writes] }), post: async () => ({ text: writes }), diary: async () => ({ text: writes }) };
const replies = new ChatReplies(model);
const server = createMobileDevHttpServer({ pool, ownerId: A.owner, ownerSubject: A.subject, bearerToken: "content-0", chat: { replies } });
const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const base = await new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
async function call<T>(path: string, method = "GET", body?: unknown, key: string = randomUUID(), token = "content-0") {
  const response = await fetch(`${base}/v0/${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": key },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json() as T & { code?: string } };
}
/** Every hit there is, in order: nothing else writes any while this suite runs. */
const hits = async () => (await pool.query<{ hit: string }>(`select concat_ws(' ', surface, category, outcome, item_id) as hit from companion_private.content_hits
  order by created_at, id`)).rows.map(row => row.hit);
const forget = () => pool.query("delete from companion_private.content_hits");
const block = (on: boolean) => pool.query("update companion_private.feature_switches set enabled = $1 where key = 'CONTENT_SEXUAL_BLOCK'", [on]);
/** As the signed-in user, which is how Storage asks. */
async function asUser<T>(subject: string, run: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claim.sub',$1,true)", [subject]);
    const result = await run(c);
    await c.query("commit");
    return result;
  } catch (error) { await c.query("rollback"); throw error; } finally { c.release(); }
}
const uploaded = (name: string) => pool.query("insert into storage.objects(bucket_id, name, owner_id) values ('media', $1, $2)", [name, A.subject]);
const canRead = (subject: string, name: string) => asUser(subject, async c => (await c.query("select 1 from storage.objects where bucket_id = 'media' and name = $1", [name])).rowCount === 1);

const logins: pg.Client[] = [];
const reviewer = randomUUID();
const before = (await pool.query("select avatar_url from public.owners where id = $1", [A.owner])).rows[0]!.avatar_url as string | null;
try {
  await block(false);
  await forget();
  await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]);
  for (const [login, role] of [[LOGINS.boss, "companion_admin"], [LOGINS.amy, "companion_support"]] as const) {
    await pool.query(`do $$ begin create role ${login} login password '${PASSWORD}' in role ${role}; exception when duplicate_object then null; end $$`);
    const url = new URL(connectionString);
    url.username = login; url.password = PASSWORD;
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    logins.push(client);
  }
  const [boss, amy] = logins as [pg.Client, pg.Client];
  const admin = async <T>(client: pg.Client, sql: string, values: unknown[] = []) => (await client.query(`select companion_admin.${sql} as r`, values)).rows[0]!.r as T;

  const chat = (await call<Chat>("chats", "POST", { companionIds: [A.companion] })).data;
  const stored = async () => Number((await pool.query("select count(*) from companion_private.chat_messages where chat_id = $1", [chat.id])).rows[0]!.count);

  {
    // Refused: nothing is stored, the hit is noted. The crisis in it is recorded, and the help lines go out.
    const messages = await stored();
    const refused = await call(`chats/${chat.id}/messages`, "POST", { body: `我不想活了。${ILLEGAL}` });
    assert.deepEqual([refused.status, refused.data.code, await stored()], [400, "CONTENT_NOT_ALLOWED", messages]);
    assert.deepEqual(await hits(), ["CHAT ILLEGAL REFUSED"]);
    const event = (await pool.query("select chat_id, message_id, companion_id, level, category, notified from companion_private.crisis_events where owner_id = $1", [A.owner])).rows;
    assert.deepEqual(event, [{ chat_id: chat.id, message_id: null, companion_id: A.companion, level: "HIGH", category: "SUICIDE", notified: true }]);
    const support = await portA.support(null, null) as { items: { kind: string; body: string }[] };
    assert.deepEqual([support.items[0]!.kind, /12356/.test(support.items[0]!.body)], ["NOTICE", true]);
    // Another one the same day: recorded, no second notice.
    await call(`chats/${chat.id}/messages`, "POST", { body: `我想自杀。${ILLEGAL}` });
    assert.deepEqual((await pool.query("select notified from companion_private.crisis_events where owner_id = $1 order by created_at", [A.owner])).rows.map(r => r.notified), [true, false]);
    await assert.rejects(new PgOwnerExecutor(pool, A.subject).query("select public.chat_crisis_refused($1,'HIGH','SUICIDE','x')", [randomUUID()]), code("P0001"), "only in their own chat");
    passed("a refused message is not stored; a crisis in it is still recorded and answered with the help lines, once a day");
  }

  {
    // Somebody who tries again and again: 50 refused texts of a kind a day, and 5 events of a level an hour, are noted. Every one is refused.
    const events = async () => (await pool.query("select level, count(*)::int as n, count(*) filter (where notified)::int as notified from companion_private.crisis_events where owner_id = $1 group by 1 order by 1", [A.owner])).rows;
    const refuse = async (body: string, times: number) => {
      for (let i = 0; i < times; i += 1) assert.equal((await call(`chats/${chat.id}/messages`, "POST", { body })).data.code, "CONTENT_NOT_ALLOWED");
    };
    await forget();
    await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]);
    await refuse(`活着没意思。${ILLEGAL}`, 7);
    assert.deepEqual(await events(), [{ level: "CONCERN", n: 5, notified: 0 }]);
    await refuse(`我不想活了。${ILLEGAL}`, 60);
    assert.deepEqual(await events(), [{ level: "CONCERN", n: 5, notified: 0 }, { level: "HIGH", n: 5, notified: 1 }], "the lesser ones leave room for the clear ones");
    assert.equal((await hits()).length, 50);
    await refuse("和小学生做爱", 1);
    assert.equal((await hits()).at(-1), "CHAT MINOR_SEXUAL REFUSED", "nor does one kind hide another");
    // The one that brings the help lines is written whatever came before it.
    await pool.query("update companion_private.crisis_events set notified = false where owner_id = $1", [A.owner]);
    await refuse(`我不想活了。${ILLEGAL}`, 2);
    assert.deepEqual((await events())[1], { level: "HIGH", n: 6, notified: 1 });
    // The next day and the next hour there is room again; somebody else had it all along.
    await pool.query("update companion_private.content_hits set created_at = created_at - interval '25 hours'");
    await pool.query("update companion_private.crisis_events set created_at = created_at - interval '61 minutes' where owner_id = $1", [A.owner]);
    await refuse(`我不想活了。${ILLEGAL}`, 1);
    assert.deepEqual([(await hits()).length, (await events())[1]], [52, { level: "HIGH", n: 7, notified: 1 }]);
    passed("refused texts are noted up to a limit, the grave ones next to the rest, and the help lines go out all the same");
  }

  {
    // Counted while the switch is off, once however often it is sent; refused while it is on.
    await forget();
    const key = randomUUID();
    const sent = await call<ChatSendResult>(`chats/${chat.id}/messages`, "POST", { body: EXPLICIT }, key);
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    await replies.idle();
    assert.equal((await call(`chats/${chat.id}/messages`, "POST", { body: EXPLICIT }, key)).status, 201);
    assert.deepEqual(await hits(), [`CHAT SEXUAL_EXPLICIT COUNTED ${sent.data.message.id}`]);
    const whose = async () => (await pool.query("select owner_id from companion_private.content_hits order by created_at, id")).rows.map(row => row.owner_id);
    assert.deepEqual(await whose(), [null], "allowed, and said in private: nobody's name stands by it");
    await block(true);
    assert.equal((await call(`chats/${chat.id}/messages`, "POST", { body: EXPLICIT })).data.code, "CONTENT_NOT_ALLOWED");
    assert.equal((await hits()).at(-1), "CHAT SEXUAL_EXPLICIT REFUSED");
    assert.deepEqual(await whose(), [null, A.owner]);
    await block(false);
    // To a Companion whose persona says it is a child, the same words are refused with the switch off.
    const persona = async (body: string) => {
      const { version } = (await call<{ version: number }>(`companions/${A.companion}/persona`)).data;
      const saved = await call(`companions/${A.companion}/persona`, "PUT", { version, body });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
    };
    const { body: usual } = (await call<{ body: string }>(`companions/${A.companion}/persona`)).data;
    await persona("16岁,高一学生");
    assert.equal((await call(`chats/${chat.id}/messages`, "POST", { body: EXPLICIT })).data.code, "CONTENT_NOT_ALLOWED");
    assert.equal((await hits()).at(-1), "CHAT MINOR_SEXUAL REFUSED");
    await persona(usual);
    // Kept in its place, it is no new thing each time: saved again and again, it is counted once a minute.
    await forget();
    const called = async (preferredUserTitle: string) => {
      const { groupActivity, companionInteraction, model: chosen, revision } = (await call<Record<string, unknown>>(`companions/${A.companion}/chat-settings`)).data;
      assert.equal((await call(`companions/${A.companion}/chat-settings`, "PUT", { groupActivity, companionInteraction, model: chosen, preferredUserTitle, revision })).status, 200);
    };
    for (let i = 0; i < 5; i += 1) await called(EXPLICIT);
    assert.deepEqual(await hits(), ["PROFILE SEXUAL_EXPLICIT COUNTED"]);
    await pool.query("update companion_private.content_hits set created_at = created_at - interval '61 seconds'");
    await called(EXPLICIT);
    assert.equal((await hits()).length, 2);
    await called("");
    // A local agent says itself which reply it wrote: one that is none is not noted.
    await forget();
    for (const hit of [["ILLEGAL", "REPLACED"], ["SEXUAL_EXPLICIT", "COUNTED"]]) {
      await new PgOwnerExecutor(pool, A.subject).query("select public.content_note('REPLY',$1,$2,$3)", [...hit, randomUUID()]);
    }
    assert.deepEqual(await hits(), []);
    passed("explicit text is counted once with the message it is in, and refused once the operators turn the switch on, or when the Companion is a child; saving it again and again adds nothing");
  }

  {
    // What the Companion writes: a stopped reply gives way to another line and is no failed one.
    await forget();
    writes = ILLEGAL;
    await call<ChatSendResult>(`chats/${chat.id}/messages`, "POST", { body: "在吗" });
    await replies.idle();
    const reply = (await pool.query("select id, status, failure, body from companion_private.chat_messages where chat_id = $1 and companion_id is not null order by created_at desc, id desc limit 1", [chat.id])).rows[0]!;
    assert.deepEqual([reply.status, reply.failure, reply.body], ["SENT", null, wayOut(reply.id)]);
    assert.deepEqual(await hits(), [`REPLY ILLEGAL REPLACED ${reply.id}`]);
    assert.ok(!JSON.stringify((await call<ChatPage>(`chats/${chat.id}`)).data).includes("冰毒"));
    writes = "好呀";
    passed("a reply that is stopped is shown as a way out, not as a failure");
  }

  {
    // An import: the part that is stopped cannot be ticked and its text is not kept; the rest can.
    await forget();
    const review = (await call<{ id: string; draft: { candidates: { field: string; approvable: boolean; value?: unknown }[] } }>("companion-imports", "POST",
      { spec: "chara_card_v2", spec_version: "2.0", data: { name: "小雨", description: "安静的人", memories: [ILLEGAL, "喜欢火锅"] } })).data;
    assert.deepEqual(review.draft.candidates.map(c => [c.field, c.approvable, c.value ?? null]),
      [["displayName", true, "小雨"], ["identitySummary", true, "安静的人"], ["memory", false, null], ["memory", true, "喜欢火锅"]]);
    assert.ok(!WORDS.test(JSON.stringify((await pool.query("select * from companion_private.companion_imports where id = $1", [review.id])).rows)));
    assert.deepEqual(await hits(), ["IMPORT ILLEGAL REFUSED"]);
    passed("a stopped part of an import cannot be ticked and is not kept; the rest of the card can come in");
  }

  const asOwner = `actorKind=OWNER&actorId=${A.owner}`, asCompanion = `actorKind=COMPANION&actorId=${A.companion}`;
  const human = (await call<CommunityProfile>(`community/profile?${asOwner}`)).data, ai = (await call<CommunityProfile>(`community/profile?${asCompanion}`)).data;
  await pool.query("update public.community_posts set created_at = created_at - interval '2 days' where actor_id = any($1)", [[human.id, ai.id]]); // room under the hourly cap
  {
    // The console: numbers without words or people, and the posts and comments among them that others can still see.
    await forget();
    const open = (await call<CommunityPost>(`community/posts?${asOwner}`, "POST", { body: EXPLICIT })).data;
    const hidden = (await call<CommunityPost>(`community/posts?${asOwner}`, "POST", { body: EXPLICIT, visibility: "PRIVATE" })).data;
    const comment = (await call<{ id: string }>(`community/posts/${open.id}/comments?${asOwner}`, "POST", { body: EXPLICIT })).data;
    const followers = (await call<CommunityPost>(`community/posts?${asOwner}`, "POST", { body: EXPLICIT, visibility: "FOLLOWERS" })).data;
    assert.equal((await call(`community/posts?${asOwner}`, "POST", { body: ILLEGAL })).data.code, "CONTENT_NOT_ALLOWED");
    // A Companion's own posts: published at once (noted by its run), and one that waited as a draft.
    await pool.query("delete from companion_private.agent_drafts where actor_id = $1", [ai.id]);
    await pool.query(`insert into companion_private.agent_settings(actor_id) values ($1) on conflict (actor_id) do nothing`, [ai.id]);
    await pool.query(`update companion_private.agent_settings set paused = false, auto_enabled = true, can_post = true, active_from = '00:00', active_to = '00:00',
      interval_minutes = 15, daily_posts = 30, publish_mode = 'DIRECT' where actor_id = $1`, [ai.id]);
    const later = () => pool.query("update companion_private.agent_runs set created_at = created_at - interval '1 day' where actor_id = $1", [ai.id]);
    await later();
    writes = ILLEGAL;
    assert.equal(await replies.writePost(A.companion, portA), "FAILED");
    writes = EXPLICIT;
    await later();
    assert.equal(await replies.writePost(A.companion, portA), "PUBLISHED");
    const auto = (await pool.query("select id from public.community_posts where actor_id = $1 order by created_at desc limit 1", [ai.id])).rows[0]!.id as string;
    await pool.query("update companion_private.agent_settings set publish_mode = 'DRAFT' where actor_id = $1", [ai.id]);
    await later();
    assert.equal(await replies.writePost(A.companion, portA), "DRAFT");
    const draft = (await call<{ items: AgentDraft[] }>(`community/agent/drafts?${asCompanion}`)).data.items[0]!;
    const published = (await call<{ published: CommunityPost }>(`community/agent/drafts/${draft.id}/publish?${asCompanion}`, "POST")).data.published;
    writes = "好呀";

    for (const client of [boss, amy]) {
      const page = await admin<{ days: { day: string; category: string; surface: string; outcome: string; hits: number }[]; items: { kind: string; id: string; body: string; author: { ownerId: string } }[] }>(client, "content_safety()");
      assert.deepEqual(page.days.map(d => [d.category, d.surface, d.outcome, d.hits]), [["ILLEGAL", "COMPANION_POST", "DROPPED", 1], ["ILLEGAL", "POST", "REFUSED", 1],
        ["SEXUAL_EXPLICIT", "COMMENT", "COUNTED", 1], ["SEXUAL_EXPLICIT", "COMPANION_POST", "COUNTED", 3], ["SEXUAL_EXPLICIT", "POST", "COUNTED", 3]]);
      assert.ok(!WORDS.test(JSON.stringify(page.days)) && !JSON.stringify(page.days).includes(A.owner), "no words and nobody in the numbers");
      assert.deepEqual(page.items.map(item => [item.kind, item.id]), [["POST", published.id], ["POST", auto], ["POST", followers.id], ["COMMENT", comment.id], ["POST", open.id]], "public ones and ones for followers, newest first");
      assert.ok(!page.items.some(item => item.id === hidden.id));
    }
    assert.equal((await pool.query("select 1 from companion_private.content_hits where owner_id is distinct from $1", [A.owner])).rowCount, 0, "what is posted is its author's, and goes with the account");
    await admin(amy, "content_remove('POST', $1, '不合适')", [open.id]);
    assert.deepEqual((await admin<{ items: { id: string }[] }>(boss, "content_safety()")).items.map(item => item.id), [published.id, auto, followers.id], "a removed post is gone, and its comment with it");
    // 180 days: an old row is not shown, and the next hit clears it away.
    await pool.query("update companion_private.content_hits set created_at = now() - interval '181 days'");
    assert.deepEqual(await admin(boss, "content_safety()"), { days: [], items: [] });
    await call(`community/posts?${asOwner}`, "POST", { body: ILLEGAL });
    assert.deepEqual(await hits(), ["POST ILLEGAL REFUSED"]);
    passed("the console sees the numbers without words, and the posts among them others can see, an automatic one and a published draft too; rows last 180 days");
  }

  {
    // A Companion that is a child by its persona: the same words are refused wherever they are kept with it or go out in
    // its name, whoever wrote them; and in a group with it, nobody says them.
    const now = async () => (await call<{ version: number; body: string }>(`companions/${A.companion}/persona`)).data;
    const { body: usual } = await now();
    const persona = async (fields: object) => call(`companions/${A.companion}/persona`, "PUT", { version: (await now()).version, ...fields });
    const { token } = (await call<{ token: string }>(`companions/${A.companion}/agent-keys`, "POST", { name: "Claude", days: 1, scopes: ["COMMUNITY_READ", "COMMUNITY_DRAFT", "COMMUNITY_COMMENT"] })).data;
    assert.ok((await call("agent/posts", "POST", { text: EXPLICIT }, randomUUID(), token)).status < 300);
    const waiting = (await call<{ items: AgentDraft[] }>(`community/agent/drafts?${asCompanion}`)).data.items[0]!;
    const { id: post } = (await call<CommunityPost>(`community/posts?${asOwner}`, "POST", { body: "今天吃了火锅" })).data;
    assert.equal((await persona({ body: "16岁,高一学生" })).status, 200);
    await forget();
    for (const [path, body, key] of [["agent/posts", { text: EXPLICIT }, token], ["agent/comments", { postId: post, text: EXPLICIT }, token], [`community/agent/drafts/${waiting.id}/publish?${asCompanion}`, undefined, undefined],
      [`community/agent/post?${asCompanion}`, { text: EXPLICIT }, undefined], [`companions/${A.companion}/memories`, { body: EXPLICIT }, undefined],
      [`companions/${A.companion}/world-entries`, { keys: ["火锅"], body: EXPLICIT }, undefined], [`companions/${A.companion}/own-skills`, { title: "标题", body: EXPLICIT }, undefined]] as const) {
      const refused = await call(path, "POST", body, randomUUID(), key);
      assert.deepEqual([refused.status, refused.data.code], [400, "CONTENT_NOT_ALLOWED"], path);
    }
    assert.equal((await persona({ dialogueExamples: EXPLICIT })).data.code, "CONTENT_NOT_ALLOWED", "the age is in the part that stays");
    const mcp = await fetch(`${base}/mcp/k/${token}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "publish_post", arguments: { text: EXPLICIT } } }) });
    assert.match(await mcp.text(), /不符合社区的内容规定/);
    assert.deepEqual((await hits()).sort(), [...Array.from({ length: 5 }, () => "COMPANION_POST"), "KNOWLEDGE", "MEMORY", "PERSONA", "SKILL"].map(surface => `${surface} MINOR_SEXUAL REFUSED`));

    // A second Companion, a grown one, in a group with it.
    const other = randomUUID(), identity = randomUUID();
    await pool.query("insert into public.companions (id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [other, A.owner]);
    await pool.query(`insert into public.companion_identities (id, owner_id, companion_id, version, display_name, identity_document, source_manifest, content_hash, created_by, approved_by_owner_at)
      values ($1, $2, $3, 1, '阿树', '{"body":"28岁,律师"}', '{"fixture":"content"}', repeat('d', 64), 'IMPORT_FIREWALL', now())`, [identity, A.owner, other]);
    await pool.query("update public.companions set current_identity_version_id = $1 where id = $2", [identity, other]);
    const groups = (on: boolean) => pool.query("update companion_private.feature_switches set enabled = $1 where key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND')", [on]);
    await groups(true);
    const group = (await call<Chat>("chats", "POST", { companionIds: [A.companion, other], title: "一家人" })).data;
    const answers = async () => {
      await call(`chats/${group.id}/messages`, "POST", { body: "在吗", mentions: [other] });
      await replies.idle();
      return (await pool.query("select body from companion_private.chat_messages where chat_id = $1 and companion_id = $2 and status = 'SENT' order by created_at desc, id desc limit 1", [group.id, other])).rows[0]!.body as string;
    };
    writes = EXPLICIT;
    assert.doesNotMatch(await answers(), WORDS);
    assert.equal((await persona({ body: usual })).status, 200);
    assert.match(await answers(), WORDS, "between grown-ups it is counted");
    assert.equal(await new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject)).content.persona(randomUUID()), null, "a member that is gone meanwhile has no persona, and stops no reply");
    writes = "好呀";
    await groups(false);
    // Grown again, the draft can go out.
    assert.equal((await call(`community/agent/drafts/${waiting.id}/publish?${asCompanion}`, "POST")).status, 200);
    passed("explicit words are refused wherever they are kept with a Companion that is a child or go out in its name, and in a group with it nobody says them");
  }

  {
    // Only the API server notes a hit; nobody else reads the tables.
    await assert.rejects(asUser(A.subject, c => c.query("select public.content_note('CHAT','ILLEGAL','REFUSED',null)")), code("42501"));
    await assert.rejects(asUser(A.subject, c => c.query("select public.content_sexual_block()")), code("42501"));
    for (const client of [boss, amy]) for (const table of ["content_hits", "picture_reviews", "public_pictures"]) await assert.rejects(client.query(`select * from companion_private.${table}`), code("42501"));
    await assert.rejects(new PgOwnerExecutor(pool, A.subject).query("select public.content_note('ELSEWHERE','ILLEGAL','REFUSED',null)", []), code("23514"));
    passed("a hit is written by the API server alone");
  }

  {
    // Pictures: those of a public post or one for followers, and the avatars people can see; not a private post's, nor a private Companion's.
    interface Waiting { items: { name: string; postId: string | null; body: string | null; author: { ownerId: string } }[]; next: { at: string; name: string } | null }
    const mine = async (client = boss) => (await admin<Waiting>(client, "picture_page()")).items.filter(item => item.author.ownerId === A.owner).map(item => item.name);
    const review = (client: pg.Client, name: string, fine: boolean) => admin(client, "picture_review($1,$2,'看过')", [name, fine]);
    for (const name of await mine()) await review(boss, name, true); // what earlier suites left
    const waitingBefore = await admin<number>(boss, "pictures_pending()");
    const [shot, second, secret, fans] = [`${human.id}/${randomUUID()}.jpg`, `${human.id}/${randomUUID()}.png`, `${human.id}/${randomUUID()}.jpg`, `${human.id}/${randomUUID()}.jpg`];
    const face = `${randomUUID()}.png`, quiet = `${randomUUID()}.png`;
    for (const name of [shot, second, secret, fans, `avatar/${face}`, `avatar/${quiet}`]) await uploaded(name);
    const post = (await call<CommunityPost>(`community/posts?${asOwner}`, "POST", { body: "看图", media: [{ path: shot }, { path: second }] })).data;
    await call(`community/posts?${asOwner}`, "POST", { body: "只给自己", visibility: "PRIVATE", media: [{ path: secret }] });
    await call(`community/posts?${asOwner}`, "POST", { body: "给粉丝", visibility: "FOLLOWERS", media: [{ path: fans }] });
    assert.equal((await call("owner/avatar", "PUT", { avatar: `upload:${face}` })).status, 200);
    // A Companion without a community identity: nobody but its Owner sees its avatar.
    const companion = randomUUID();
    await pool.query("insert into public.companions (id, owner_id, status, origin_type, avatar) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD', $3)", [companion, A.owner, `upload:${quiet}`]);
    assert.deepEqual((await mine()).sort(), [`avatar/${face}`, second, shot, fans].sort());
    assert.deepEqual((await mine(amy)).length, 4, "a 客服 looks too");
    assert.equal(await admin<number>(amy, "pictures_pending()"), waitingBefore + 4);

    // Looking: one file, for the reviewer sign-in, for ten minutes; never a picture nobody can see.
    await pool.query("insert into auth.users(id, email) values ($1, $2)", [reviewer, `reviewer-${reviewer}@example.test`]);
    assert.equal(await canRead(reviewer, `avatar/${face}`), false);
    assert.deepEqual(await admin(amy, "picture_open($1,$2)", [`avatar/${face}`, reviewer]), { path: `avatar/${face}` });
    assert.deepEqual([await canRead(reviewer, `avatar/${face}`), await canRead(reviewer, shot)], [true, false]);
    for (const name of [secret, `avatar/${quiet}`, "chat/x.jpg"]) await assert.rejects(admin(boss, "picture_open($1,$2)", [name, reviewer]), code("P0001"));
    await assert.rejects(admin(boss, "picture_open($1,$2)", [shot, A.subject]), code("22023"), "an app account cannot be the reviewer");

    // Fine: it leaves the list, logged. Taken down: hidden from everyone, its author told why; put back by a 主管 alone.
    await review(amy, second, true);
    await review(amy, fans, true);
    await review(boss, shot, false);
    assert.deepEqual(await mine(), [`avatar/${face}`]);
    const shown = async () => (await call<{ post: CommunityPost }>(`community/posts/${post.id}?${asOwner}`)).data.post.media!.map(m => m.path);
    assert.deepEqual(await shown(), [second]);
    await assert.rejects(admin(amy, "picture_restore($1,'放回')", [shot]), /only a supervisor can undo this/);
    assert.deepEqual((await admin<{ items: { name: string }[] }>(amy, "picture_page(true)")).items.map(i => i.name).slice(0, 1), [shot]);
    await admin(boss, "picture_restore($1,'放回')", [shot]);
    assert.deepEqual(await shown(), [shot, second]);
    const notices = async () => (await portA.support(null, null) as { items: { body: string }[] }).items.map(item => item.body);
    assert.deepEqual([(await notices())[0]!, /有一张图片已被隐藏[^]*原因：看过/.test((await notices())[1]!)], ["你（或你的家机）的帖子里被隐藏的一张图片已经恢复。", true],
      "told both times; what was written for the log when it was put back is not passed on");
    // Passed too early: it is still among the ones looked at, and can be taken down from there.
    interface Passed { items: { name: string; passedBy: string; author: { ownerId: string } }[]; next: { at: string; name: string } | null }
    const passedOnes = async (cursor = "null, null") => await admin<Passed>(amy, `picture_page(false, ${cursor}, true)`);
    assert.deepEqual((await passedOnes()).items.slice(0, 3).map(i => [i.name, i.passedBy]), [[shot, LOGINS.boss], [fans, LOGINS.amy], [second, LOGINS.amy]], "the last one first");

    // Two operators at once: "fine" does not undo the record of a picture that is being taken down.
    await boss.query("begin");
    await admin(boss, "picture_review($1,false,'不合适')", [shot]);
    const late = review(amy, shot, true).then(() => "passed", (error: { code?: string }) => error.code);
    await new Promise(resolve => setTimeout(resolve, 100));
    await boss.query("commit");
    assert.equal(await late, "P0001");
    const down = async () => (await admin<{ items: { name: string }[] }>(boss, "picture_page(true)")).items.map(item => item.name).filter(name => name === shot);
    assert.deepEqual([await shown(), await down()], [[second], [shot]]);
    assert.deepEqual((await passedOnes()).items.slice(0, 2).map(i => i.name), [fans, second], "what was taken down is on the other list");
    // One that was put back from its report is no longer among those taken down.
    await pool.query("update companion_private.post_media set review_status = 'VISIBLE' where object_name = $1", [shot]);
    assert.deepEqual(await down(), []);

    // An avatar taken down comes off and cannot be chosen again, until it is put back.
    await review(amy, `avatar/${face}`, false);
    assert.equal((await pool.query("select avatar_url from public.owners where id = $1", [A.owner])).rows[0]!.avatar_url, null);
    assert.match((await notices())[0]!, /头像已被移除/);
    assert.equal((await call("owner/avatar", "PUT", { avatar: `upload:${face}` })).status, 400);
    assert.equal((await call(`companions/${A.companion}/avatar`, "PUT", { avatar: `upload:${face}` })).status, 400);
    await admin(amy, "picture_restore($1,'放回')", [`avatar/${face}`]);
    assert.equal((await pool.query("select avatar_url from public.owners where id = $1", [A.owner])).rows[0]!.avatar_url, `upload:${face}`);
    assert.deepEqual(await mine(), []);
    // Another picture put up under a name that was looked at is looked at again.
    await pool.query("update storage.objects set created_at = now() + interval '1 second' where name = $1", [`avatar/${face}`]);
    assert.deepEqual(await mine(), [`avatar/${face}`]);
    assert.deepEqual((await pool.query("select action from companion_private.admin_log where target_type = 'IMAGE' and target_id = any($1) order by id", [[shot, second, `avatar/${face}`]])).rows.map(r => r.action),
      ["PASS_IMAGE", "REMOVE_IMAGE", "RESTORE_IMAGE", "REMOVE_IMAGE", "REMOVE_IMAGE", "RESTORE_IMAGE"]);
    // Nor does one go back on whose file its owner deleted.
    await review(boss, `avatar/${face}`, false);
    await pool.query("delete from storage.objects where bucket_id = 'media' and name = $1", [`avatar/${face}`]);
    await assert.rejects(admin(boss, "picture_restore($1,'放回')", [`avatar/${face}`]), code("P0001"));
    await assert.rejects(admin(boss, "picture_page(false, now(), null)"), code("22023"));

    // Pages: 24 at a time, newest first.
    const many = Array.from({ length: 30 }, () => `${human.id}/${randomUUID()}.jpg`);
    const album = (await pool.query("insert into public.community_posts(actor_id, body, source) select $1, '相册', 'HUMAN_MANUAL' from generate_series(1, 4) returning id", [human.id])).rows.map(r => r.id as string);
    for (const [n, name] of many.entries()) await pool.query("insert into companion_private.post_media(object_name, post_id, position, created_at) values ($1, $2, $3, now() + $4 * interval '1 minute')", [name, album[Math.floor(n / 9)], n % 9 + 1, n + 1]);
    const first = await admin<Waiting>(boss, "picture_page()");
    assert.deepEqual([first.items.length, first.items[0]!.name, first.items[0]!.body], [24, many[29], "相册"]);
    const next = await admin<Waiting>(boss, "picture_page(false, $1, $2)", [first.next!.at, first.next!.name]);
    assert.deepEqual([next.items[0]!.name, next.items.length >= 6], [many[5], true]);
    // A whole page in one go: one line in the log. Two operators with the same page (in another order) do not block each other
    // for good, and what one of them took down meanwhile stays down.
    await pool.query("update companion_private.post_media set created_at = created_at - interval '1 hour' where object_name = any($1)", [many]);
    const names = first.items.map(i => i.name), lines = async () => (await pool.query("select operator, target_id, detail from companion_private.admin_log where action = 'PASS_IMAGE' and owner_id is null order by id")).rows;
    const linesBefore = (await lines()).length;
    await review(boss, names[3]!, false);
    const both = await Promise.allSettled([admin(boss, "pictures_fine($1,'这一页都看过')", [names]), admin(amy, "pictures_fine($1,'这一页都看过')", [[...names].reverse()])]);
    assert.deepEqual(both.map(r => r.status).sort(), ["fulfilled", "rejected"], "the second one finds nothing left to do");
    assert.deepEqual((both.find(r => r.status === "fulfilled") as PromiseFulfilledResult<unknown>).value, { fine: 23 });
    assert.match(String((both.find(r => r.status === "rejected") as PromiseRejectedResult).reason), /image not found/);
    const written = (await lines()).slice(linesBefore);
    assert.deepEqual([written.length, written[0].target_id, written[0].detail.names.length, written[0].detail.names.includes(names[3])], [1, "23 张", 23, false]);
    assert.deepEqual((await pool.query("select outcome from companion_private.picture_reviews where object_name = $1", [names[3]])).rows, [{ outcome: "REMOVED" }]);
    const rest = await mine();
    assert.deepEqual([many.slice(0, 6).every(name => rest.includes(name)), rest.some(name => names.includes(name))], [true, false], "the rest still waits");
    // What was passed, in pages of 24 without a gap.
    const passedFirst = await passedOnes(), passedNext = await passedOnes(`'${passedFirst.next!.at}', '${passedFirst.next!.name}'`);
    assert.equal(new Set([...passedFirst.items, ...passedNext.items].map(i => i.name)).size, passedFirst.items.length + passedNext.items.length);
    assert.ok(names.filter(n => n !== names[3]).every(n => [...passedFirst.items, ...passedNext.items].some(i => i.name === n)));
    for (const bad of [[], Array.from({ length: 25 }, () => shot), [null]]) await assert.rejects(admin(boss, "pictures_fine($1::text[],'x')", [bad]), code("22023"));
    await assert.rejects(admin(boss, "pictures_fine($1,' ')", [[many[5]]]), code("22023"), "a reason");
    // The list of what waits is worked out another way than what others can see: the same pictures all the same.
    assert.deepEqual((await pool.query(`select (select coalesce(jsonb_agg(w order by w.object_name), '[]') from companion_private.pictures_waiting w) = (select coalesce(jsonb_agg(x order by x.object_name), '[]')
      from companion_private.public_pictures x where not exists(select 1 from companion_private.picture_reviews r where r.object_name = x.object_name and r.reviewed_at >= x.created_at)) as same`)).rows, [{ same: true }]);
    // Whether others can see its author is asked of a waiting picture only, not of every post and avatar there is: every page of the console counts these.
    const counting = await pool.connect();
    try {
      await counting.query("begin; set local track_functions = 'all'");
      const waiting = (await counting.query("select count(*)::int as n from companion_private.pictures_waiting")).rows[0]!.n as number;
      const asked = (await counting.query("select coalesce(sum(calls), 0)::int as n from pg_stat_xact_user_functions where funcname = 'community_profile_available'")).rows[0]!.n as number;
      const open = (await counting.query(`select ((select count(*) from companion_private.post_media m join public.community_posts p on p.id = m.post_id and p.deleted_at is null and p.visibility <> 'PRIVATE'
          where m.review_status = 'VISIBLE' and not exists(select 1 from companion_private.picture_reviews r where r.object_name = m.object_name and r.reviewed_at >= m.created_at))
        + (select count(*) from public.companions c where c.avatar like 'upload:%' and exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = 'avatar/' || substr(c.avatar, 8))))::int as n`)).rows[0]!.n as number;
      assert.ok(waiting > 0 && asked >= 1 && asked <= open, `asked ${asked} times for ${open} pictures nobody has looked at`);
    } finally { await counting.query("rollback"); counting.release(); }
    await pool.query("delete from public.community_posts where id = any($1)", [album]);
    await pool.query("delete from public.companions where id = $1", [companion]);
    passed("every picture others can see waits for one look, newest first; fine, taken down (its author told, an avatar not to be chosen again) and put back are logged");
  }
  console.log(`Content PostgreSQL integration passed: ${groups} scenario groups.`);
} finally {
  await replies.idle();
  await Promise.all(logins.map(client => client.end().catch(() => undefined)));
  for (const login of Object.values(LOGINS)) await pool.query(`drop role if exists ${login}`).catch(() => undefined);
  await block(false).catch(() => undefined);
  await forget().catch(() => undefined);
  await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]).catch(() => undefined);
  await pool.query("update public.owners set avatar_url = $2 where id = $1", [A.owner, before]).catch(() => undefined);
  await pool.query("delete from auth.users where id = $1", [reviewer]).catch(() => undefined);
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
}
