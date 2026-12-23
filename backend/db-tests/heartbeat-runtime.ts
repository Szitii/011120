import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";

// Agent keys and the read-only heartbeat (migration 0053), through the real HTTP server.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const ids = (letter: "a" | "b") => ({ owner: `00000000-0000-0000-0000-0000000001${letter}1`,
  subject: `00000000-0000-0000-0000-0000000000${letter}1`, companion: `00000000-0000-0000-0000-0000000002${letter}1` });
const A = ids("a"), B = ids("b");
const servers = [A, B].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `heartbeat-${i}` }));
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Heartbeat integration ${groups}: ${name}`); };
type Key = { id: string; companionId: string; name: string; scopes: string[]; expiresAt: string; lastUsedAt: string | null; active: boolean; token?: string };

try {
  const bases = await Promise.all(servers.map(server => new Promise<string>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
  async function call<T>(auth: string, path: string, method = "GET", body?: unknown, base = bases[0]) {
    const response = await fetch(`${base}/v0/${path}`, {
      method, headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, headers: response.headers, data: await response.json() as T };
  }
  const keys = `companions/${A.companion}/agent-keys`;

  // ---- the Owner issues a key; the agent checks in ----
  const made = await call<Key>("heartbeat-0", keys, "POST", { name: "我的 Agent", days: 7 });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const token = made.data.token!;
  assert.match(token, /^cak_/);
  assert.deepEqual([made.data.companionId, made.data.scopes, made.data.active], [A.companion, ["COMMUNITY_READ"], true]);
  const stored = await pool.query("select token_hash from companion_private.agent_keys where id = $1", [made.data.id]);
  assert.notEqual(stored.rows[0]!.token_hash, token, "only the hash is stored");
  const named = await pool.query("select public.agent_key_resolve($1)->>'companionName' as name, i.display_name from public.companions c join public.companion_identities i on i.id = c.current_identity_version_id where c.id = $2",
    [stored.rows[0]!.token_hash, A.companion]);
  assert.ok(named.rows[0]!.name && named.rows[0]!.name === named.rows[0]!.display_name, "the key tells its Companion's name (0134)");
  const beat = await call<{ companionId: string; feed: { items: unknown[] }; notifications: { items: unknown[] }; checkAfterSeconds: number }>(
    token, "agent/heartbeat");
  assert.equal(beat.status, 200, JSON.stringify(beat.data));
  assert.equal(beat.data.companionId, A.companion);
  assert.ok(Array.isArray(beat.data.feed.items) && Array.isArray(beat.data.notifications.items));
  assert.equal(beat.data.checkAfterSeconds, 1800);
  const soon = await call(token, "agent/heartbeat");
  assert.equal(soon.status, 429);
  assert.ok(Number(soon.headers.get("retry-after")) > 0);
  passed("an Owner's key lets the agent read the feed and notifications as its Companion, once a minute");

  // ---- the key reaches nothing else ----
  for (const [path, method] of [["chats", "GET"], [keys, "GET"], [keys, "POST"], [`companions/${A.companion}/memories`, "GET"],
    ["community/feed?actorKind=COMPANION&actorId=" + A.companion, "GET"]] as const) {
    assert.equal((await call(token, path, method, method === "POST" ? { name: "more" } : undefined)).status, 403, `${method} ${path}`);
  }
  assert.equal((await call("heartbeat-0", "agent/heartbeat")).status, 404, "an Owner sign-in is not an agent");
  assert.equal((await call("cak_" + "x".repeat(43), "agent/heartbeat")).status, 401, "an unknown key");
  passed("an agent key reaches only the heartbeat; unknown keys are refused");

  // ---- listing, other Owners, revoking, expiry, the limit ----
  const list = await call<{ items: Key[] }>("heartbeat-0", keys);
  assert.equal(list.data.items.length, 1);
  assert.ok(list.data.items[0]!.lastUsedAt !== null, "the last use is shown");
  assert.ok(!JSON.stringify(list.data).includes("cak_") && !("token" in list.data.items[0]!), "no token in the list");
  assert.equal((await call("heartbeat-1", keys, "GET", undefined, bases[1])).status, 404);
  assert.equal((await call("heartbeat-1", `${keys}/${made.data.id}`, "DELETE", undefined, bases[1])).status, 404);
  assert.equal((await call("heartbeat-1", keys, "POST", { name: "steal" }, bases[1])).status, 404);
  const revoked = await call<Key>("heartbeat-0", `${keys}/${made.data.id}`, "DELETE");
  assert.deepEqual([revoked.status, revoked.data.active], [200, false]);
  assert.equal((await call(token, "agent/heartbeat")).status, 401, "a revoked key stops at once");
  const second = (await call<Key>("heartbeat-0", keys, "POST", { name: "第二个" })).data;
  assert.equal(Date.parse(second.expiresAt) - Date.now() > 29 * 86_400_000, true, "30 days by default");
  await pool.query("update companion_private.agent_keys set created_at = now() - interval '31 days', expires_at = now() - interval '1 day' where id = $1", [second.id]);
  assert.equal((await call(second.token!, "agent/heartbeat")).status, 401, "an expired key");
  for (let i = 0; i < 5; i += 1) assert.equal((await call("heartbeat-0", keys, "POST", { name: `k${i}` })).status, 201);
  assert.equal((await call("heartbeat-0", keys, "POST", { name: "too many" })).status, 409, "five live keys at most");
  const audit = await pool.query("select action, count(*)::int n from public.audit_events where target_type = 'AGENT_KEY' group by 1 order by 1");
  assert.deepEqual(audit.rows, [{ action: "AGENT_KEY_CREATE", n: 7 }, { action: "AGENT_KEY_REVOKE", n: 1 }]);
  const privileges = await pool.query(`select has_function_privilege('authenticated', 'public.agent_key_resolve(text)', 'EXECUTE') as resolve,
    has_function_privilege('authenticated', 'public.agent_key_create(uuid,text,text,integer,text[])', 'EXECUTE') as create_key,
    has_table_privilege('authenticated', 'companion_private.agent_keys', 'SELECT') as read_table`);
  assert.deepEqual(privileges.rows[0], { resolve: false, create_key: false, read_table: false });
  passed("keys are the Owner's alone, revocable, expiring, at most five, audited, and only the server resolves them");

  // ---- a local Agent bound to the one-to-one chat writes the Companion's own turns too (migration 0118) ----
  type Delivery = { id: string; claimId: string; chatId: string; body: string | null; reason: string; reminder: { note: string; dueAt: string } | null };
  await pool.query("update companion_private.agent_keys set revoked_at = now() where companion_id = $1 and revoked_at is null", [A.companion]);
  const chat = (await call<{ id: string }>("heartbeat-0", "chats", "POST", { companionIds: [A.companion] })).data;
  const bound = await call<Key>("heartbeat-0", keys, "POST", { name: "本地 Agent",
    scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY", "COMMUNITY_LIKE"] });
  assert.equal(bound.status, 201, JSON.stringify(bound.data));
  const local = bound.data.token!;
  const asOwner = new PgOwnerExecutor(pool, A.subject);
  const reachBegin = async () => (await asOwner.query<{ payload: { status: string } }>("select public.chat_reach_begin($1) as payload", [A.companion])).rows[0]!.payload.status;
  const turn = async (id: string) => (await pool.query("select status, body from companion_private.chat_messages where id = $1", [id])).rows[0];
  const reply = (d: Delivery, body: string) => call(local, "agent/chat/reply", "POST", { id: d.id, claimId: d.claimId, body });
  await pool.query("update companion_private.feature_switches set enabled = true where key = 'COMPANION_REACH'");
  await pool.query("insert into companion_private.chat_settings(companion_id) values ($1) on conflict do nothing", [A.companion]);

  const sentBubbleCount = async () => (await pool.query(
    "select count(*)::int n from companion_private.chat_messages where chat_id = $1 and companion_id = $2 and status = 'SENT'",
    [chat.id, A.companion],
  )).rows[0]?.n;
  const sentBefore = await sentBubbleCount();
  const unsafe = '<|耳DSML｜function_calls><|耳DSML｜invoke name="exec">\n'
    + '<|耳DSML｜parameter name="cmd">ls -la /Users/fixture</|耳DSML｜parameter></|耳DSML｜invoke></|耳DSML｜function_calls>';
  assert.equal((await call("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body: "你好" })).status, 201);
  const claims = new Set<string>();
  let pendingId = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { data: delivery } = await call<Delivery>(local, "agent/chat/claim", "POST");
    pendingId ||= delivery.id;
    assert.equal(delivery.id, pendingId);
    claims.add(delivery.claimId);
    assert.equal((await reply(delivery, unsafe)).status, 422);
    assert.deepEqual(await turn(pendingId), { status: "PENDING", body: null });
    await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [pendingId]);
  }
  assert.equal(claims.size, 3);
  assert.equal((await call<null>(local, "agent/chat/claim", "POST")).data, null);
  const failed = await pool.query("select status, body, attempts, failure from companion_private.chat_messages where id = $1", [pendingId]);
  assert.deepEqual(failed.rows[0], { status: "FAILED", body: null, attempts: 3, failure: "ERROR" });
  assert.equal(await sentBubbleCount(), sentBefore);
  passed("unsafe local output never creates a bubble and fails after three expired leases");

  // ---- a slow answer is taken while the turn is still this agent's (migration 0129) ----
  assert.equal((await call("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body: "慢慢想" })).status, 201);
  const slow = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [slow.id]);
  assert.equal((await reply(slow, "想好了")).status, 200, "more than two minutes, and nobody else took the turn");
  assert.deepEqual(await turn(slow.id), { status: "SENT", body: "想好了" });
  // Handed out again in the meantime: the first claim is over, the second one answers.
  assert.equal((await call("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body: "再想一个" })).status, 201);
  const earlier = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [earlier.id]);
  const later = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([later.id === earlier.id, later.claimId === earlier.claimId], [true, false]);
  assert.deepEqual([(await reply(earlier, "晚了")).status, (await reply(later, "这个")).status], [409, 200]);
  assert.deepEqual(await turn(earlier.id), { status: "SENT", body: "这个" });
  passed("a local agent's slow answer is taken until the turn is handed out again");

  await pool.query("insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional) values ($1, $2, 'PENDING', 'SELF', true)",
    [chat.id, A.companion]);
  const greeting = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([greeting.reason, greeting.body, greeting.reminder, greeting.chatId], ["GREETING", null, null, chat.id]);
  assert.equal((await reply(greeting, "[不说话]")).status, 200);
  assert.deepEqual(await turn(greeting.id), { status: "PASSED", body: null }, "saying nothing to a turn of its own is not an error");

  await pool.query("insert into companion_private.chat_reminders(chat_id, companion_id, note, due_at) values ($1, $2, '喝水', now())", [chat.id, A.companion]);
  assert.equal(await reachBegin(), "QUEUED");
  const reminder = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([reminder.reason, reminder.body, reminder.reminder?.note], ["REMINDER", null, "喝水"]);
  assert.equal((await reply(reminder, "[不说话]")).status, 200);
  assert.deepEqual(await turn(reminder.id), { status: "SENT", body: "提醒你：喝水" }, "a reminder is delivered all the same");

  await pool.query("insert into companion_private.chat_reminders(chat_id, companion_id, note, due_at) values ($1, $2, '交报告', now())", [chat.id, A.companion]);
  assert.equal(await reachBegin(), "QUEUED");
  const offline = (await pool.query(`select t.id, t.local_agent_key from companion_private.chat_reminders w
    join companion_private.chat_messages t on t.id = w.turn_id where w.note = '交报告'`)).rows[0];
  assert.equal(offline.local_agent_key, bound.data.id, "the reminder waits for the Agent");
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '6 minutes' where id = $1", [offline.id]);
  await reachBegin();
  assert.deepEqual(await turn(offline.id), { status: "SENT", body: "提醒你：交报告" }, "an Agent that is away does not lose the reminder");

  const stale = (await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, created_at)
    values ($1, $2, 'PENDING', 'SELF', true, now() - interval '3 minutes') returning id`, [chat.id, A.companion])).rows[0].id;
  const due = (await pool.query("select public.chat_reach_due(100, false) as payload")).rows[0].payload as { companionId: string }[];
  assert.ok(due.some(d => d.companionId === A.companion), "the scheduler comes back for a turn the Agent did not take");
  await reachBegin();
  assert.equal((await turn(stale)).status, "PASSED");

  // (What was sent so far is shown after a short typing pause: wait it out.)
  for (let i = 0; i < 400 && (await call<{ chat: { replying: boolean } }>("heartbeat-0", `chats/${chat.id}`)).data.chat.replying; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal((await call(`heartbeat-0`, `chats/${chat.id}/messages`, "POST", { body: "在吗" })).status, 201);
  // The message waits for the Agent however long it is away, but nobody is "typing" until the Agent has taken it.
  await pool.query("update companion_private.chat_messages set typing_at = now() - interval '1 second' where chat_id = $1 and status = 'PENDING'", [chat.id]);
  const progress = async () => {
    const c = (await call<{ chat: { typing: string[]; replying: boolean } }>("heartbeat-0", `chats/${chat.id}`)).data.chat;
    return [c.typing, c.replying];
  };
  assert.deepEqual(await progress(), [[], true], "waiting for an Agent that has not taken the turn");
  const answer = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([answer.reason, answer.body, answer.reminder], ["OWNER", "在吗", null]);
  assert.deepEqual(await progress(), [[A.companion], true], "typing once the Agent has it");
  assert.equal((await reply(answer, "在的")).status, 200);
  assert.deepEqual(await turn(answer.id), { status: "SENT", body: "在的" });
  // (A reply is shown after a short typing pause; then nothing is left waiting.)
  let replying = true;
  for (let i = 0; i < 100 && replying; i += 1) {
    replying = (await call<{ chat: { replying: boolean } }>("heartbeat-0", `chats/${chat.id}`)).data.chat.replying;
    if (replying) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(replying, false, "nothing is left waiting");
  passed("a bound local Agent writes greetings and reminders too; reminders reach the Owner even when it is away");

  // ---- a binding that has run out is no binding (migration 0129) ----
  const claimForPlatform = async () => (await asOwner.query<{ payload: unknown }>("select public.chat_claim($1) as payload", [chat.id])).rows[0]!.payload;
  assert.equal((await call("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body: "还在吗" })).status, 201);
  const waiting = (await pool.query("select id, local_agent_key from companion_private.chat_messages where chat_id = $1 and status = 'PENDING'", [chat.id])).rows;
  assert.deepEqual(waiting.map(row => row.local_agent_key), [bound.data.id], "the turn waits for the bound Agent");
  assert.equal(await claimForPlatform(), null, "a live binding: the platform stands back");
  await pool.query("update companion_private.agent_keys set created_at = now() - interval '31 days', expires_at = now() - interval '1 minute' where id = $1", [bound.data.id]);
  assert.equal((await call(local, "agent/chat/claim", "POST")).status, 401, "the Agent's key has run out");
  assert.equal(await claimForPlatform(), null);
  assert.deepEqual((await pool.query("select status, failure from companion_private.chat_messages where id = $1", [waiting[0]!.id])).rows[0],
    { status: "FAILED", failure: "UNAVAILABLE" }, "the turn that waited for it is ended, as when a key is revoked");
  // From then on the platform answers (before, the chat stayed 'typing' for ever).
  const sentAfterExpiry = await sentBubbleCount();
  assert.equal((await call("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body: "现在呢" })).status, 201);
  let answered = false;
  for (let i = 0; i < 100 && !answered; i += 1) {
    answered = await sentBubbleCount() > sentAfterExpiry;
    if (!answered) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(answered, true, "the platform writes the reply");
  assert.equal((await pool.query("select count(*)::int n from companion_private.chat_messages where chat_id = $1 and local_agent_key is not null and created_at > now() - interval '5 seconds' and status = 'PENDING'", [chat.id])).rows[0]!.n, 0);
  assert.equal((await pool.query("select companion_private.chat_binding($1, $2) as k", [A.owner, A.companion])).rows[0]!.k, null);
  await pool.query("update companion_private.agent_keys set created_at = now(), expires_at = now() + interval '30 days' where id = $1", [bound.data.id]);
  passed("an expired binding takes no turns: the waiting one is ended and the platform answers again");

  // ---- an agent key's likes: settings and a daily cap, in the database ----
  const aiActor = `(select a.id from public.community_actors a join public.social_twins t on t.id = a.social_twin_id where t.companion_id = '${A.companion}')`;
  await pool.query(`insert into companion_private.agent_settings(actor_id, paused, active_from, active_to) select ${aiActor}, true, '00:00', '00:00'
    on conflict (actor_id) do update set paused = true, active_from = '00:00', active_to = '00:00'`);
  await pool.query(`delete from public.community_likes where actor_id = ${aiActor}`);
  const posts = (await pool.query(`insert into public.community_posts(actor_id, body, source)
    select ${aiActor}, '第' || g || '条', 'OWNER_PROXY' from generate_series(1, 51) g returning id`)).rows.map(r => r.id as string);
  const like = (postId: string, liked = true) => call<{ text?: string; liked?: boolean }>(local, "agent/likes", "POST", { postId, liked });
  assert.equal((await like(posts[0]!)).status, 403, "paused");
  await pool.query(`update companion_private.agent_settings set paused = false where actor_id = ${aiActor}`);
  await pool.query(`insert into public.community_likes(post_id, actor_id) select unnest($1::uuid[]), ${aiActor}`, [posts.slice(0, 50)]);
  const capped = await like(posts[50]!);
  assert.deepEqual([capped.status, capped.data.text], [429, "今天的点赞次数已用完（50/50），明天再来。"]);
  assert.equal((await like(posts[0]!)).status, 200, "liking what it already likes changes nothing");
  assert.deepEqual([(await like(posts[0]!, false)).status, (await like(posts[50]!)).data.liked], [200, true], "a like taken back makes room");
  await pool.query(`update public.community_likes set created_at = now() - interval '2 days' where actor_id = ${aiActor}`);
  assert.equal((await like(posts[0]!)).status, 200, "yesterday's likes do not count");
  passed("an agent key likes within its settings and at most 50 a day; the database decides");
} finally {
  await pool.query("delete from companion_private.agent_keys where companion_id = $1", [A.companion]).catch(() => undefined);
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  await pool.end();
}
console.log(`Heartbeat integration passed (${groups} groups).`);
