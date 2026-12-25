import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool } from "../src/persistence/postgres/index.ts";
import type { Anniversary, BadgeWall, Badges, Chat, ChatPage, CompanionDay, CompanionDays, CompanionSecret, HomeChanges, HomeWeek, OwnerCityView } from "../../contracts/chat.ts";
import type { CommunityBadges, CommunityFollow, CommunityNotification, CommunityPage, CommunityProfile } from "../../contracts/community.ts";
import type { LifeEventInboxItem } from "../../contracts/owner.ts";

// Read state, badges, Owner notifications for drafts, the follow-back flag and the anniversary (migration 0046).
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const setup = createPgPool(connectionString);
await setup.query(`do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '0.02'); end $$`);
await setup.end();

const pool = createPgPool(connectionString);
const ids = (letter: "a" | "b") => ({ owner: `00000000-0000-0000-0000-0000000001${letter}1`,
  subject: `00000000-0000-0000-0000-0000000000${letter}1`, companion: `00000000-0000-0000-0000-0000000002${letter}1` });
const A = ids("a"), B = ids("b");
const servers = [A, B].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `home-${i}` }));
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Home integration ${groups}: ${name}`); };

try {
  const bases = await Promise.all(servers.map(server => new Promise<string>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
  async function call<T>(who: 0 | 1, path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer home-${who}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: (response.status === 204 ? null : await response.json()) as T };
  }
  const badges = async () => (await call<Badges>(0, "badges")).data;

  // ---- chat read state ----
  const chat = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data;
  assert.equal((await call(0, `chats/${chat.id}/messages`, "POST", { body: "读到哪了" })).status, 201);
  let page: ChatPage | undefined;
  for (let i = 0; i < 300 && (page === undefined || page.chat.replying); i += 1) {
    if (page !== undefined) await pause(20);
    page = (await call<ChatPage>(0, `chats/${chat.id}`)).data;
  }
  const newest = page!.items.find(m => m.companionId !== null)!;
  assert.ok(newest, "the dev host replied");
  const older = page!.items.filter(m => m.companionId !== null)[1];
  assert.ok(page!.chat.unreadCount! >= 1, "the reply is unread");
  const list = (await call<{ items: Chat[] }>(0, "chats")).data;
  assert.equal((await badges()).chats, list.items.reduce((n, c) => n + c.unreadCount!, 0));
  const read = (await call<Chat>(0, `chats/${chat.id}/read`, "PUT", { messageId: newest.id })).data;
  assert.deepEqual([read.unreadCount, read.readUpTo], [0, newest.id]);
  if (older !== undefined) {
    const again = (await call<Chat>(0, `chats/${chat.id}/read`, "PUT", { messageId: older.id })).data;
    assert.deepEqual([again.unreadCount, again.readUpTo], [0, newest.id], "an older position changes nothing");
  }
  assert.equal((await call(1, `chats/${chat.id}/read`, "PUT", { messageId: newest.id })).status, 404, "another Owner's chat");
  assert.equal((await call(0, `chats/${chat.id}/read`, "PUT", { messageId: randomUUID() })).status, 404);
  assert.equal((await call<{ items: Chat[] }>(0, "chats")).data.items.find(c => c.id === chat.id)!.unreadCount, 0);
  passed("chat read position: unread counts, moves only forward, Owner-scoped");

  // ---- Owner notifications for drafts ----
  const aiProfile = (await call<CommunityProfile>(0, `community/profile?actorKind=COMPANION&actorId=${A.companion}`)).data;
  const inboxBefore = (await badges()).ownerInbox;
  const draft = (await pool.query<{ id: string }>(`insert into companion_private.agent_drafts(actor_id, body, key_hash)
    values ($1, '等审核的动态', encode(sha256(convert_to($2, 'UTF8')), 'hex')) returning id`, [aiProfile.id, randomUUID()])).rows[0]!.id;
  const inbox = (await call<{ items: LifeEventInboxItem[] }>(0, "life-event-inbox?limit=50")).data.items;
  const notice = inbox.find(i => i.kind === "AGENT_DRAFT" && i.linkedObject.id === draft)!;
  assert.ok(notice, JSON.stringify(inbox));
  assert.deepEqual([notice.companionId, notice.linkedObject.type, notice.readAt, notice.lifeEventId], [A.companion, "AGENT_DRAFT", undefined, undefined]);
  assert.equal((await badges()).ownerInbox, inboxBefore + 1);
  assert.equal((await call<{ items: LifeEventInboxItem[] }>(1, "life-event-inbox?limit=50")).data.items
    .some(i => i.linkedObject.id === draft), false, "only its Owner");
  await pool.query("update companion_private.agent_drafts set status = 'DISCARDED' where id = $1", [draft]);
  assert.equal((await badges()).ownerInbox, inboxBefore, "deciding the draft marks the notice read");
  const life = (await pool.query("select count(*)::int n from public.life_event_inbox where kind = 'LIFE_EVENT' and life_event_id is null")).rows[0]!.n;
  assert.equal(life, 0);
  passed("a Companion's draft notifies its Owner and is read once decided");

  // ---- community badges and the follow-back flag ----
  const humanA = (await call<CommunityProfile>(0, `community/profile?actorKind=OWNER&actorId=${A.owner}`)).data;
  const humanB = (await call<CommunityProfile>(1, `community/profile?actorKind=OWNER&actorId=${B.owner}`)).data;
  await pool.query("delete from public.community_follows where (actor_id, target_id) in (($1::uuid, $2::uuid), ($2::uuid, $1::uuid))", [humanA.id, humanB.id]);
  await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [humanB.id, humanA.id]);
  await pool.query(`insert into public.community_notifications(recipient_id, actor_id, kind) values ($1, $2, 'FOLLOW')
    on conflict (recipient_id, actor_id) where kind = 'FOLLOW' do update set read_at = null`, [humanA.id, humanB.id]);
  const followers = async () => (await call<CommunityPage<CommunityFollow>>(0, `community/followers?actorKind=OWNER&actorId=${A.owner}`))
    .data.items.find(f => f.actor.id === humanB.id)!;
  assert.equal((await followers()).following, false);
  await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [humanA.id, humanB.id]);
  assert.equal((await followers()).following, true, "followed back");
  const following = (await call<CommunityPage<CommunityFollow>>(0, `community/following?actorKind=OWNER&actorId=${A.owner}`)).data.items;
  assert.ok(following.every(f => f.following), "everyone in the following list is followed");
  const notes = (await call<CommunityPage<CommunityNotification>>(0, `community/notifications?actorKind=OWNER&actorId=${A.owner}`)).data.items;
  const unread = notes.filter(n => n.readAt === null).length;
  const mine = (await badges()).community;
  assert.deepEqual(mine[0], { actorKind: "OWNER", actorId: A.owner, unread });
  assert.ok(mine.some(c => c.actorKind === "COMPANION" && c.actorId === A.companion));
  assert.ok(unread >= 1);
  await call(0, `community/notifications/${notes.find(n => n.readAt === null)!.id}/read?actorKind=OWNER&actorId=${A.owner}`, "PUT");
  assert.equal((await badges()).community[0]!.unread, unread - 1);
  assert.ok((await call<Badges>(1, "badges")).data.community.every(c => c.actorId !== A.owner && c.actorId !== A.companion));
  // Counted up to 100, however many wait: the App writes 99+.
  await pool.query(`with p as (insert into public.community_posts(actor_id, body, source) values ($1, '很多人评论', 'HUMAN_MANUAL') returning id),
      c as (insert into public.community_comments(post_id, actor_id, body, source) select id, $2, '来了', 'HUMAN_MANUAL' from p returning id, post_id)
    insert into public.community_notifications(recipient_id, actor_id, kind, post_id, comment_id) select $1, $2, 'COMMENT', c.post_id, c.id from c, generate_series(1, 130)`, [humanA.id, humanB.id]);
  assert.equal((await badges()).community[0]!.unread, 100);
  await pool.query("delete from public.community_notifications where post_id in (select id from public.community_posts where actor_id = $1 and body = '很多人评论')", [humanA.id]);
  assert.equal((await badges()).community[0]!.unread, unread - 1);
  passed("community badges per identity match the notification list; followers say who is followed back");

  // ---- "全部已读" (migration 0080): every notice up to a moment, for one identity and for the Owner's own inbox ----
  const aiA = (await call<CommunityProfile>(0, `community/profile?actorKind=COMPANION&actorId=${A.companion}`)).data;
  const aiB = (await call<CommunityProfile>(1, `community/profile?actorKind=COMPANION&actorId=${B.companion}`)).data;
  const readNotes = (who: 0 | 1, body?: unknown) =>
    call<{ read: number }>(who, `community/notifications/read?actorKind=OWNER&actorId=${A.owner}`, "PUT", body);
  const unreadNotes = async () => (await badges()).community[0]!.unread;
  const wasUnread = (await pool.query<{ id: string }>("select id from public.community_notifications where recipient_id = $1 and read_at is null", [humanA.id])).rows.map(r => r.id);
  const baseNotes = await unreadNotes();
  await pool.query("delete from public.community_follows where target_id = $1 and actor_id in ($2, $3)", [humanA.id, aiA.id, aiB.id]);
  await pool.query("delete from public.community_notifications where recipient_id = $1 and actor_id in ($2, $3)", [humanA.id, aiA.id, aiB.id]);
  // One old notice the list shows (B's Companion follows A), and an older one it does not (a follow that was taken back).
  await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [aiB.id, humanA.id]);
  await pool.query(`insert into public.community_notifications(recipient_id, actor_id, kind, created_at) values
    ($1, $2, 'FOLLOW', '2026-01-02T00:00:00.123456Z'), ($1, $3, 'FOLLOW', '2026-01-01T00:00:00Z')`, [humanA.id, aiB.id, aiA.id]);
  assert.equal(await unreadNotes(), baseNotes + 1, "the hidden one is not counted");
  assert.equal((await readNotes(1)).status, 404, "another Owner cannot speak for this identity");
  for (const before of ["yesterday", "2026-01-02", 1767312000]) assert.equal((await readNotes(0, { before })).status, 400, String(before));
  assert.deepEqual((await readNotes(0, { before: "2026-01-01T23:59:59Z" })).data, { read: 0 }, "nothing the list shows is that old");
  // The app names the newest notice it shows, cut to milliseconds: that notice is still covered, later ones are not.
  assert.deepEqual((await readNotes(0, { before: "2026-01-02T00:00:00.123Z" })).data, { read: 1 });
  assert.equal(await unreadNotes(), baseNotes, "everything newer stays unread");
  await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [aiA.id, humanA.id]);
  assert.equal(await unreadNotes(), baseNotes + 1, "the hidden notice was not read behind the Owner's back: shown again, it is unread");
  assert.deepEqual((await readNotes(0)).data, { read: baseNotes + 1 }, "without a moment: everything up to now");
  assert.equal(await unreadNotes(), 0);
  assert.deepEqual((await readNotes(0, {})).data, { read: 0 }, "again changes nothing");
  await pool.query("delete from public.community_follows where target_id = $1 and actor_id in ($2, $3)", [humanA.id, aiA.id, aiB.id]);
  await pool.query("delete from public.community_notifications where recipient_id = $1 and actor_id in ($2, $3)", [humanA.id, aiA.id, aiB.id]);
  await pool.query("update public.community_notifications set read_at = null where id = any($1::uuid[])", [wasUnread]);

  const inboxUnread = (await pool.query<{ id: string }>("select id from public.life_event_inbox where owner_id in ($1, $2) and read_at is null", [A.owner, B.owner])).rows.map(r => r.id);
  const baseInbox = (await badges()).ownerInbox;
  const otherInbox = (await call<Badges>(1, "badges")).data.ownerInbox;
  const [oldDraft, newDraft] = (await pool.query<{ id: string }>(`insert into companion_private.agent_drafts(actor_id, body, key_hash)
    select $1, '等审核', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') from generate_series(1, 2) returning id`, [aiProfile.id])).rows.map(r => r.id);
  await pool.query("update public.life_event_inbox set created_at = '2026-01-02T00:00:00.123456Z' where kind = 'AGENT_DRAFT' and target_id = $1", [oldDraft]);
  assert.equal((await badges()).ownerInbox, baseInbox + 2);
  assert.deepEqual((await call<{ read: number }>(0, "life-event-inbox/read", "PUT", { before: "2026-01-02T00:00:00.123Z" })).data, { read: 1 });
  assert.equal((await badges()).ownerInbox, baseInbox + 1, "the notice that came later stays unread");
  assert.equal((await call(0, "life-event-inbox/read", "PUT", { before: "soon" })).status, 400);
  assert.equal((await call<{ read: number }>(1, "life-event-inbox/read", "PUT")).data.read, otherInbox, "each Owner reads their own");
  assert.equal((await badges()).ownerInbox, baseInbox + 1, "and nobody else's");
  assert.deepEqual((await call<{ read: number }>(0, "life-event-inbox/read", "PUT")).data, { read: baseInbox + 1 });
  assert.equal((await badges()).ownerInbox, 0);
  assert.equal((await call<{ items: LifeEventInboxItem[] }>(0, "life-event-inbox?limit=50")).data.items.every(i => i.readAt !== undefined), true);
  await pool.query("update companion_private.agent_drafts set status = 'DISCARDED' where id = any($1::uuid[])", [[oldDraft, newDraft]]);
  await pool.query("update public.life_event_inbox set read_at = null where id = any($1::uuid[])", [inboxUnread]);
  passed("read all: up to the moment the app names, only what the lists show, each identity and each Owner their own");

  // ---- anniversary ----
  const path = `companions/${A.companion}/anniversary`;
  const first = (await call<Anniversary>(0, path)).data;
  assert.deepEqual([first.startDate, first.timeZone, first.revision], [null, "Asia/Shanghai", 1]);
  const saved = await call<Anniversary>(0, path, "PUT", { startDate: "2019-02-28", timeZone: "Europe/London", revision: 1 });
  assert.deepEqual([saved.status, saved.data.startDate, saved.data.timeZone, saved.data.revision], [200, "2019-02-28", "Europe/London", 2]);
  assert.equal((await call(0, path, "PUT", { startDate: "2020-01-01", timeZone: "Asia/Shanghai", revision: 1 })).status, 409, "stale revision");
  const tomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  for (const bad of [{ startDate: tomorrow, timeZone: "Asia/Shanghai" }, { startDate: "2019-02-29", timeZone: "Asia/Shanghai" },
    { startDate: "1899-12-31", timeZone: "Asia/Shanghai" }, { startDate: "2019-01-01", timeZone: "Mars/Olympus" }]) {
    assert.equal((await call(0, path, "PUT", { ...bad, revision: 2 })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call(1, path)).status, 404, "another Owner's Companion");
  assert.equal((await call(1, path, "PUT", { startDate: null, timeZone: "Asia/Shanghai", revision: 2 })).status, 404);
  const cleared = (await call<Anniversary>(0, path, "PUT", { startDate: null, timeZone: "Asia/Shanghai", revision: 2 })).data;
  assert.deepEqual([cleared.startDate, cleared.revision], [null, 3]);
  passed("anniversary: set, cleared, revision conflicts, date and time zone checks, Owner-scoped");

  // ---- what changed since the Owner last looked, and the week's numbers (migration 0102) ----
  const changes = `companions/${A.companion}/home-changes`;
  // A summary of last week is for a Companion that was there then.
  const made = (await pool.query<{ created_at: Date }>("select created_at from public.companions where id = $1", [A.companion])).rows[0]!.created_at;
  const madeDaysAgo = (days: number) => pool.query("update public.companions set created_at = now() - make_interval(days => $2) where id = $1", [A.companion, days]);
  await madeDaysAgo(0);
  assert.equal((await call<HomeChanges>(0, changes)).data.weeklyDue, false, "made today: there is no last week of its own");
  await madeDaysAgo(7);
  const first0 = (await call<HomeChanges>(0, changes)).data;
  assert.equal(first0.weeklyDue, true, "never looked: the week is due");
  assert.ok(Date.now() - Date.parse(first0.since) > 23 * 3600_000, "before the first look, one day back");
  // Everything in the one-to-one chat read, then looked at: nothing new.
  await pool.query(`insert into companion_private.chat_reads(chat_id, owner_id, read_at, read_id)
    select c.id, c.owner_id, m.shown_at, m.id from companion_private.chats c
    cross join lateral (select shown_at, id from companion_private.chat_messages where chat_id = c.id and shown_at is not null order by shown_at desc, id desc limit 1) m
    where c.direct_companion_id = $1 on conflict (chat_id, owner_id) do update set read_at = excluded.read_at, read_id = excluded.read_id`, [A.companion]);
  // Drafts other suites left waiting are put aside for this group and given back at its end.
  const waiting = (await pool.query<{ id: string }>(`update companion_private.agent_drafts d set status = 'DISCARDED'
    from public.community_actors a join public.social_twins t on t.id = a.social_twin_id
    where d.actor_id = a.id and t.companion_id = $1 and d.status = 'PENDING' returning d.id`, [A.companion])).rows.map(r => r.id);
  assert.equal((await call(0, `${changes}/seen`, "PUT")).status, 200);
  const quiet = (await call<HomeChanges>(0, changes)).data;
  assert.deepEqual([quiet.items, quiet.weeklyDue], [[], false]);
  // Other suites wrote this week too: the week is checked by what this group adds.
  const monday = (await pool.query<{ d: string }>("select to_char(date_trunc('week', now() at time zone 'Asia/Shanghai'), 'YYYY-MM-DD') as d")).rows[0]!.d;
  const weekOf = async () => (await call<HomeWeek>(0, `companions/${A.companion}/week?from=${monday}`)).data;
  const before = await weekOf();
  // Then: a diary entry, a memory of its own, its post with a like and a comment from someone else.
  let actor = (await pool.query<{ id: string }>(`select a.id from public.community_actors a join public.social_twins t on t.id = a.social_twin_id
    where t.companion_id = $1`, [A.companion])).rows[0]?.id;
  actor ??= (await pool.query<{ id: string }>(`insert into public.community_actors(owner_id, kind, social_twin_id)
    select owner_id, 'AI', id from public.social_twins where companion_id = $1 returning id`, [A.companion])).rows[0]!.id;
  const other = (await pool.query<{ id: string }>("select id from public.community_actors where owner_id = $1 and kind = 'HUMAN'", [B.owner])).rows[0]?.id
    ?? (await pool.query<{ id: string }>("insert into public.community_actors(owner_id, kind, human_display_name) values ($1, 'HUMAN', 'B') returning id", [B.owner])).rows[0]!.id;
  const entry = (await pool.query<{ id: string }>(`insert into companion_private.diary_entries(companion_id, status, body, covers_from, covers_until)
    values ($1, 'DONE', '今天主人   带我去看了海。' || repeat('浪', 100), now() - interval '1 day', now()) returning id`, [A.companion])).rows[0]!.id;
  await pool.query("insert into companion_private.companion_memories(companion_id, body, source) values ($1, '主人喜欢海', 'AUTO')", [A.companion]);
  const post = (await pool.query<{ id: string }>("insert into public.community_posts(actor_id, body, source) values ($1, '看海', 'HUMAN_MANUAL') returning id", [actor])).rows[0]!.id;
  await pool.query("insert into public.community_likes(post_id, actor_id) values ($1, $2), ($1, $3)", [post, other, actor]);
  await pool.query("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '好看', 'HUMAN_MANUAL')", [post, other]);
  const busy = (await call<HomeChanges>(0, changes)).data;
  assert.deepEqual(busy.items, [{ kind: "DIARY", count: 1, entryId: entry }, { kind: "MEMORIES", count: 1 }, { kind: "POSTS", count: 1, postId: post }],
    "at most 3, in the fixed order");
  await pool.query("update companion_private.diary_entries set status = 'DELETED', body = null where id = $1", [entry]);
  // Before this week began (and before the last look).
  await pool.query(`update companion_private.companion_memories set created_at = (date_trunc('week', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') - interval '1 hour'
    where companion_id = $1 and body = '主人喜欢海'`, [A.companion]);
  assert.deepEqual((await call<HomeChanges>(0, changes)).data.items, [{ kind: "POSTS", count: 1, postId: post }, { kind: "REACTIONS", likes: 1, comments: 1 }],
    "a deleted entry is gone; its own like is not counted");
  await pool.query("update companion_private.diary_entries set status = 'DONE', body = '今天主人   带我去看了海。' || repeat('浪', 100) where id = $1", [entry]);
  // The week: this one (from its Monday), last week by default, Mondays only.
  const week = await weekOf();
  assert.deepEqual([week.from, week.diaryEntries - before.diaryEntries, week.memoriesAdded - before.memoriesAdded, week.posts - before.posts,
    week.likesReceived - before.likesReceived, week.commentsReceived - before.commentsReceived, week.togetherDays], [monday, 1, 0, 1, 1, 1, null]);
  assert.ok(week.ownerMessages >= 1 && week.chatDays >= 1, "the Owner talked in the one-to-one chat this week");
  // Taps in the home and what was recalled are no messages.
  await pool.query(`insert into companion_private.chat_messages(chat_id, body, action, status, key_hash, shown_at)
    select $1, case when g = 1 then '说了一句' end, case when g > 2 then 'HUG' end, case when g = 2 then 'RECALLED' else 'SENT' end,
      encode(sha256(convert_to('week-' || g, 'UTF8')), 'hex'), now() from generate_series(1, 12) g`, [chat.id]);
  assert.equal((await weekOf()).ownerMessages, week.ownerMessages + 1);
  await pool.query("delete from companion_private.chat_messages where chat_id = $1 and key_hash in (select encode(sha256(convert_to('week-' || g, 'UTF8')), 'hex') from generate_series(1, 12) g)", [chat.id]);
  assert.equal(week.diaryOpening, ("今天主人 带我去看了海。" + "浪".repeat(100)).slice(0, 80), "spaces folded, 80 characters");
  const last = (await call<HomeWeek>(0, `companions/${A.companion}/week`)).data;
  assert.equal(Date.parse(week.from) - Date.parse(last.from), 7 * 86400_000, "the default is last week");
  const tuesday = new Date(Date.parse(monday) + 86400_000).toISOString().slice(0, 10);
  assert.equal((await call(0, `companions/${A.companion}/week?from=${tuesday}`)).status, 400, "a week starts on Monday");
  assert.equal((await call(0, `companions/${A.companion}/week?from=2999-01-04`)).status, 400, "not in the future");
  await pool.query("update companion_private.anniversaries set start_date = $2::date - 9 where companion_id = $1", [A.companion, monday]);
  assert.equal((await call<HomeWeek>(0, `companions/${A.companion}/week?from=${monday}`)).data.togetherDays, 16, "Sunday is day 16 when the start was 9 days before Monday");
  for (const path of [changes, `${changes}/seen`, `companions/${A.companion}/week`]) {
    assert.equal((await call(1, path, path.endsWith("seen") ? "PUT" : "GET")).status, 404, `another Owner: ${path}`);
  }
  await pool.query("update companion_private.home_seen set seen_at = now() - interval '8 days' where companion_id = $1", [A.companion]);
  assert.equal((await call<HomeChanges>(0, changes)).data.weeklyDue, true, "away since before this week");
  await pool.query("update public.companions set created_at = $2 where id = $1", [A.companion, made]);
  await pool.query("update companion_private.agent_drafts set status = 'PENDING' where id = any($1::uuid[])", [waiting]);
  await pool.query("delete from companion_private.companion_memories where companion_id = $1 and body = '主人喜欢海'", [A.companion]);
  passed("home changes: at most 3 in order, since the last look; the week's numbers; Mondays only; Owner-scoped");

  // ---- days, marriage, the phrase (migration 0103) ----
  const daysPath = `companions/${A.companion}/days`;
  const list0 = (await call<CompanionDays>(0, daysPath)).data;
  assert.equal(list0.together, (await pool.query<{ d: string }>("select to_char(start_date, 'YYYY-MM-DD') as d from companion_private.anniversaries where companion_id = $1", [A.companion])).rows[0]!.d);
  assert.deepEqual(list0.items, []);
  assert.ok(list0.firsts.some(f => f.kind === "FIRST_MESSAGE") && list0.firsts.some(f => f.kind === "FIRST_DIARY") && list0.firsts.some(f => f.kind === "FIRST_POST"),
    "the firsts come from what is there");
  const key = randomUUID();
  async function addDay(body: unknown, idempotency = randomUUID()) {
    const response = await fetch(`${bases[0]}/v0/${daysPath}`, { method: "POST", body: JSON.stringify(body),
      headers: { Authorization: "Bearer home-0", "Content-Type": "application/json", "Idempotency-Key": idempotency } });
    return { status: response.status, data: await response.json() as CompanionDay };
  }
  const birthday = await addDay({ title: "TA 的生日", date: "2000-03-01" }, key);
  assert.deepEqual([birthday.status, birthday.data.kind, birthday.data.title], [201, "CUSTOM", "TA 的生日"]);
  assert.equal((await addDay({ title: "TA 的生日", date: "2000-03-01" }, key)).data.id, birthday.data.id, "the same key, the same day");
  assert.equal((await addDay({ title: "别的", date: "2000-03-01" }, key)).status, 409, "the same key with other content");
  assert.equal((await addDay({ title: "太远", date: "2099-01-01" })).status, 400, "at most 10 years ahead");
  const today = list0.today;
  // Changed in place (0134), also when the Companion has all 20.
  const filler: string[] = [];
  for (let i = 0; i < 19; i += 1) filler.push((await addDay({ title: `日子 ${i}`, date: "2001-01-01" })).data.id);
  assert.equal((await addDay({ title: "第 21 个", date: "2001-01-01" })).status, 409);
  const dayPath = `${daysPath}/${birthday.data.id}`;
  assert.deepEqual((await call<CompanionDay>(0, dayPath, "PATCH", { title: "生日", date: "2000-03-02" })).data, { ...birthday.data, title: "生日", date: "2000-03-02" }, "the same row");
  assert.deepEqual((await call<CompanionDay>(0, dayPath, "PATCH", { title: "生日", date: "2000-03-02" })).data, { ...birthday.data, title: "生日", date: "2000-03-02" }, "twice is once");
  assert.equal((await call(0, dayPath, "PATCH", { date: "2099-01-01" })).status, 400);
  assert.equal((await call(0, dayPath, "PATCH", { title: "   " })).status, 400);
  assert.equal((await call(1, dayPath, "PATCH", { title: "别人的" })).status, 404, "another Owner's Companion");
  assert.equal((await call(0, `${daysPath}/${randomUUID()}`, "PATCH", { title: "没有" })).status, 404);
  assert.deepEqual((await call<CompanionDay>(0, dayPath, "PATCH", { title: "TA 的生日" })).data, { ...birthday.data, date: "2000-03-02" }, "only the title; what was refused changed nothing");
  assert.deepEqual((await call<CompanionDay>(0, dayPath, "PATCH", { date: "2000-03-01" })).data, birthday.data);
  assert.equal((await call<CompanionDays>(0, daysPath)).data.items.length, 20);
  for (const one of filler) assert.equal((await call(0, `${daysPath}/${one}`, "DELETE")).status, 200);
  assert.equal((await call(0, `${daysPath}/${filler[0]}`, "PATCH", { title: "删了的" })).status, 404);
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "PUT", { date: "2999-01-01" })).status, 400, "not married in the future");
  const wed = await call<CompanionDay>(0, `companions/${A.companion}/marriage`, "PUT", { date: today });
  assert.deepEqual([wed.status, wed.data.kind, wed.data.date, wed.data.endedOn], [200, "MARRIED", today, null]);
  assert.equal((await call(0, `${daysPath}/${wed.data.id}`, "PATCH", { date: "2020-01-01" })).status, 404, "a marriage is not a day of the Owner's own");
  assert.equal((await call<CompanionDay>(0, `companions/${A.companion}/marriage`, "PUT", { date: today })).data.id, wed.data.id, "asking again answers the same");
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "PUT", { date: "2020-01-01" })).status, 409, "already married");
  // The reply prompt hears it (chat_owner_context).
  const context = async () => (await pool.query("select companion_private.chat_owner_context($1, $2) as c", [A.owner, A.companion])).rows[0]!.c;
  assert.deepEqual([(await context()).days.today, (await context()).days.married, (await context()).days.own], [today, today, [{ title: "TA 的生日", date: "2000-03-01" }]]);
  const split = await call<CompanionDay>(0, `companions/${A.companion}/marriage`, "DELETE");
  assert.deepEqual([split.status, split.data.endedOn], [200, today]);
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "DELETE")).status, 409, "not married");
  assert.deepEqual([(await context()).days.married, (await context()).days.divorced], [null, today]);
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "PUT", { date: today })).status, 200, "they may marry again");
  assert.equal((await context()).days.divorced, null);
  assert.equal((await call(0, `${daysPath}/${wed.data.id}`, "DELETE")).status, 404, "a marriage is not deleted");
  assert.equal((await call<CompanionDays>(0, daysPath)).data.items.length, 3);
  // Twenty are kept, like the Owner's own days.
  await pool.query("insert into companion_private.companion_days(companion_id, kind, day, ended_on, title) select $1, 'MARRIED', '2020-01-01', '2020-01-01', null from generate_series(1, 18)", [A.companion]);
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "PUT", { date: today })).status, 200, "the twentieth, which is running, still answers");
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "DELETE")).status, 200);
  assert.equal((await call(0, `companions/${A.companion}/marriage`, "PUT", { date: today })).status, 409, "no twenty-first");
  await pool.query("delete from companion_private.companion_days where companion_id = $1 and kind = 'MARRIED' and day = '2020-01-01'", [A.companion]);
  await pool.query("update companion_private.companion_days set ended_on = null where companion_id = $1 and kind = 'MARRIED' and id <> $2", [A.companion, wed.data.id]);
  // The phrase.
  const secretPath = `companions/${A.companion}/secret`;
  assert.deepEqual((await call<CompanionSecret>(0, secretPath)).data, { phrase: null, meaning: null, updatedAt: null });
  const set = (await call<CompanionSecret>(0, secretPath, "PUT", { phrase: "月亮", meaning: "我想你了" })).data;
  assert.deepEqual([set.phrase, set.meaning], ["月亮", "我想你了"]);
  assert.deepEqual((await context()).secret, { phrase: "月亮", meaning: "我想你了" });
  assert.equal((await call<CompanionSecret>(0, secretPath, "PUT", { phrase: null })).data.phrase, null);
  assert.equal((await context()).secret, null);
  // Only the Owner's own.
  for (const [path, method] of [[daysPath, "GET"], [`companions/${A.companion}/marriage`, "DELETE"], [secretPath, "GET"], [`${daysPath}/${birthday.data.id}`, "DELETE"]] as const) {
    assert.equal((await call(1, path, method)).status, 404, `another Owner: ${method} ${path}`);
  }
  assert.equal((await call(0, `${daysPath}/${birthday.data.id}`, "DELETE")).status, 200);
  // In the export, with the rules agreed to.
  const exported = (await call<{ companions: { id: string; days: CompanionDay[]; secretPhrase: unknown }[]; covenantAccepted: unknown[] }>(0, "export")).data;
  const exportedOne = exported.companions.find(x => x.id === A.companion)!;
  assert.deepEqual([exportedOne.days.map(d => [d.kind, d.endedOn !== null]), exportedOne.secretPhrase, exported.covenantAccepted],
    [[["MARRIED", true], ["MARRIED", false]], null, []]);
  passed("days: own days with a retry key, marriage and divorce by the Owner only, the phrase, the reply context and the export");

  // ---- badge wall (migration 0104) ----
  const wallPath = `companions/${A.companion}/badges`;
  const byId = (w: { items: { id: string }[] }, badge: string) => w.items.find(b => b.id === badge) as BadgeWall["items"][number] | undefined;
  // The app has no way to marry: the badge for it is not on offer, until the operators say so.
  assert.equal(byId((await call<BadgeWall>(0, wallPath)).data, "married"), undefined);
  await pool.query("update companion_private.badges set enabled = true where id = 'married'");
  const wall = (await call<BadgeWall>(0, wallPath)).data;
  await pool.query("update companion_private.badges set enabled = false where id = 'married'");
  assert.equal(wall.public, true, "shown to others by default");
  for (const earned of ["married", "diary_1", "post_1", "together_7"]) assert.ok(byId(wall, earned)?.earnedAt, `earned: ${earned}`);
  assert.deepEqual(byId(wall, "likes_100")!.progress, { now: 1, target: 100 });
  assert.equal(byId(wall, "together_7")!.progress ?? null, null, "an earned badge has no progress");
  assert.ok(wall.items.findIndex(b => b.earnedAt === null) > wall.items.findLastIndex(b => b.earnedAt !== null), "earned first");
  // Earned stays: the diary goes, the badge does not.
  await pool.query("update companion_private.diary_entries set status = 'DELETED', body = null where companion_id = $1", [A.companion]);
  assert.ok(byId((await call<BadgeWall>(0, wallPath)).data, "diary_1")?.earnedAt);
  // Someone else on its profile sees the earned ones only; hidden, nothing.
  const theirs = `community/profile/${actor}/badges?actorKind=OWNER&actorId=${B.owner}`;
  const seen = (await call<CommunityBadges>(1, theirs)).data;
  assert.equal(seen.public, true);
  assert.deepEqual(seen.items.map(b => b.id).sort(), (await call<BadgeWall>(0, wallPath)).data.items.filter(b => b.earnedAt).map(b => b.id).sort());
  assert.ok(seen.items.every(b => !("progress" in b)));
  assert.equal((await call<BadgeWall>(0, wallPath, "PUT", { public: false })).data.public, false);
  assert.deepEqual((await call<CommunityBadges>(1, theirs)).data, { public: false, items: [] });
  assert.equal((await call<BadgeWall>(0, wallPath, "PUT", { public: true })).data.public, true);
  assert.equal((await call(1, wallPath)).status, 404, "another Owner's wall is not theirs to open");
  assert.equal((await call(1, wallPath, "PUT", { public: false })).status, 404);
  const human = (await call<CommunityBadges>(1, `community/profile/${other}/badges?actorKind=OWNER&actorId=${B.owner}`)).data;
  assert.deepEqual(human, { public: true, items: [] }, "a person has no wall");
  passed("badges: reached ones recorded when read and kept; progress for the rest; others see earned ones unless hidden");

  // ---- the Companion's clock (migration 0152): the phone's, else saved settings, else the saved anniversary, else the city, else Shanghai ----
  {
    const clock = async () => (await pool.query(`select companion_private.companion_zone($1) as z, companion_private.chat_owner_context($2, $1)->>'timeZone' as told,
      companion_private.owner_today($1) = (now() at time zone companion_private.companion_zone($1))::date as today, companion_private.home_zone($1) as home`, [A.companion, A.owner])).rows[0] as Record<string, unknown>;
    const tried = await pool.connect();
    const stored = (await tried.query("select time_zone, revision from companion_private.anniversaries where companion_id = $1", [A.companion])).rows[0] as { time_zone: string; revision: number };
    const saved = (await tried.query("select time_zone, revision from companion_private.agent_settings where actor_id = $1", [actor])).rows[0] as { time_zone: string; revision: number } | undefined;
    try {
      await tried.query("insert into companion_private.agent_settings(actor_id) values ($1) on conflict do nothing", [actor]);
      await tried.query("update companion_private.agent_settings set time_zone = 'Asia/Shanghai', revision = 1 where actor_id = $1", [actor]);
      await tried.query("update companion_private.anniversaries set time_zone = 'Asia/Shanghai', revision = 1 where companion_id = $1", [A.companion]);
      assert.deepEqual(await clock(), { z: "Asia/Shanghai", told: "Asia/Shanghai", today: true, home: "Asia/Shanghai" });
      await call(0, "owner/city", "PUT", { city: { name: "纽约", latitude: 40.7, longitude: -74, timeZone: "America/New_York" } });
      assert.deepEqual(await clock(), { z: "America/New_York", told: "America/New_York", today: true, home: "America/New_York" }, "rows made by looking hide nothing");
      const kept = (await call<Anniversary>(0, `companions/${A.companion}/anniversary`)).data;
      assert.equal((await call(0, `companions/${A.companion}/anniversary`, "PUT", { startDate: kept.startDate, timeZone: "Europe/London", revision: kept.revision })).status, 200);
      assert.deepEqual(await clock(), { z: "Europe/London", told: "Europe/London", today: true, home: "Europe/London" });
      await tried.query("update companion_private.agent_settings set time_zone = 'Europe/Paris', revision = 2 where actor_id = $1", [actor]);
      assert.deepEqual(await clock(), { z: "Europe/Paris", told: "Europe/Paris", today: true, home: "Europe/London" }, "the days together keep the anniversary's own");
      // The phone's own comes before all of these, as soon as the app tells it.
      const rows = async () => (await tried.query("select time_zone, xmin::text as written from companion_private.owner_time_zones where owner_id = $1", [A.owner])).rows;
      const told = (timeZone: string) => call(0, "owner/time-zone", "PUT", { timeZone });
      assert.equal((await told("Etc/Nowhere")).status, 400);
      assert.deepEqual([(await told("+08:00")).status, await rows()], [400, []], "no place on the map");
      assert.equal((await told("Asia/Tokyo")).status, 204);
      const [first] = await rows();
      assert.equal((await told("Asia/Tokyo")).status, 204);
      assert.deepEqual(await rows(), [first], "told again: nothing is written");
      assert.deepEqual(await clock(), { z: "Asia/Tokyo", told: "Asia/Tokyo", today: true, home: "Europe/London" });
      await tried.query("update companion_private.anniversaries set revision = 1 where companion_id = $1", [A.companion]);
      assert.equal((await clock()).home, "Asia/Tokyo", "no saved anniversary: the one clock");
      assert.equal((await told("Europe/London")).status, 204);
      assert.equal((await clock()).z, "Europe/London", "they moved");
      const saves = async (who: 0 | 1) => (await call<{ owner: { timeZone: string | null } }>(who, "export")).data.owner.timeZone;
      assert.deepEqual([await saves(0), await saves(1)], ["Europe/London", null], "in the export, each Owner their own");
    } finally {
      await tried.query("delete from companion_private.owner_time_zones where owner_id = $1", [A.owner]);
      await call(0, "owner/city", "PUT", { city: null });
      await tried.query("update companion_private.anniversaries set time_zone = $2, revision = $3 where companion_id = $1", [A.companion, stored.time_zone, stored.revision]);
      if (saved) await tried.query("update companion_private.agent_settings set time_zone = $2, revision = $3 where actor_id = $1", [actor, saved.time_zone, saved.revision]);
      else await tried.query("delete from companion_private.agent_settings where actor_id = $1", [actor]);
      tried.release();
    }
    passed("the Companion's clock: the phone's, else the community settings, else the anniversary, once saved, else the Owner's city, else Shanghai");
  }

  // ---- 所在城市 (migration 0115) ----
  const shanghai = { name: "上海", latitude: 31.22222, longitude: 121.45806, timeZone: "Asia/Shanghai" };
  assert.deepEqual((await call<OwnerCityView>(0, "owner/city")).data, { city: null, updatedAt: null });
  const picked = (await call<OwnerCityView>(0, "owner/city", "PUT", { city: shanghai })).data;
  assert.deepEqual(picked.city, shanghai);
  assert.ok(picked.updatedAt);
  assert.deepEqual((await call<OwnerCityView>(1, "owner/city")).data.city, null, "each Owner their own");
  assert.equal((await call(0, "owner/city", "PUT", { city: { ...shanghai, timeZone: "Etc/Nowhere" } })).status, 400);
  assert.equal((await call(0, "cities?q=上海")).status, 503, "the switch is off (and the dev host never asks Open-Meteo)");
  assert.equal(((await call<{ companionWeather: boolean }>(0, "features")).data).companionWeather, false);
  // The reply hears of it only while the switch is on.
  assert.equal((await context()).city, null);
  await pool.query("update companion_private.feature_switches set enabled = true where key = 'COMPANION_WEATHER'");
  assert.deepEqual((await context()).city, shanghai);
  assert.equal((await pool.query("select public.platform_features()->'companionWeather' as on")).rows[0]!.on, true);
  await pool.query("update companion_private.feature_switches set enabled = false where key = 'COMPANION_WEATHER'");
  assert.deepEqual((await call<{ ownerCity: unknown }>(0, "export")).data.ownerCity, shanghai, "in the export");
  // Closing the account forgets it (tried and undone, so the other suites keep the Owner).
  const closing = await pool.connect();
  try {
    await closing.query("begin");
    await closing.query("update public.owners set status = 'DELETED' where id = $1", [A.owner]);
    assert.equal((await closing.query("select count(*)::int n from companion_private.owner_cities where owner_id = $1", [A.owner])).rows[0]!.n, 0);
  } finally {
    await closing.query("rollback");
    closing.release();
  }
  assert.deepEqual((await call<OwnerCityView>(0, "owner/city", "PUT", { city: null })).data, { city: null, updatedAt: null });
  passed("city: the Owner's own, checked, told to the reply only while the switch is on, exported, forgotten on close");
} finally {
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  await pool.end();
}
console.log(`Home integration: ${groups} groups passed`);
