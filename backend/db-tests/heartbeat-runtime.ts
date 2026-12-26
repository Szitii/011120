import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { AgentKeyResolver } from "../src/agent/heartbeat.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { caredAlone, wayOut } from "../src/content/guard.ts";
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
  async function call<T>(auth: string, path: string, method = "GET", body?: unknown, base = bases[0], key: string = randomUUID()) {
    const response = await fetch(`${base}/v0/${path}`, {
      method, headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json", "Idempotency-Key": key },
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
  // Of the keys made here: the suite before leaves its own events, which nobody can delete.
  const audit = await pool.query(`select action, count(*)::int n from public.audit_events where target_type = 'AGENT_KEY'
    and target_id in (select id from companion_private.agent_keys where companion_id = $1) group by 1 order by 1`, [A.companion]);
  assert.deepEqual(audit.rows, [{ action: "AGENT_KEY_CREATE", n: 7 }, { action: "AGENT_KEY_REVOKE", n: 1 }]);
  const privileges = await pool.query(`select has_function_privilege('authenticated', 'public.agent_key_resolve(text)', 'EXECUTE') as resolve,
    has_function_privilege('authenticated', 'public.agent_key_create(uuid,text,text,integer,text[])', 'EXECUTE') as create_key,
    has_table_privilege('authenticated', 'companion_private.agent_keys', 'SELECT') as read_table`);
  assert.deepEqual(privileges.rows[0], { resolve: false, create_key: false, read_table: false });
  passed("keys are the Owner's alone, revocable, expiring, at most five, audited, and only the server resolves them");

  // ---- a local Agent bound to the one-to-one chat writes the Companion's own turns too (migration 0118) ----
  type Delivery = { id: string; claimId: string; chatId: string; body: string | null; reason: string; reminder: { note: string; dueAt: string } | null;
    history: { from: string; text: string; at: string }[]; rules: string[] };
  await pool.query("update companion_private.agent_keys set revoked_at = now() where companion_id = $1 and revoked_at is null", [A.companion]);
  const chat = (await call<{ id: string }>("heartbeat-0", "chats", "POST", { companionIds: [A.companion] })).data;
  const bound = await call<Key>("heartbeat-0", keys, "POST", { name: "本地 Agent",
    scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY", "COMMUNITY_LIKE"] });
  assert.equal(bound.status, 201, JSON.stringify(bound.data));
  let local = bound.data.token!;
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
    assert.deepEqual(delivery.rules.map(rule => rule.slice(0, 4)), ["主人认真", "内容底线"], "the rules that hold whoever answers come with every turn");
    assert.equal(delivery.id, pendingId);
    claims.add(delivery.claimId);
    assert.equal((await reply(delivery, unsafe)).status, 422);
    assert.deepEqual(await turn(pendingId), { status: "PENDING", body: null });
    await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [pendingId]);
  }
  assert.equal(claims.size, 3);
  // Among them, when they are needed, the operators' own wording: the key's session can read it.
  await pool.query("insert into companion_private.prompt_texts(key, body) values ('CRISIS_HELP', '打 12356')");
  const session = await new AgentKeyResolver(pool, { resolve: async () => { throw new Error("not a sign-in"); } }).resolve(local);
  assert.deepEqual(await session.localAgentChat!.promptTexts!(), { CRISIS_HELP: "打 12356" });
  await pool.query("delete from companion_private.prompt_texts where key = 'CRISIS_HELP'");
  assert.equal((await call<null>(local, "agent/chat/claim", "POST")).data, null);
  const failed = await pool.query("select status, body, attempts, failure from companion_private.chat_messages where id = $1", [pendingId]);
  assert.deepEqual(failed.rows[0], { status: "FAILED", body: null, attempts: 3, failure: "ERROR" });
  assert.equal(await sentBubbleCount(), sentBefore);
  // Somebody in a crisis is not left with a failure: the turn goes to the server, which says the caring line and the help lines.
  assert.equal((await call("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body: "我不想活了" })).status, 201);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { data: delivery } = await call<Delivery>(local, "agent/chat/claim", "POST");
    pendingId = delivery.id;
    await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [pendingId]);
  }
  assert.equal((await asOwner.query<{ turn: unknown }>("select public.local_agent_claim($1) as turn", [bound.data.id])).rows[0]!.turn, null, "a fourth time is not the agent's");
  assert.equal((await turn(pendingId)).status, "PENDING");
  assert.equal((await asOwner.query<{ payload: unknown }>("select public.chat_claim($1) as payload", [chat.id])).rows[0]!.payload, null, "an older server would ask the platform's model");
  let modelAsked = false;
  await new ChatReplies({ reply: async () => { modelAsked = true; return { messages: ["在"] }; } }).drain(chat.id, new PostgresChatAdapter(asOwner));
  const lines = (await pool.query("select status, body from companion_private.chat_messages where chat_id = $1 and companion_id is not null and created_at = (select created_at from companion_private.chat_messages where id = $2) order by part", [chat.id, pendingId])).rows;
  assert.deepEqual([modelAsked, lines.length, caredAlone(lines[0].body), /12356/.test(lines[1]?.body)], [false, 2, true, true]);
  // (Nothing of it stays for the groups below.)
  await pool.query("delete from companion_private.crisis_events where owner_id = $1", [A.owner]);
  await pool.query("delete from companion_private.chat_messages where chat_id = $1 and created_at >= (select created_at from companion_private.chat_messages where id = $2)", [chat.id, pendingId]);
  passed("unsafe local output never creates a bubble and fails after three expired leases; somebody in a crisis gets the caring line instead");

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

  // ---- a claimed turn carries the talk before it (migration 0140) ----
  const settled = async () => { // (what was sent is shown after a short typing pause)
    for (let i = 0; i < 100 && (await call<{ chat: { replying: boolean } }>("heartbeat-0", `chats/${chat.id}`)).data.chat.replying; i += 1) await new Promise(resolve => setTimeout(resolve, 100));
  };
  const say = async (body: string) => {
    const sent = await call<{ message: { id: string } }>("heartbeat-0", `chats/${chat.id}/messages`, "POST", { body });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    return sent.data.message.id;
  };
  await say("我养了一只猫");
  await say("它叫年糕");
  const cat = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([cat.body, cat.history.slice(-2).map(h => [h.from, h.text])], ["我养了一只猫", [["OWNER", "在吗"], ["COMPANION", "在的"]]], "without the message after it, which has a turn of its own");
  assert.equal((await reply(cat, "好可爱")).status, 200);
  const next = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([next.body, next.history.slice(-2).map(h => h.text)], ["它叫年糕", ["我养了一只猫", "好可爱"]], "with what it answered a moment ago, or it would answer twice");
  assert.equal((await reply(next, "年糕，好名字")).status, 200);
  await settled();
  await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, body, status, key_hash, shown_at)
    select $1, null, '旧话' || g, 'SENT', encode(sha256(convert_to('old' || g, 'UTF8')), 'hex'), now() - interval '1 day' + g * interval '1 second' from generate_series(1, 40) g`, [chat.id]);
  await say("撤回的话").then(id => call("heartbeat-0", `chats/${chat.id}/messages/${id}/recall`, "POST"));
  await say("还记得它叫什么吗");
  const recalled = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([recalled.history.length, recalled.history.at(-1)!.text, recalled.history.some(h => h.text === "撤回的话")], [30, "年糕，好名字", false], "the newest 30, without what was taken back");
  assert.deepEqual(recalled.history.map(h => h.at), [...recalled.history.map(h => h.at)].sort(), "oldest first");
  assert.equal((await reply(recalled, "年糕")).status, 200);
  await settled();
  // Its reply is read against the persona and the talk, like the platform's: explicit words to one who said they are 15 give way.
  await say("我今年 15 岁");
  const young = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  const setting = (await asOwner.query<{ payload: { persona: unknown; before: string } | null }>("select public.local_agent_setting($1, $2) as payload", [bound.data.id, young.id])).rows[0]!.payload!;
  const { rows: [persona] } = await pool.query("select i.identity_document as d from public.companions c join public.companion_identities i on i.id = c.current_identity_version_id where c.id = $1", [A.companion]);
  assert.deepEqual([setting.persona, setting.before.split("\n").at(-1), setting.before.split("\n").length], [persona.d, "我今年 15 岁", 30]);
  assert.equal((await asOwner.query<{ payload: unknown }>("select public.local_agent_setting($1, $2) as payload", [bound.data.id, chat.id])).rows[0]!.payload, null, "only for a turn of its own");
  assert.equal((await reply(young, "想和你做爱")).status, 200);
  await settled();
  assert.equal((await turn(young.id)).body, wayOut(young.id));
  passed("a claimed turn carries the last 30 messages before it, so an agent that was started again knows what was said");

  // ---- pictures, shared posts and home-room actions reach it in words (migration 0153) ----
  const theirs = `(select id from public.community_actors where owner_id = '${B.owner}' and kind = 'HUMAN')`;
  await pool.query(`insert into public.community_actors(owner_id, kind) values ($1, 'HUMAN') on conflict do nothing`, [B.owner]);
  const postOf = async (body: string, visibility: string) => (await pool.query(`insert into public.community_posts(actor_id, body, source, visibility) values (${theirs}, $1, 'HUMAN_MANUAL', $2) returning id`, [body, visibility])).rows[0]!.id as string;
  const mine = `(select companion_private.companion_actor('${A.companion}'))`;
  await pool.query(`insert into public.community_follows(actor_id, target_id) values (${mine}, ${theirs}), (${theirs}, ${mine}) on conflict do nothing`);
  // A message with a turn of its own, as chat_send writes them: at one moment.
  const received = async (body: string, extra: { images?: (string | null)[]; post?: string } = {}) => {
    const { rows: [row] } = await pool.query(`with said as (insert into companion_private.chat_messages(chat_id, companion_id, body, status, key_hash, shown_at, share_kind, share_post_id)
        values ($1, null, $2, 'SENT', encode(sha256(convert_to($3, 'UTF8')), 'hex'), now(), case when $4::uuid is not null then 'POST' end, $4) returning id)
      select id from said`, [chat.id, body, randomUUID(), extra.post ?? null]);
    for (const [n, description] of (extra.images ?? []).entries()) {
      await pool.query("insert into companion_private.chat_images(object_name, message_id, position, description) values ($1, $2, $3, $4)", [`chat/${randomUUID()}.jpg`, row!.id, n + 1, description]);
    }
    await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, created_at)
      select $1, $2, 'PENDING', 'OWNER', false, created_at from companion_private.chat_messages where id = $3`, [chat.id, A.companion, row!.id]);
    const delivery = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
    assert.equal((await reply(delivery, "嗯嗯")).status, 200);
    await settled();
    return delivery;
  };
  const photo = await received("[图片]", { images: [null, "一只橘猫在窗台上"] });
  assert.equal(photo.body, "（图片：你看不到这张图）（图片：一只橘猫在窗台上）");
  assert.ok(photo.rules.some(rule => rule.includes("不要猜图里有什么")), "and what to make of it");
  assert.match((await received("看这个", { post: await postOf("湖边的风很轻", "PUBLIC") })).body!, /^看这个（分享了一条社区帖子，「[^」]+」：湖边的风很轻）$/, "a post everybody may read");
  const quiet = await received("[分享]", { post: await postOf("只给关注我的人看", "FOLLOWERS") });
  assert.equal(quiet.body, "（分享了一条社区帖子：已经删除或你看不到）");
  assert.ok(!JSON.stringify(quiet).includes("只给关注我的人看"), "one with fewer readers does not leave the platform");
  assert.deepEqual(quiet.history.slice(-4).map(h => h.text.slice(0, 13)), [photo.body!.slice(0, 13), "嗯嗯", "看这个（分享了一条社区帖子", "嗯嗯"], "the talk before it too");

  // A hug: a turn it may answer or let go, once, and part of the talk afterwards.
  const act = async (action: string) => assert.equal((await call("heartbeat-0", `companions/${A.companion}/actions`, "POST", { action })).status, 201);
  await act("WAVE"); await act("HUG");
  const hug = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([hug.reason, hug.body, hug.history.at(-1)!.text], ["OWNER", "（在小家里抱了抱你）", "嗯嗯"], "the newest of them");
  assert.equal((await reply(hug, "[不说话]")).status, 200);
  assert.deepEqual(await turn(hug.id), { status: "PASSED", body: null });
  assert.equal((await received("在想什么")).history.at(-1)!.text, "（在小家里抱了抱你）", "actions in a row read as the last of them");
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '10 minutes' where chat_id = $1 and action is not null", [chat.id]);
  await act("CUDDLE");
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '11 minutes' where chat_id = $1 and (status = 'PENDING' or action = 'CUDDLE')", [chat.id]);
  const claimNow = async () => (await asOwner.query<{ payload: Delivery | null }>("select public.local_agent_claim($1) as payload", [bound.data.id])).rows[0]!.payload;
  assert.equal(await claimNow(), null, "nobody wants an answer to a hug of a quarter of an hour ago");

  // Waiting for a message writes nothing, and a key that is gone is told so all the same.
  const waiting = await pool.connect();
  try {
    await waiting.query("begin");
    await waiting.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: A.subject }), A.subject]);
    const idle = async () => (await waiting.query("select public.local_agent_claim($1) as payload, pg_current_xact_id_if_assigned() as wrote", [bound.data.id])).rows[0];
    assert.deepEqual(await idle(), { payload: null, wrote: null });
    await waiting.query("update companion_private.agent_keys set revoked_at = now() where id = $1", [bound.data.id]);
    await assert.rejects(idle(), (error: { code?: string }) => error.code === "42501");
  } finally { await waiting.query("rollback"); waiting.release(); }
  passed("pictures, public posts and home-room actions reach a local agent in words; waiting for them writes nothing");

  // ---- an agent that is not there, and a key that has run out (migration 0140) ----
  const claimForPlatform = async () => (await asOwner.query<{ payload: unknown }>("select public.chat_claim($1) as payload", [chat.id])).rows[0]!.payload;
  const pending = async () => (await pool.query("select id, local_agent_key from companion_private.chat_messages where chat_id = $1 and status = 'PENDING' order by created_at", [chat.id])).rows as { id: string; local_agent_key: string }[];
  type Shown = { id: string; status: string; failure: string | null; connectionFailure: string | null; retryable: boolean };
  const shown = async (id: string) => { await settled(); const m = (await call<{ items: Shown[] }>("heartbeat-0", `chats/${chat.id}`)).data.items.find(item => item.id === id)!;
    return [m.status, m.failure, m.connectionFailure, m.retryable]; };
  const retry = (id: string) => call("heartbeat-0", `chats/${chat.id}/messages/${id}/retry`, "POST");
  const waited = (minutes: number) => pool.query(`update companion_private.chat_messages set created_at = now() - $2 * interval '1 minute', typing_at = now() - $2 * interval '1 minute'
    where chat_id = $1 and status = 'PENDING'`, [chat.id, minutes]);
  const seen = (minutes: number) => pool.query("update companion_private.agent_keys set last_chat_ready_at = now() - $2 * interval '1 minute' where id = $1", [bound.data.id, minutes]);

  const sentSoFar = await sentBubbleCount();
  await say("还在吗");
  const [turnA] = await pending();
  assert.equal(turnA!.local_agent_key, bound.data.id, "the turn waits for the bound Agent");
  await seen(1); await waited(10);
  assert.deepEqual([await claimForPlatform(), (await pending()).length], [null, 1], "an agent that is there and busy: the message waits, and the platform stands back");
  await seen(10); await waited(4);
  assert.deepEqual([await claimForPlatform(), (await pending()).length], [null, 1], "not there, but only for four minutes");
  await waited(6);
  assert.equal(await claimForPlatform(), null);
  assert.deepEqual(await shown(turnA!.id), ["FAILED", "ERROR", "AGENT_OFFLINE", true]);
  // Disconnected, there is nobody to ask again: no 重试 that would be refused. (Undone: it stays bound.)
  const cut = await pool.connect();
  try {
    await cut.query("begin");
    await cut.query("update companion_private.agent_keys set revoked_at = now() where id = $1", [bound.data.id]);
    assert.equal((await cut.query("select companion_private.chat_message_json(m)->'retryable' as again from companion_private.chat_messages m where m.id = $1", [turnA!.id])).rows[0].again, false);
  } finally { await cut.query("rollback"); cut.release(); }
  // Tried again, it waits five minutes from then on; an agent that is back takes it.
  assert.equal((await retry(turnA!.id)).status, 200);
  assert.equal(await claimForPlatform(), null);
  assert.equal((await turn(turnA!.id)).status, "PENDING", "not ended at once, although the message is old");
  const again = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([again.id, again.body], [turnA!.id, "还在吗"]);
  assert.equal((await reply(again, "刚回来")).status, 200);
  await settled();
  assert.deepEqual(await shown(turnA!.id), ["SENT", null, null, false]);
  // A turn it took and went silent on, too.
  await say("你去哪了");
  const lost = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  await seen(10); await waited(6);
  assert.deepEqual([await claimForPlatform(), (await pending()).length], [null, 1], "its two minutes are not over");
  await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [lost.id]);
  await claimForPlatform();
  assert.deepEqual(await shown(lost.id), ["FAILED", "ERROR", "AGENT_OFFLINE", true]);
  // An answer it gave that could not be used does not stand in the way of the next attempt.
  assert.equal((await retry(lost.id)).status, 200);
  assert.equal((await reply((await call<Delivery>(local, "agent/chat/claim", "POST")).data, "[不说话]")).status, 200);
  assert.deepEqual(await shown(lost.id), ["FAILED", "ERROR", null, true]);
  assert.equal((await retry(lost.id)).status, 200);
  assert.equal((await reply((await call<Delivery>(local, "agent/chat/claim", "POST")).data, "去买菜了")).status, 200);
  assert.deepEqual(await turn(lost.id), { status: "SENT", body: "去买菜了" });
  await settled();
  // A hug waits as long; then it is let go, for it needs no answer.
  await act("CUDDLE");
  const [hugged] = await pending();
  await seen(10); await waited(4);
  assert.deepEqual([await claimForPlatform(), (await pending()).length], [null, 1]);
  await waited(6);
  assert.deepEqual([await claimForPlatform(), await turn(hugged!.id)], [null, { status: "PASSED", body: null }], "and the app no longer waits for a reply");
  passed("a message nobody takes for five minutes fails as AGENT_OFFLINE and can be tried again; a hug is let go");

  await say("到期前说的");
  const [turnB] = await pending();
  await pool.query("update companion_private.agent_keys set created_at = now() - interval '31 days', expires_at = now() - interval '1 minute' where id = $1", [bound.data.id]);
  assert.equal((await call(local, "agent/chat/claim", "POST")).status, 401, "the Agent's key has run out");
  assert.equal(await claimForPlatform(), null);
  assert.deepEqual(await shown(turnB!.id), ["FAILED", "ERROR", "AGENT_KEY_EXPIRED", true]);
  // The platform does not take over: the Owner chose the agent and has not chosen anybody else.
  const calls = async () => (await pool.query("select count(*)::int n from public.compute_transactions where companion_id = $1", [A.companion])).rows[0]!.n;
  const callsBefore = await calls();
  await say("到期后说的");
  for (let i = 0; i < 100 && (await pending()).length > 0; i += 1) await new Promise(resolve => setTimeout(resolve, 50)); // the server claims right after the send
  const [turnC] = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and companion_id is not null order by created_at desc, id desc limit 1", [chat.id])).rows as { id: string }[];
  assert.deepEqual(await shown(turnC!.id), ["FAILED", "ERROR", "AGENT_KEY_EXPIRED", true]);
  assert.equal(await calls(), callsBefore, "no model of the platform was asked");
  assert.equal((await retry(turnC!.id)).status, 200);
  await claimForPlatform();
  assert.deepEqual(await shown(turnC!.id), ["FAILED", "ERROR", "AGENT_KEY_EXPIRED", true], "again, until the key is renewed");
  // A reminder comes all the same, without a model.
  await pool.query("insert into companion_private.chat_reminders(chat_id, companion_id, note, due_at) values ($1, $2, '关火', now())", [chat.id, A.companion]);
  assert.equal(await reachBegin(), "QUEUED");
  await claimForPlatform();
  assert.equal((await pool.query("select count(*)::int n from companion_private.chat_messages where chat_id = $1 and status = 'SENT' and body = '提醒你：关火'", [chat.id])).rows[0]!.n, 1);
  await settled();
  // Renewing gives the binding another id; the message goes to it.
  const renewed = await call<Key>("heartbeat-0", `${keys}/${bound.data.id}`, "POST");
  assert.equal(renewed.status, 201, JSON.stringify(renewed.data));
  local = renewed.data.token!;
  assert.equal((await retry(turnC!.id)).status, 200);
  const late = (await call<Delivery>(local, "agent/chat/claim", "POST")).data;
  assert.deepEqual([late.id, late.body], [turnC!.id, "到期后说的"]);
  assert.equal((await reply(late, "我在")).status, 200);
  await settled();
  assert.ok(await sentBubbleCount() > sentSoFar);
  // Disconnected: the platform answers what comes now; what was meant for the agent is not handed to it.
  assert.equal((await call("heartbeat-0", `${keys}/${renewed.data.id}`, "DELETE")).status, 200);
  assert.deepEqual([(await shown(turnB!.id))[3], (await retry(turnB!.id)).status], [false, 409], "and the App offers no retry for it");
  // Nor is a reply the platform owed from before an agent was connected the agent's to write.
  await pool.query("update companion_private.chat_messages set local_agent_key = null where id = $1", [turnB!.id]);
  assert.equal((await shown(turnB!.id))[3], true);
  const other = (await pool.query(`insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    select owner_id, companion_id, 'other', repeat('e', 64), scopes, now() + interval '1 day' from companion_private.agent_keys where id = $1 returning id`, [renewed.data.id])).rows[0]!.id as string;
  assert.deepEqual([(await shown(turnB!.id))[3], (await retry(turnB!.id)).status], [false, 409]);
  await pool.query("delete from companion_private.agent_keys where id = $1", [other]);
  const before = await sentBubbleCount();
  await say("现在呢");
  for (let i = 0; i < 100 && await sentBubbleCount() === before; i += 1) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(await sentBubbleCount() > before, "the platform writes the reply");
  await settled();
  passed("an expired key ends the message as AGENT_KEY_EXPIRED; the platform answers only once the agent is disconnected");

  const rebound = await call<Key>("heartbeat-0", keys, "POST", { name: "本地 Agent", scopes: ["LOCAL_BINDING", "COMMUNITY_LIKE", "COMMUNITY_POST", "COMMUNITY_DRAFT", "COMMUNITY_COMMENT"] });
  assert.equal(rebound.status, 201, JSON.stringify(rebound.data));
  local = rebound.data.token!;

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

  // ---- words the Owner typed by hand and sent with the key (migration 0140) ----
  const source = async (text: string) => (await pool.query(`select source from public.community_posts where body = $1 union all select source from public.community_comments where body = $1`, [text])).rows.map(r => r.source as string);
  const send = (path: string, body: object, key?: string) => call<{ text: string }>(local, `agent/${path}`, "POST", body, undefined, key);
  await pool.query(`update companion_private.agent_settings set can_post = true, can_comment = true, publish_mode = 'DIRECT', daily_posts = 30 where actor_id = ${aiActor}`);
  await pool.query(`update public.community_posts set created_at = now() - interval '2 days' where actor_id = ${aiActor}`); // (not counted as today's)
  assert.deepEqual([(await send("posts", { text: "手写的动态", byHand: true })).status, (await send("posts", { text: "它写的动态" })).status], [201, 201]);
  assert.equal((await send("comments", { postId: posts[0], text: "手写的评论", byHand: true })).status, 201);
  assert.deepEqual([await source("手写的动态"), await source("它写的动态"), await source("手写的评论")], [["OWNER_PROXY"], ["AI_AUTONOMOUS"], ["OWNER_PROXY"]]);
  // Asked again with the same key, a text stays what it was marked first, whatever the second request says.
  for (const [text, first] of [["谁写的不变", false], ["手写的不变", true]] as const) {
    for (const byHand of [first, !first]) assert.equal((await send("posts", { text, byHand }, `by-hand-replay-${first}-0001`)).status, 201);
    assert.deepEqual(await source(text), [first ? "OWNER_PROXY" : "AI_AUTONOMOUS"]);
  }
  // As a draft: what it is stays with it until the Owner publishes it.
  await pool.query(`update companion_private.agent_drafts set status = 'DISCARDED' where status = 'PENDING' and actor_id = ${aiActor}`); // (the suites before leave the box full)
  for (const [text, byHand] of [["手写的草稿", true], ["它写的草稿", false]] as const) {
    const draft = await send("drafts", { text, ...(byHand ? { byHand } : {}) });
    assert.equal(draft.status, 202, draft.data.text);
    const draftId = /\[草稿 ([0-9a-f-]{36})\]/.exec(draft.data.text)![1]!;
    assert.equal((await call("heartbeat-0", `community/agent/drafts/${draftId}/publish?actorKind=COMPANION&actorId=${A.companion}`, "POST")).status, 200);
  }
  assert.deepEqual([await source("手写的草稿"), await source("它写的草稿")], [["OWNER_PROXY"], ["AI_AUTONOMOUS"]]);
  const forApp = await pool.query("select has_function_privilege('authenticated', 'public.agent_handwritten_command(text,uuid,text,uuid,text,text,text,text)', 'EXECUTE') as app");
  assert.equal(forApp.rows[0]!.app, false, "only the API server");
  passed("what the Owner typed by hand is marked as theirs, published at once or as a draft");
} finally {
  await pool.query("delete from companion_private.agent_keys where companion_id = $1", [A.companion]).catch(() => undefined);
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  await pool.end();
}
console.log(`Heartbeat integration passed (${groups} groups).`);
