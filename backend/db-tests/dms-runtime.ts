import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool } from "../src/persistence/postgres/index.ts";
import type { Badges, PlatformFeatures } from "../../contracts/chat.ts";
import type { DmConversation, DmList, DmPage, DmReport, DmSendResult, ExportedDmConversation } from "../../contracts/dms.ts";

// 私信 between people (migration 0120): requests and mutual follows, one pending message, accept and
// decline, blocks, limits, share cards per reader, reports and the console's window, the switch,
// the export and a closed account.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", subject: "00000000-0000-0000-0000-0000000000b1" };
const C = { owner: randomUUID(), subject: randomUUID() };
const setFeature = (on: boolean) => pool.query("update companion_private.feature_switches set enabled = $1 where key = 'USER_DMS'", [on]);
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Private message integration ${groups}: ${name}`); };

await pool.query("insert into auth.users(id, email) values ($1, $2)", [C.subject, `dm-${C.subject}@example.test`]);
await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, '第三个人')", [C.owner, C.subject]);
const servers = [A, B, C].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `dm-${i}` }));

try {
  const bases = await Promise.all(servers.map(server => new Promise<string>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
  async function call<T>(who: 0 | 1 | 2, path: string, method = "GET", body?: unknown, key: string = randomUUID()) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer dm-${who}`, "Content-Type": "application/json", "Idempotency-Key": key },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as T & { code?: string } };
  }
  const human = async (owner: string) => {
    await pool.query("insert into public.community_actors(owner_id, kind) values ($1, 'HUMAN') on conflict do nothing", [owner]);
    return (await pool.query<{ id: string }>("select id from public.community_actors where owner_id = $1 and kind = 'HUMAN'", [owner])).rows[0]!.id;
  };
  const [a, b, c] = [await human(A.owner), await human(B.owner), await human(C.owner)];
  const follow = (from: string, to: string) => pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2) on conflict do nothing", [from, to]);
  const box = async (who: 0 | 1 | 2, name: "inbox" | "requests") => {
    const r = await call<DmList>(who, `dms?box=${name}`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.items;
  };
  const badges = async (who: 0 | 1 | 2) => (await call<Badges>(who, "badges")).data;

  // ---- the switch starts off ----
  assert.equal((await call<PlatformFeatures>(0, "features")).data.userDms, false);
  for (const [path, method, body] of [["dms", "GET"], ["dms", "POST", { recipientId: b, body: "hi" }], [`dms/${randomUUID()}/messages`, "GET"],
    [`dms/messages/${randomUUID()}/report`, "POST", { reason: "SPAM" }]] as const) {
    const r = await call(0, path, method, body);
    assert.deepEqual([r.status, r.data.code], [403, "DMS_OFF"], `${method} ${path}`);
  }
  assert.deepEqual([(await badges(0)).dms, (await badges(0)).dmRequests], [0, 0]);
  await setFeature(true);
  assert.equal((await call<PlatformFeatures>(0, "features")).data.userDms, true);
  passed("off at first: every route answers 403 DMS_OFF, the badges count nothing");

  // ---- a request: one message until it is answered ----
  const key = randomUUID();
  const first = await call<DmSendResult>(0, "dms", "POST", { recipientId: b, body: "  你好，我很喜欢你的帖子  " }, key);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const ab = first.data.conversation;
  assert.deepEqual([ab.state, ab.requestedByMe, ab.canSend, ab.other.id, ab.other.kind, ab.other.closed, first.data.message.body, first.data.message.mine],
    ["REQUEST", true, false, b, "HUMAN", false, "你好，我很喜欢你的帖子", true]);
  assert.equal((await call<DmSendResult>(0, "dms", "POST", { recipientId: b, body: "你好，我很喜欢你的帖子" }, key)).data.message.id, first.data.message.id, "a retry");
  assert.equal((await call(0, "dms", "POST", { recipientId: b, body: "换一句" }, key)).status, 409, "the same key for another message");
  const again = await call(0, "dms", "POST", { recipientId: b, body: "在吗？" });
  assert.deepEqual([again.status, again.data.code], [409, "DM_REQUEST_PENDING"]);
  assert.deepEqual([(await call(0, `dms/${ab.id}/messages`, "POST", { body: "在吗？" })).data.code], ["DM_REQUEST_PENDING"]);
  assert.deepEqual((await box(0, "inbox")).map(x => [x.id, x.state, x.requestedByMe]), [[ab.id, "REQUEST", true]], "the sender sees it waiting");
  assert.deepEqual((await box(1, "inbox")).length, 0, "not in the recipient's inbox");
  const waiting = await box(1, "requests");
  assert.deepEqual(waiting.map(x => [x.id, x.state, x.requestedByMe, x.canSend, x.unread, x.other.id, x.lastMessage?.body]),
    [[ab.id, "REQUEST", false, true, 1, a, "你好，我很喜欢你的帖子"]]);
  assert.deepEqual([(await badges(1)).dms, (await badges(1)).dmRequests], [0, 1]);
  assert.equal((await call<DmConversation>(1, `dms/${ab.id}/read`, "PUT", { messageId: first.data.message.id })).data.unread, 0);
  assert.deepEqual([(await badges(1)).dmRequests, (await box(1, "requests")).map(x => x.id)], [0, [ab.id]], "looked at: out of the number, still waiting in the list");
  await pool.query("update companion_private.dm_members set read_at = null where conversation_id = $1 and actor_id = $2", [ab.id, b]); // as if not, for what follows
  assert.equal((await call(2, `dms/${ab.id}/messages`)).status, 404, "someone else's conversation");
  assert.equal((await call(2, `dms/${ab.id}/accept`, "POST")).status, 404);
  passed("a first message to someone who does not follow back is a request; nothing more until it is answered");

  // ---- declined: gone for the recipient, not told to the sender; accepted later, it opens ----
  assert.equal((await call(0, `dms/${ab.id}/accept`, "POST")).status, 409, "the sender cannot accept their own request");
  const declined = await call<DmConversation>(1, `dms/${ab.id}/decline`, "POST");
  assert.deepEqual([declined.status, declined.data.state], [200, "DECLINED"]);
  assert.equal((await call(1, `dms/${ab.id}/decline`, "POST")).status, 200, "again changes nothing");
  assert.deepEqual([(await box(1, "requests")).length, (await box(1, "inbox")).length, (await badges(1)).dmRequests], [0, 0, 0]);
  const asSender = (await call<DmPage>(0, `dms/${ab.id}/messages`)).data.conversation;
  assert.deepEqual([asSender.state, asSender.canSend], ["REQUEST", false], "the sender is not told");
  assert.equal((await call(0, "dms", "POST", { recipientId: b, body: "还在吗" })).data.code, "DM_REQUEST_PENDING");
  const accepted = await call<DmConversation>(1, `dms/${ab.id}/accept`, "POST");
  assert.deepEqual([accepted.data.state, accepted.data.canSend], ["OPEN", true]);
  assert.equal((await call(1, `dms/${ab.id}/decline`, "POST")).status, 409, "an open conversation is not declined");
  const reply = await call<DmSendResult>(0, `dms/${ab.id}/messages`, "POST", { body: "谢谢你接受" });
  assert.deepEqual([reply.status, reply.data.conversation.state, reply.data.conversation.canSend], [201, "OPEN", true]);
  passed("decline hides it from the recipient only; accepting (even after a decline) opens it");

  // ---- mutual follows write freely; answering a request accepts it ----
  await follow(a, c); await follow(c, a);
  const direct = await call<DmSendResult>(0, "dms", "POST", { recipientId: c, body: "互关了，直接聊" });
  assert.deepEqual([direct.status, direct.data.conversation.state, direct.data.conversation.canSend], [201, "OPEN", true]);
  const cb = await call<DmSendResult>(2, "dms", "POST", { recipientId: b, body: "你好 B" });
  assert.equal(cb.data.conversation.state, "REQUEST");
  const answered = await call<DmSendResult>(1, `dms/${cb.data.conversation.id}/messages`, "POST", { body: "你好 C" });
  assert.deepEqual([answered.status, answered.data.conversation.state], [201, "OPEN"], "the recipient's answer accepts it");
  assert.equal((await call(2, `dms/${cb.data.conversation.id}/messages`, "POST", { body: "太好了" })).status, 201);
  // A request that waits opens once the two follow each other.
  await pool.query("update companion_private.dm_conversations set state = 'REQUEST', started_by = $2 where id = $1", [cb.data.conversation.id, c]);
  await follow(b, c); await follow(c, b);
  assert.equal((await call<DmSendResult>(2, `dms/${cb.data.conversation.id}/messages`, "POST", { body: "关注了" })).data.conversation.state, "OPEN");
  await pool.query("delete from public.community_follows where (actor_id, target_id) in (($1::uuid, $2::uuid), ($2, $1))", [b, c]);
  await pool.query(`insert into public.community_actors(owner_id, kind, social_twin_id)
    values ($1, 'AI', '00000000-0000-0000-0000-0000000005b1') on conflict do nothing`, [B.owner]);
  const companionOfB = (await pool.query<{ id: string }>("select id from public.community_actors where kind = 'AI' and owner_id = $1", [B.owner])).rows[0]!.id;
  for (const [who, target] of [[0, a], [0, randomUUID()], [0, companionOfB]] as const) {
    const r = await call(who, "dms", "POST", { recipientId: target, body: "hi" });
    assert.deepEqual([r.status, r.data.code], [403, "DM_UNAVAILABLE"], `oneself, nobody, a Companion: ${target}`);
  }
  passed("people who follow each other write freely; an answer accepts a request; oneself or a Companion cannot be written to");

  // ---- unread counts and reading ----
  await call(0, `dms/${ab.id}/messages`, "POST", { body: "第二条" });
  let mine = (await box(1, "inbox")).find(x => x.id === ab.id)!;
  assert.equal(mine.unread, 3, "every message of the other's after the read position");
  assert.equal((await badges(1)).dms, mine.unread + (await box(1, "inbox")).filter(x => x.id !== ab.id).reduce((n, x) => n + x.unread, 0));
  const page = (await call<DmPage>(1, `dms/${ab.id}/messages`)).data;
  assert.deepEqual(page.items.map(m => [m.body, m.mine]), [["第二条", false], ["谢谢你接受", false], ["你好，我很喜欢你的帖子", false]], "newest first");
  assert.equal((await call<DmConversation>(1, `dms/${ab.id}/read`, "PUT", { messageId: page.items[1]!.id })).data.unread, 1);
  assert.equal((await call<DmConversation>(1, `dms/${ab.id}/read`, "PUT", { messageId: page.items[2]!.id })).data.unread, 1, "never backwards");
  assert.equal((await call(1, `dms/${ab.id}/read`, "PUT", { messageId: direct.data.message.id })).status, 404, "a message of another conversation");
  const read = await fetch(`${bases[1]}/v0/dms/${ab.id}/read`, { method: "PUT", headers: { Authorization: "Bearer dm-1" } });
  assert.equal(((await read.json()) as DmConversation).unread, 0);
  mine = (await box(1, "inbox")).find(x => x.id === ab.id)!;
  assert.equal(mine.unread, 0);
  // Two write at the same moment: the one whose request began first waits for the other, and is dated after it.
  const began = await pool.connect(), other = await pool.connect();
  try {
    for (const [client, subject] of [[began, A.subject], [other, B.subject]] as const) {
      await client.query("begin");
      await client.query("select set_config('request.jwt.claim.sub', $1, true), now()", [subject]);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const say = (client: typeof began, body: string) => client.query("select public.dm_send($1, $2, null, encode(sha256(gen_random_uuid()::text::bytea), 'hex'))", [ab.id, body]);
    await say(other, "同时，先写进去的");
    const waiting = say(began, "同时，先开始的");
    await new Promise(resolve => setTimeout(resolve, 50));
    await other.query("commit"); await waiting; await began.query("commit");
  } finally { began.release(); other.release(); }
  mine = (await box(1, "inbox")).find(x => x.id === ab.id)!;
  assert.deepEqual([mine.unread, mine.lastMessage?.body, (await badges(1)).dms! > 0], [1, "同时，先开始的", true], "it is unread, and the last");
  await call(1, `dms/${ab.id}/read`, "PUT");
  passed("unread counts, the badge, reading up to a message and never backwards; of two written at once neither is lost");

  // ---- words are scanned, shares are cards as each reader sees them ----
  const blocked = await call(0, `dms/${ab.id}/messages`, "POST", { body: "my password: hunter22" });
  assert.deepEqual([blocked.status, blocked.data.code], [422, "DM_CONTENT_BLOCKED"]);
  assert.equal((await call<DmSendResult>(0, `dms/${ab.id}/messages`, "POST", { body: "加我 13800138000" })).data.message.body, "加我 13800138000", "not masked (0122)");
  assert.equal((await call(0, `dms/${ab.id}/messages`, "POST", { body: "长".repeat(1001) })).status, 400);
  const postOf = async (actor: string, body: string, visibility: string) => (await pool.query<{ id: string }>(
    "insert into public.community_posts(actor_id, body, source, visibility) values ($1, $2, 'HUMAN_MANUAL', $3) returning id", [actor, body, visibility])).rows[0]!.id;
  const open = await postOf(c, "私信测试：公开的帖子", "PUBLIC");
  const own = await postOf(a, "私信测试：只有自己看", "PRIVATE");
  const hidden = await postOf(c, "私信测试：C 自己看", "PRIVATE");
  const shared = await call<DmSendResult>(0, `dms/${ab.id}/messages`, "POST", { share: { kind: "POST", postId: open } });
  assert.deepEqual([shared.status, shared.data.message.body, shared.data.message.share?.available, shared.data.message.share?.excerpt],
    [201, null, true, "私信测试：公开的帖子"]);
  const ownShare = await call<DmSendResult>(0, `dms/${ab.id}/messages`, "POST", { body: "我自己的", share: { kind: "POST", postId: own } });
  assert.equal(ownShare.data.message.share?.available, true, "the sender sees their own private post");
  const asReader = (await call<DmPage>(1, `dms/${ab.id}/messages`)).data.items;
  assert.deepEqual(asReader.slice(0, 2).map(m => [m.body, m.share?.available, m.share?.excerpt]),
    [["我自己的", false, null], [null, true, "私信测试：公开的帖子"]], "each reads the card as they see it now");
  const unseen = await call(0, `dms/${ab.id}/messages`, "POST", { body: "看", share: { kind: "POST", postId: hidden } });
  assert.deepEqual([unseen.status, unseen.data.code], [404, "SHARE_UNAVAILABLE"]);
  passed("the safety scan refuses; a share is checked as the sender sees it and read as each reader sees it");

  // ---- blocks stop both ways ----
  await pool.query("insert into public.community_blocks(actor_id, target_id) values ($1, $2)", [b, a]);
  for (const who of [0, 1] as const) {
    const r = await call(who, `dms/${ab.id}/messages`, "POST", { body: "被屏蔽了吗" });
    assert.deepEqual([r.status, r.data.code], [403, "DM_UNAVAILABLE"], `as ${who}`);
  }
  assert.equal((await call(0, "dms", "POST", { recipientId: b, body: "hi" })).data.code, "DM_UNAVAILABLE");
  const shows = async (who: 0 | 1) => { const { canSend, blockedByMe } = (await call<DmPage>(who, `dms/${ab.id}/messages`)).data.conversation; return [canSend, blockedByMe]; };
  assert.deepEqual([await shows(0), await shows(1)], [[false, false], [false, true]], "who blocked is told so; the other is not told by whom");
  assert.equal((await box(1, "inbox")).find(item => item.id === ab.id)?.blockedByMe, true);
  // A request from someone blocked leaves the requests list.
  assert.equal((await call(2, "dms", "POST", { recipientId: b, body: "hi" })).status, 201, "the conversation of the two goes on");
  await pool.query("update companion_private.dm_conversations set state = 'REQUEST' where id = $1", [cb.data.conversation.id]);
  assert.equal((await box(1, "requests")).length, 1);
  await pool.query("insert into public.community_blocks(actor_id, target_id) values ($1, $2)", [b, c]);
  assert.equal((await box(1, "requests")).length, 0);
  await pool.query("delete from public.community_blocks where actor_id = $1", [b]);
  assert.equal((await call(0, `dms/${ab.id}/messages`, "POST", { body: "解除了" })).status, 201);
  passed("a block, either way, stops messages both ways and hides requests");

  // ---- limits ----
  await pool.query(`insert into companion_private.dm_messages(conversation_id, sender_id, body, key_hash)
    select $1, $2, 'filler', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') from generate_series(1, 60)`, [ab.id, a]);
  const tooMany = await call(0, `dms/${ab.id}/messages`, "POST", { body: "第 61 条" });
  assert.deepEqual([tooMany.status, tooMany.data.code], [429, "DM_LIMIT"]);
  await pool.query("delete from companion_private.dm_messages where body = 'filler'");
  const crowd = (await pool.query<{ id: string }>(`with u as (insert into auth.users(id, email) select gen_random_uuid(), 'dm-crowd-' || g || '@example.test'
      from generate_series(1, 21) g returning id),
    o as (insert into public.owners(auth_user_id, display_name) select id, 'crowd' from u returning id)
    insert into public.community_actors(owner_id, kind) select id, 'HUMAN' from o returning id`)).rows.map(r => r.id);
  for (const person of crowd.slice(0, 19)) assert.equal((await call(2, "dms", "POST", { recipientId: person, body: "你好" })).status, 201);
  const twentyFirst = await call(2, "dms", "POST", { recipientId: crowd[19], body: "你好" });
  assert.deepEqual([twentyFirst.status, twentyFirst.data.code], [429, "DM_LIMIT"], "C started 20 today (B, and 19 more)");
  passed("60 messages an hour, 20 new conversations a day");

  // ---- reports and the console's window ----
  for (let i = 0; i < 16; i += 1) await call(0, `dms/${ab.id}/messages`, "POST", { body: `后面的话 ${i}` });
  const thread = (await call<DmPage>(1, `dms/${ab.id}/messages`)).data.items;
  const target = thread[12]!;
  assert.equal(target.mine, false);
  const report = await call<DmReport>(1, `dms/messages/${target.id}/report`, "POST", { reason: "HARASSMENT", details: " 一直加我联系方式 " });
  assert.equal(report.status, 201, JSON.stringify(report.data));
  assert.equal((await call<DmReport>(1, `dms/messages/${target.id}/report`, "POST", { reason: "SPAM" })).data.id, report.data.id, "again: the first report");
  assert.equal((await call(0, `dms/messages/${target.id}/report`, "POST", { reason: "SPAM" })).status, 404, "one's own message");
  assert.equal((await call(2, `dms/messages/${target.id}/report`, "POST", { reason: "SPAM" })).status, 404, "a message of someone else's conversation");
  const queue = (await pool.query<{ q: { pending: number; items: { id: string; message: { body: string }; reporter: { actorId: string }; reported: { actorId: string } }[] } }>(
    "select companion_admin.dm_report_page('SUBMITTED') as q")).rows[0]!.q;
  const item = queue.items.find(x => x.id === report.data.id)!;
  assert.deepEqual([item.message.body, item.reporter.actorId, item.reported.actorId], [target.body, b, a]);
  assert.ok(((await pool.query<{ p: { dmReports: number } }>("select companion_admin.pending() as p")).rows[0]!.p.dmReports) >= 1);
  await assert.rejects(pool.query("select companion_admin.dm_report_window($1, '')", [report.data.id]), "a read needs a reason");
  const window = (await pool.query<{ w: { items: { id: string; reported: boolean }[] } }>("select companion_admin.dm_report_window($1, '看上下文') as w", [report.data.id])).rows[0]!.w;
  const at = window.items.findIndex(x => x.reported);
  assert.deepEqual([window.items.length, at, window.items[at]!.id], [21, 10, target.id], "10 before, the message, 10 after");
  assert.deepEqual(window.items.map(x => x.id), thread.slice(2, 23).map(x => x.id).reverse(), "oldest first, from that conversation only");
  const logged = (await pool.query("select owner_id from companion_private.admin_log where action = 'READ_DM_WINDOW' and target_id = $1", [report.data.id])).rows;
  assert.deepEqual(logged, [{ owner_id: A.owner }], "each read is logged, about the reported person");
  await pool.query("select companion_admin.dm_report_resolve($1, 'HANDLED', '已经提醒对方')", [report.data.id]);
  // A post or comment shared to harass somebody: the console has what it says, whose it is and its pictures, but not what only its author can see.
  const actorOf = async (id: string) => (await pool.query("select actor_id from public.community_posts where id = $1", [id])).rows[0]!.actor_id as string;
  const comment = (await pool.query("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '一条难听的评论', 'HUMAN_MANUAL') returning id", [open, await actorOf(open)])).rows[0]!.id as string;
  const picture = `${await actorOf(open)}/${randomUUID()}.jpg`;
  await pool.query("insert into companion_private.post_media(object_name, post_id, position) values ($1, $2, 1)", [picture, open]);
  const card = async (share: object | null) => (await pool.query("select companion_private.dm_shared_json($1) as s", [share === null ? null : JSON.stringify(share)])).rows[0]!.s;
  const told = await card({ kind: "POST", postId: open, commentId: null });
  assert.deepEqual([told.kind, told.postId, told.state, told.body, told.images, told.author.id],
    ["POST", open, "SHOWN", (await pool.query("select body from public.community_posts where id = $1", [open])).rows[0]!.body, [picture], await actorOf(open)]);
  assert.deepEqual(await card({ kind: "COMMENT", postId: open, commentId: comment }).then(s => [s.state, s.body, s.images]), ["SHOWN", "一条难听的评论", []]);
  const secret = await card({ kind: "POST", postId: own, commentId: null });
  assert.deepEqual([secret.state, secret.body, secret.images, typeof secret.author.ownerId], ["PRIVATE", null, [], "string"]);
  assert.deepEqual(await card({ kind: "POST", postId: randomUUID(), commentId: null }).then(s => [s.state, s.body, s.author]), ["GONE", null, null]);
  assert.equal(await card(null), null);
  // Looked up by its id: a page shows 50 reports, and there are more posts every day.
  // On a connection of its own: these numbers reach the server's once a second at most, so one that was used before still
  // has its earlier scans in them, and its plans.
  const looking = new pg.Client({ connectionString });
  await looking.connect();
  try {
    await looking.query("begin; set local enable_seqscan = off");
    for (const share of [{ kind: "POST", postId: open, commentId: null }, { kind: "COMMENT", postId: open, commentId: comment }]) await looking.query("select companion_private.dm_shared_json($1)", [JSON.stringify(share)]);
    assert.deepEqual((await looking.query("select relname, seq_scan::int as n from pg_stat_xact_user_tables where relname in ('community_posts', 'community_comments') and seq_scan > 0")).rows, []);
  } finally { await looking.end(); }
  await pool.query("delete from companion_private.post_media where object_name = $1", [picture]);
  await pool.query("update public.community_comments set body = '[已删除]', deleted_at = now() where id = $1", [comment]);
  assert.deepEqual(await card({ kind: "COMMENT", postId: open, commentId: comment }).then(s => [s.state, s.body]), ["GONE", "[已删除]"]);
  await assert.rejects(pool.query("select companion_admin.dm_report_resolve($1, 'NONE', '再来一次')", [report.data.id]), /already reviewed/);
  const notice = (await pool.query<{ body: string }>(`select m.body from companion_private.feedback_messages m join companion_private.feedback f on f.id = m.feedback_id
    where f.owner_id = $1 and m.author = 'NOTICE' order by m.created_at desc limit 1`, [B.owner])).rows[0]!.body;
  assert.match(notice, /你举报的私信我们已经看过并做了处理。\n说明：已经提醒对方/);
  const others = thread.filter(m => m.id !== target.id);
  for (const m of others.slice(0, 19)) {
    await pool.query(`insert into companion_private.dm_reports(reporter_id, owner_id, message_id, conversation_id, reported_id, reason, details, message)
      values ($1, $2, $3, $4, $5, 'SPAM', '', '{}')`, [b, B.owner, m.id, ab.id, a]);
  }
  const limited = await call(1, `dms/messages/${others[19]!.id}/report`, "POST", { reason: "SPAM" });
  assert.deepEqual([limited.status, limited.data.code], [429, "REPORT_LIMIT"]);
  passed("a report keeps the message; the console reads it and the 10 around it only with a logged reason; closing it tells the reporter");

  // ---- the export: every conversation, sent and received; a decline is not told ----
  await pool.query("update companion_private.dm_conversations set state = 'DECLINED' where id = $1", [cb.data.conversation.id]);
  const exported = (await call<{ directMessages: ExportedDmConversation[] }>(2, "export")).data.directMessages;
  assert.deepEqual(exported.map(x => [x.with.id, x.state, x.startedByMe]).slice(0, 3), [[a, "OPEN", false], [b, "REQUEST", true], [crowd[0], "REQUEST", true]]);
  assert.deepEqual(exported[0]!.messages.map(m => [m.body, m.mine]), [["互关了，直接聊", false]]);
  assert.deepEqual(exported[1]!.messages.map(m => [m.body, m.mine]), [["你好 B", true], ["你好 C", false], ["太好了", true], ["关注了", true], ["hi", true]],
    "declined by B, it still reads as a request to C");
  passed("the export carries the conversations with what was sent and received");

  // ---- a closed account: its messages stay, from 已注销用户, and nobody writes to it ----
  await pool.query("update public.owners set status = 'DELETED', closed_at = now() where id = $1", [C.owner]);
  const withC = (await box(0, "inbox")).find(x => x.other.id === c)!;
  assert.deepEqual([withC.other.displayName, withC.other.closed, withC.other.avatar, withC.canSend, withC.lastMessage?.body],
    ["已注销用户", true, null, false, "互关了，直接聊"]);
  assert.equal((await call(0, `dms/${withC.id}/messages`, "POST", { body: "还在吗" })).data.code, "DM_UNAVAILABLE");
  assert.equal((await call(2, "dms")).status, 403, "the closed account itself is refused");
  // A suspended account cannot write, nor be written to.
  await pool.query("update public.owners set status = 'SUSPENDED' where id = $1", [B.owner]);
  assert.equal((await call(1, "dms")).status, 403);
  assert.equal((await call(0, `dms/${ab.id}/messages`, "POST", { body: "hi" })).data.code, "DM_UNAVAILABLE");
  await pool.query("update public.owners set status = 'ACTIVE' where id = $1", [B.owner]);
  passed("a closed account shows as 已注销用户 with its messages kept; closed and suspended accounts neither write nor receive");

  // ---- switched off again ----
  await setFeature(false);
  assert.equal((await call(0, `dms/${ab.id}/messages`)).data.code, "DMS_OFF");
  assert.equal((await badges(1)).dmRequests, 0);
  passed("switched off: refused again; nothing is lost");
} finally {
  await setFeature(false);
  await Promise.all(servers.map(server => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()))));
  await pool.end();
}
