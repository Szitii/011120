/**
 * Admin console, database part: what an operator can and cannot do.
 * Operators here are two real database logins that are members of companion_admin, so the
 * suite connects exactly the way the console will.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { request as httpRequest, type Server } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import pg from "pg";
import { ADMIN_POOL, PgAdminDb, type AdminFunction, type Setting } from "../src/admin/db.ts";
import { createAdminServer } from "../src/admin/server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresCommunityAdapter } from "../src/community/postgres.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { KeyBox, sealModelKey } from "../src/chat/key-box.ts";
import { ModelKeys, postgresModelKeys } from "../src/chat/model-keys.ts";
import { ChatCatalog } from "../src/chat/models.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", companion: "00000000-0000-0000-0000-0000000002b1" };
const LOGINS = ["admin_test_one", "admin_test_two"] as const;
const PASSWORD = "admin-test-only";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const times = (items: Json[]) => items.map(item => Date.parse(item.createdAt));
const ascending = (values: number[]) => values.every((value, i) => i === 0 || values[i - 1]! <= value);
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Admin integration ${groups}: ${name}`); };

for (const login of LOGINS) {
  await pool.query(`do $$ begin create role ${login} login password '${PASSWORD}' in role companion_admin;
    exception when duplicate_object then null; end $$`);
}
const loginUrl = (login: string) => {
  const url = new URL(connectionString);
  url.username = login; url.password = PASSWORD;
  return url.toString();
};
const operators = await Promise.all(LOGINS.map(async login => {
  const client = new pg.Client({ connectionString: loginUrl(login) });
  await client.connect();
  return client;
}));
let consoleServer: Server | undefined;
const consolePool = new pg.Pool({ ...ADMIN_POOL, connectionString: loginUrl("admin_test_one") });
const [one, two] = operators as [pg.Client, pg.Client];
/** Calls one console function as an operator and returns its JSON. */
const admin = async (who: pg.Client, fn: string, ...args: unknown[]): Promise<Json> =>
  (await who.query(`select companion_admin.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0]!.r;

/** A fresh Owner with a human community account. */
async function person(name: string) {
  const subject = randomUUID(), owner = randomUUID(), actor = randomUUID();
  const email = `${name.toLowerCase()}-${subject.slice(0, 8)}@admin-fixture.test`;
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, email]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, $3)", [owner, subject, name]);
  await pool.query("insert into public.community_actors(id, owner_id, kind) values ($1, $2, 'HUMAN')", [actor, owner]);
  return { subject, owner, actor, email };
}
const insertId = async (sql: string, values: unknown[]) => (await pool.query<{ id: string }>(`${sql} returning id`, values)).rows[0]!.id;
const post = (actor: string, body: string) =>
  insertId("insert into public.community_posts(actor_id, body, source) values ($1, $2, 'HUMAN_MANUAL')", [actor, body]);
const report = (by: string, targetActor: string, type: string, target: string, body: string | null) =>
  insertId(`insert into companion_private.community_reports(actor_id, target_actor_id, target_type, target_id, reason, details, evidence)
    values ($1, $2, $3, $4, 'HARASSMENT', 'Admin fixture report', $5)`, [by, targetActor, type, target, JSON.stringify(body === null ? {} : { body })]);
const reportRow = async (id: string) =>
  (await pool.query("select status, resolution, review_note, reviewed_by from companion_private.community_reports where id = $1", [id])).rows[0]!;

// Owner A looks at the community the way the app does.
const viewer = new PgOwnerExecutor(pool, A.subject);
const reads = (resource: string, target: string) =>
  viewer.query("select public.community_read('OWNER', $1, $2, $3) as page", [A.owner, resource, target])
    .then(() => true, error => { if (code("P0001")(error)) return false; throw error; });
const seesPost = (id: string) => reads("detail", id);
const seesProfile = (actor: string) => reads("profile", actor);
const postBody = async (id: string) => (await pool.query("select body from public.community_posts where id = $1", [id])).rows[0]!.body as string;

const chatId = randomUUID(), consoleChat = randomUUID();
const twinB = (await pool.query<{ id: string }>("select id from public.social_twins where companion_id = $1", [B.companion])).rows[0]!.id;
const quotaBefore = (await admin(one, "models")).quota as { dailyCalls: number; dailyCostMinor: number };

try {
  // ---- who can reach what ----
  for (const sql of [
    "select * from companion_private.chat_messages", "select * from companion_private.chats",
    "select * from companion_private.admin_log", "select * from companion_private.community_reports",
    "select * from public.owners", "select * from public.community_posts", "select * from auth.users",
    "select public.chat_list()", "select public.claim_owner()",
    "select companion_private.admin_note('FORGED', 'X', 'x', null, 'forged')",
    "insert into companion_private.admin_log(action, target_type, target_id, reason) values ('FORGED', 'X', 'x', 'forged')",
    "set role companion_api", "set role authenticated",
  ]) {
    await assert.rejects(one.query(sql), code("42501"), sql);
  }
  const asApi = new PgOwnerExecutor(pool, A.subject);
  await assert.rejects(asApi.query("select companion_admin.report_page('SUBMITTED')", []), code("42501"));
  await assert.rejects(asApi.query("select companion_admin.chat_read($1, 'curious')", [chatId]), code("42501"));
  const plain = await pool.connect();
  try {
    await plain.query("begin"); await plain.query("set local role authenticated");
    await assert.rejects(plain.query("select companion_admin.owner_suspend($1, true, 'self-service')", [B.owner]), code("42501"));
  } finally { await plain.query("rollback"); plain.release(); }
  passed("operators reach the console functions and nothing else; app users and the API server reach none of them");

  // ---- reports ----
  const reporter = await person("Reporter"), reporterTwo = await person("ReporterTwo"), target = await person("Target");
  const first = await post(target.actor, "Admin fixture post one");
  const second = await post(target.actor, "Admin fixture post two");
  const comment = await insertId(`insert into public.community_comments(post_id, actor_id, body, source)
    values ($1, $2, 'Admin fixture comment', 'HUMAN_MANUAL')`, [second, target.actor]);
  await pool.query("insert into public.community_actors(owner_id, kind, social_twin_id) values ($1, 'AI', $2) on conflict do nothing", [B.owner, twinB]);
  const aiB = (await pool.query<{ id: string }>("select id from public.community_actors where social_twin_id = $1", [twinB])).rows[0]!.id;
  const onPost = await report(reporter.actor, target.actor, "POST", first, "Admin fixture post one");
  const onPostToo = await report(reporterTwo.actor, target.actor, "POST", first, "Admin fixture post one");
  const onComment = await report(reporter.actor, target.actor, "COMMENT", comment, "Admin fixture comment");
  const onCompanion = await report(reporter.actor, aiB, "ACTOR", aiB, null);
  const onPerson = await report(reporter.actor, target.actor, "ACTOR", target.actor, null);

  const queue = await admin(one, "report_page", "SUBMITTED");
  assert.ok(queue.pending >= 5);
  const queued = queue.items.find((r: Json) => r.id === onPost);
  assert.deepEqual([queued.status, queued.reason, queued.details, queued.targetType, queued.evidence.body, queued.live, queued.others],
    ["SUBMITTED", "HARASSMENT", "Admin fixture report", "POST", "Admin fixture post one", true, 1]);
  assert.deepEqual([queued.reporter.ownerId, queued.reporter.displayName, queued.target.ownerId, queued.target.ownerStatus, queued.target.kind],
    [reporter.owner, "Reporter", target.owner, "ACTIVE", "HUMAN"]);
  const queuedCompanion = queue.items.find((r: Json) => r.id === onCompanion);
  assert.deepEqual([queuedCompanion.target.twinId, queuedCompanion.target.twinStatus, queuedCompanion.live], [twinB, "ACTIVE", null]);
  assert.ok(ascending(times(queue.items)), "oldest first");

  // No reason: nothing happens at all.
  await assert.rejects(admin(one, "report_resolve", onPost, "REMOVED", "   "), code("22023"));
  await assert.rejects(admin(one, "report_resolve", onPost, "REMOVED", null), code("22023"));
  await assert.rejects(admin(one, "report_resolve", onPost, "REMOVED", "x".repeat(501)), code("22023"));
  await assert.rejects(admin(one, "report_resolve", onPost, "BANISHED", "wrong word"), code("22023"));
  await assert.rejects(admin(one, "report_resolve", randomUUID(), "NONE", "no such report"), code("P0001"));
  assert.equal(await seesPost(first), true);
  assert.equal((await reportRow(onPost)).status, "SUBMITTED");

  assert.equal(await seesPost(first), true);
  assert.deepEqual(await admin(one, "report_resolve", onPost, "REMOVED", " Harassment, see report "), { closed: 2 });
  assert.equal(await seesPost(first), false);
  assert.equal(await postBody(first), "[已被管理员移除]");
  for (const id of [onPost, onPostToo]) {
    assert.deepEqual(await reportRow(id), { status: "REVIEWED", resolution: "REMOVED", review_note: "Harassment, see report", reviewed_by: "admin_test_one" });
  }
  await assert.rejects(admin(two, "report_resolve", onPostToo, "NONE", "late"), (error: unknown) =>
    code("55000")(error) && /admin_test_one/.test((error as Error).message));

  // Two operators act on the same report at once: one wins, the other is told so.
  const race = await Promise.allSettled([one, two].map(who => admin(who, "report_resolve", onComment, "REMOVED", "Racing")));
  assert.deepEqual(race.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.ok(code("55000")((race.find(r => r.status === "rejected") as PromiseRejectedResult).reason));
  assert.equal((await pool.query("select count(*)::int as n from companion_private.admin_log where action = 'REMOVE_COMMENT' and target_id = $1", [comment])).rows[0]!.n, 1);
  passed("the queue shows the evidence; resolving needs a reason, closes every report about the same thing and happens once");

  // ---- suspending a Companion's community identity, and lifting it ----
  assert.equal(await seesProfile(aiB), true);
  await assert.rejects(admin(one, "report_resolve", onCompanion, "REMOVED", "nothing to remove"), code("22023"));
  await assert.rejects(admin(one, "report_resolve", onPerson, "TWIN_SUSPENDED", "not a Companion"), code("22023"));
  assert.deepEqual(await admin(two, "report_resolve", onCompanion, "TWIN_SUSPENDED", "Spam from this Companion"), { closed: 1 });
  assert.equal(await seesProfile(aiB), false);
  await assert.rejects(admin(one, "twin_suspend", twinB, true, "again"), code("55000"));
  await assert.rejects(admin(one, "twin_suspend", randomUUID(), true, "no such twin"), code("P0001"));
  assert.deepEqual(await admin(one, "twin_suspend", twinB, false, "Appeal accepted"), { status: "ACTIVE" });
  assert.equal(await seesProfile(aiB), true);
  await assert.rejects(admin(one, "twin_suspend", twinB, false, "again"), code("55000"));
  // A twin that was LIMITED before the suspension goes back to LIMITED.
  await pool.query("update public.social_twins set status = 'LIMITED' where id = $1", [twinB]);
  await admin(one, "twin_suspend", twinB, true, "Limited twin suspended");
  assert.deepEqual(await admin(one, "twin_suspend", twinB, false, "Lifted"), { status: "LIMITED" });
  await pool.query("update public.social_twins set status = 'ACTIVE' where id = $1", [twinB]);
  passed("a suspended Companion disappears from the community and comes back as it was");

  // ---- suspending an Owner, and lifting it ----
  const asTarget = new PgOwnerExecutor(pool, target.subject);
  const claim = async () => (await asTarget.query<{ id: string | null }>("select public.claim_owner() as id", [])).rows[0]!.id;
  assert.equal(await seesPost(second), true);
  assert.equal(await claim(), target.owner);
  assert.deepEqual(await admin(one, "report_resolve", onPerson, "OWNER_SUSPENDED", "Repeated harassment"), { closed: 1 });
  assert.equal(await seesPost(second), false);
  assert.equal(await seesProfile(target.actor), false);
  assert.equal(await claim(), null, "the API server refuses every request of a suspended Owner");
  await assert.rejects(asTarget.query("select public.community_read('OWNER', $1, 'feed')", [target.owner]), code("42501"));
  await assert.rejects(admin(two, "owner_suspend", target.owner, true, "again"), code("55000"));
  await assert.rejects(admin(two, "owner_suspend", target.owner, null, "neither"), code("22023"));
  assert.deepEqual(await admin(two, "owner_suspend", target.owner, false, "Suspension served"), { status: "ACTIVE" });
  assert.equal(await seesPost(second), true);
  assert.equal(await claim(), target.owner);
  await assert.rejects(admin(two, "owner_suspend", target.owner, false, "again"), code("55000"));
  await assert.rejects(admin(two, "owner_suspend", randomUUID(), true, "no such owner"), code("P0001"));
  const reviewed = await admin(one, "report_page", "REVIEWED");
  assert.deepEqual([reviewed.items[0].id, reviewed.items[0].resolution, reviewed.items[0].note, reviewed.items[0].reviewedBy],
    [onPerson, "OWNER_SUSPENDED", "Repeated harassment", "admin_test_one"], "reviewed reports come newest first");
  assert.ok([onPost, onPostToo, onComment, onCompanion].every(id => reviewed.items.some((r: Json) => r.id === id)));
  passed("a suspended Owner is refused and hidden at once, and is back at once when the suspension is lifted");

  {
  // ---- #140: what an operator does reaches the person, who can answer it (appeal), even suspended ----
  const punished = await person("Notice");
  const appOf = new PostgresChatAdapter(new PgOwnerExecutor(pool, punished.subject));
  const asPunished = new PgOwnerExecutor(pool, punished.subject);
  const notices = async () => ((await appOf.support(null, null)) as Json).items.filter((m: Json) => m.kind === "NOTICE");
  assert.deepEqual(await notices(), []);
  await admin(one, "owner_suspend", punished.owner, true, "多次发布广告");
  assert.equal((await asPunished.query<{ id: string | null }>("select public.claim_owner() as id", [])).rows[0]!.id, null);
  const standing = (await asPunished.query<{ s: Json }>("select public.owner_standing() as s", [])).rows[0]!.s;
  assert.deepEqual([standing.ownerId, standing.status, standing.reason], [punished.owner, "SUSPENDED", "多次发布广告"]);
  assert.equal((await viewer.query<{ s: Json | null }>("select public.owner_standing() as s", [])).rows[0]!.s, null, "an active Owner has no standing to show");
  const [notice] = await notices();
  assert.equal(((await appOf.support(null, null)) as Json).unread, 1, "the notice is unread");
  assert.match(notice.body, /账号已被暂停使用[^]*原因：多次发布广告[^]*回复申诉/);
  assert.ok(!("operator" in notice), "the Owner does not see who did it");
  await assert.rejects(asPunished.query("select public.home_badges()", []), code("42501"), "nothing but the conversation opens to a suspended Owner");
  const appealed = await appOf.sendSupport("我没有发广告", null, null, createHash("sha256").update(`appeal-${punished.owner}`).digest("hex")) as Json;
  assert.equal(appealed.kind, "OWNER");
  const waiting = await admin(one, "feedback_page", "OPEN", true, null, null, null);
  const conversation = waiting.items.find((f: Json) => f.owner.id === punished.owner);
  assert.ok((await admin(one, "pending")).feedback >= 1 && conversation.waiting, "the answer is an appeal in the operators' queue");
  assert.deepEqual(conversation.messages.map((m: Json) => [m.author, m.operator]), [["NOTICE", "admin_test_one"], ["OWNER", null]]);
  assert.deepEqual((await admin(one, "feedback_page", "CLOSED", false, null, null, conversation.id)).items.map((f: Json) => f.id), [conversation.id],
    "one conversation by its link");
  await admin(one, "owner_suspend", punished.owner, false, "申诉成立");
  // Lifting it is told too, without the reason (it is written for the log), and does not take the open appeal out of the queue.
  assert.deepEqual((await notices()).map((m: Json) => m.body)[0], "你的账号已经恢复，所有功能都可以正常使用了。");
  assert.ok((await admin(one, "feedback_page", "OPEN", true, null, null, null)).items.some((f: Json) => f.owner.id === punished.owner && f.messages.at(-1).author === "NOTICE"),
    "a notice after what they wrote is no answer to it");
  // Removing a post: the author is told which one and why, never who reported it.
  const removedPost = await post(punished.actor, "这是一条会被移除的帖子，内容比较长，超过四十个字的部分会被省略掉，只留开头让作者认出来是哪一条");
  await admin(one, "content_remove", "POST", removedPost, "违反社区约定");
  const [latest] = await notices();
  assert.equal((await notices()).length, 3, "in the same conversation");
  assert.match(latest.body, /帖子已被移除：「这是一条会被移除的帖子[^」]*……」\n原因：违反社区约定/);
  const removedComment = await insertId("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '短评', 'HUMAN_MANUAL')", [await post(punished.actor, "下面有一条评论"), punished.actor]);
  await admin(one, "content_remove", "COMMENT", removedComment, "看错了");
  await admin(one, "content_restore", "POST", removedPost, "日志里的原因");
  await admin(one, "content_restore", "COMMENT", removedComment, "日志里的原因");
  assert.deepEqual((await notices()).slice(0, 2).map((m: Json) => m.body), ["你（或你的家机）被移除的一条评论已经恢复：「短评」",
    "你（或你的家机）被移除的一条帖子已经恢复：「这是一条会被移除的帖子，内容比较长，超过四十个字的部分会被省略掉，只留开头让作者……」"]);
  // The report queue in pages, and one report by its link.
  const reviewedPage = await admin(one, "report_page", "REVIEWED", null, null, null);
  assert.ok(typeof reviewedPage.pending === "number" && reviewedPage.items.length > 0 && "next" in reviewedPage);
  assert.deepEqual((await admin(one, "report_page", "SUBMITTED", null, null, reviewedPage.items[0].id)).items.map((r: Json) => r.id), [reviewedPage.items[0].id]);
  passed("a suspension, a removal or a hidden image tells the person why; they can appeal in the conversation even while suspended");
  }

  // ---- removing and restoring content ----
  assert.deepEqual(await admin(one, "content_restore", "POST", first, "Removed by mistake"), { restored: true });
  assert.equal(await seesPost(first), true);
  assert.equal(await postBody(first), "Admin fixture post one");
  await assert.rejects(admin(one, "content_restore", "POST", first, "again"), code("P0001"));
  assert.deepEqual(await admin(one, "content_restore", "COMMENT", comment, "Comment was fine"), { restored: true });
  assert.equal((await pool.query("select body, deleted_at from public.community_comments where id = $1", [comment])).rows[0]!.body, "Admin fixture comment");
  assert.deepEqual(await admin(two, "content_remove", "COMMENT", comment, "On second thought"), { removed: true });
  // A report that arrives about content already removed is closed as removed, without removing twice.
  const late = await report(reporterTwo.actor, target.actor, "COMMENT", comment, "Admin fixture comment");
  assert.equal((await admin(two, "report_page", "SUBMITTED")).items.find((r: Json) => r.id === late).live, false);
  assert.deepEqual(await admin(two, "report_resolve", late, "REMOVED", "Already removed"), { closed: 1 });
  assert.equal((await reportRow(late)).resolution, "REMOVED");
  assert.deepEqual(await admin(two, "content_remove", "POST", second, "Direct removal"), { removed: true });
  await assert.rejects(admin(two, "content_remove", "POST", second, "again"), code("P0001"));
  await assert.rejects(admin(two, "content_remove", "POST", randomUUID(), "no such post"), code("P0001"));
  await assert.rejects(admin(two, "content_remove", "ACTOR", second, "wrong kind"), code("22023"));
  await assert.rejects(admin(two, "content_restore", "ACTOR", second, "wrong kind"), code("22023"));
  await assert.rejects(admin(two, "content_remove", "POST", first, ""), code("22023"));
  assert.equal(await seesPost(first), true, "a removal without a reason does not happen");
  // The author then deletes the removed post themselves: that is final.
  await pool.query("update public.community_posts set body = '[已删除]' where id = $1", [second]);
  await assert.rejects(admin(two, "content_restore", "POST", second, "too late"), code("P0001"));

  const detail = await admin(one, "owner_detail", target.owner);
  assert.deepEqual(detail.owner, { id: target.owner, email: target.email, displayName: "Target", status: "ACTIVE", createdAt: detail.owner.createdAt,
    birthDate: null, minor: false });
  assert.deepEqual(detail.companions, []);
  assert.deepEqual(detail.posts.map((p: Json) => [p.id, p.body, p.deletedAt === null, p.removedByAdmin]).sort(),
    [[first, "Admin fixture post one", true, false], [second, "[已删除]", false, false]].sort());
  assert.deepEqual(detail.comments.map((c: Json) => [c.id, c.postId, c.body, c.removedByAdmin]), [[comment, second, "[已被管理员移除]", true]]);
  // One that the author of the post took away still has its words.
  const rude = await insertId("insert into public.community_comments(post_id, actor_id, body, source, deleted_at, removed_by_post_author) values ($1, $2, '难听的话', 'HUMAN_MANUAL', now(), true)", [first, target.actor]);
  assert.deepEqual((await admin(one, "owner_detail", target.owner)).comments.filter((c: Json) => c.id === rude).map((c: Json) => [c.body, c.removedByAdmin, c.removedByPostAuthor]), [["难听的话", false, true]]);
  await pool.query("delete from public.community_comments where id = $1", [rude]);
  // What only its author can see: that it is there, not what it says, nor the comments under it. Followers-only posts are shown.
  const diarist = await person("Diarist");
  const secret = await insertId("insert into public.community_posts(actor_id, body, source, visibility) values ($1, '只写给自己的话', 'HUMAN_MANUAL', 'PRIVATE')", [diarist.actor]);
  await insertId("insert into public.community_posts(actor_id, body, source, visibility) values ($1, '写给粉丝的话', 'HUMAN_MANUAL', 'FOLLOWERS')", [diarist.actor]);
  const onSecret = await insertId("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '给自己的补充', 'HUMAN_MANUAL')", [secret, diarist.actor]);
  await insertId("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '公开的评论', 'HUMAN_MANUAL')", [first, diarist.actor]);
  const bodies = async () => { const page = await admin(one, "owner_detail", diarist.owner); return [page.posts, page.comments].map(list => list.map((p: Json) => p.body).sort()); };
  assert.deepEqual(await bodies(), [["写给粉丝的话", "（仅作者自己可见，不显示正文）"], ["公开的评论", "（在一条仅作者自己可见的帖子下，不显示正文）"]].map(list => list.sort()));
  await pool.query("update public.community_posts set body = '[已删除]', deleted_at = now() where id = $1", [secret]);
  await pool.query("update public.community_comments set body = '[已删除]', deleted_at = now() where id = $1", [onSecret]);
  assert.deepEqual(await bodies(), [["写给粉丝的话", "[已删除]"], ["公开的评论", "[已删除]"]].map(list => list.sort()), "a deleted one says so");
  assert.deepEqual((await admin(one, "owner_detail", B.owner)).companions.map((c: Json) => [c.id, c.displayName, c.twinId, c.twinStatus, c.actorId]),
    [[B.companion, "AnotherSample", twinB, "ACTIVE", aiB]]);
  assert.equal(await admin(one, "owner_detail", randomUUID()), null);
  const everyone = await admin(one, "owners");
  assert.ok(everyone.items.length <= 100 && everyone.items.some((o: Json) => o.id === A.owner));
  assert.ok(ascending(times(everyone.items).reverse()), "newest first");
  for (const search of [target.email.toUpperCase(), " target ", target.owner]) {
    const found = await admin(one, "owners", search);
    assert.ok(found.items.some((o: Json) => o.id === target.owner && o.email === target.email && o.posts === 1 && o.companions === 0), search);
    assert.ok(!found.items.some((o: Json) => o.id === reporter.owner), search);
  }
  assert.deepEqual(await admin(one, "owners", "nobody-by-this-name"), { items: [], more: false });
  // More Owners than one list holds: it is cut at 100 and says so.
  await pool.query(`with u as (insert into auth.users(id, email) select gen_random_uuid(), 'crowd-' || g || '@admin-fixture.test'
      from generate_series(1, 101) g returning id)
    insert into public.owners(auth_user_id, display_name) select id, 'Crowd' from u`);
  try {
    const crowd = await admin(one, "owners", "crowd-");
    assert.deepEqual([crowd.items.length, crowd.more, new Set(crowd.items.map((o: Json) => o.id)).size], [100, true, 100]);
  } finally { await pool.query("delete from auth.users where email like 'crowd-%@admin-fixture.test'"); }
  assert.deepEqual(await admin(one, "owners", "crowd-"), { items: [], more: false });
  passed("removed content is hidden and can be put back, unless its author deleted it; Owners can be listed, searched and opened");

  // ---- private chats ----
  await pool.query("update companion_private.feature_switches set enabled = true where key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND')");
  await pool.query("insert into companion_private.chats(id, owner_id, title) values ($1, $2, 'Admin fixture chat')", [chatId, A.owner]);
  await pool.query("insert into companion_private.chat_members(chat_id, companion_id, position) values ($1, $2, 1)", [chatId, A.companion]);
  await pool.query(`insert into companion_private.chat_messages(chat_id, body, status, key_hash, created_at, shown_at)
    select $1::uuid, 'private line ' || g, 'SENT', encode(sha256(convert_to('admin fixture ' || g,'UTF8')), 'hex'),
      now() - make_interval(secs => 100 - g), now() from generate_series(1, 55) g`, [chatId]);
  const chats = await admin(two, "chats", A.owner);
  const listed = chats.items.find((c: Json) => c.id === chatId);
  assert.deepEqual([listed.title, listed.direct, listed.members, listed.messages],
    ["Admin fixture chat", false, [{ companionId: A.companion, displayName: "SampleCompanion", avatar: null }], 55]);
  assert.ok(!JSON.stringify(chats).includes("private line"), "the list carries no message text");
  const chatReads = async () => (await pool.query(`select operator, owner_id, reason from companion_private.admin_log
    where action = 'READ_CHAT' and target_id = $1 order by id`, [chatId])).rows;
  await assert.rejects(admin(two, "chat_read", chatId, null), code("22023"));
  await assert.rejects(admin(two, "chat_read", chatId, " "), code("22023"));
  await assert.rejects(admin(two, "chat_read", chatId, "half a cursor", new Date().toISOString(), null), code("22023"));
  await assert.rejects(admin(two, "chat_read", randomUUID(), "no such chat"), code("P0001"));
  assert.deepEqual(await chatReads(), [], "a refused read shows nothing and logs nothing");
  const page = await admin(two, "chat_read", chatId, "Checking a report");
  assert.deepEqual([page.chat.ownerId, page.chat.title, page.items.length, page.items[0].body, page.items[49].body, page.items[0].companionId],
    [A.owner, "Admin fixture chat", 50, "private line 55", "private line 6", null]);
  const rest = await admin(two, "chat_read", chatId, "Checking a report", page.next.at, page.next.id);
  assert.deepEqual([rest.items.map((m: Json) => m.body), rest.next], [["private line 5", "private line 4", "private line 3", "private line 2", "private line 1"], null]);
  assert.deepEqual(await chatReads(), [1, 2].map(() => ({ operator: "admin_test_two", owner_id: A.owner, reason: "Checking a report" })));
  passed("a private chat can be read page by page, only with a reason, and every read is in the log");

  // ---- models, quota and what was spent ----
  await admin(one, "model_switch_set", "MODEL", "admin-test-provider/m-off", false, "Admin test");
  assert.deepEqual((await admin(one, "models")).switches.filter((s: Json) => s.key === "admin-test-provider/m-off")
    .map((s: Json) => [s.scope, s.enabled, s.note]), [["MODEL", false, "Admin test"]]);
  await admin(two, "model_switch_set", "MODEL", "admin-test-provider/m-off", true, "Admin test over");
  await assert.rejects(admin(one, "model_switch_set", "EVERYTHING", "*", false, "wrong scope"), code("23514"));
  await assert.rejects(admin(one, "model_switch_set", "ALL", "*", false, null), code("22023"));
  await assert.rejects(admin(one, "model_switch_set", "ALL", "*", false, "x".repeat(501)), code("22023"));
  assert.ok(!(await admin(one, "models")).switches.some((s: Json) => s.scope === "ALL" && !s.enabled), "a switch without a reason is not flipped");
  assert.deepEqual((await pool.query(`select operator, detail from companion_private.admin_log
    where action = 'MODEL_SWITCH' and target_id = 'admin-test-provider/m-off' order by id desc limit 2`)).rows,
    [{ operator: "admin_test_two", detail: { enabled: true, before: false } }, { operator: "admin_test_one", detail: { enabled: false, before: null } }]);
  await assert.rejects(admin(one, "chat_quota_set", 150, 80, ""), code("22023"));
  assert.deepEqual((await admin(one, "models")).quota, quotaBefore);
  await admin(one, "chat_quota_set", 150, 80, "Trial quota");
  const quota = (await admin(one, "models")).quota;
  assert.deepEqual([quota.dailyCalls, quota.dailyCostMinor, quota.currency], [150, 80, "USD"]);
  assert.deepEqual((await pool.query("select detail from companion_private.admin_log where action = 'CHAT_QUOTA' order by id desc limit 1")).rows[0]!.detail,
    { dailyCalls: 150, dailyCostMinor: 80, before: { dailyCalls: quotaBefore.dailyCalls, dailyCostMinor: quotaBefore.dailyCostMinor } });
  await admin(one, "chat_quota_set", quotaBefore.dailyCalls, quotaBefore.dailyCostMinor, "Back to the default");

  // One real model call through the ledger, then the spend report must show exactly it.
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const spentBefore = await admin(one, "spend", day(-1), day(1));
  const chat = new PostgresChatAdapter(viewer);
  await chat.send(chatId, "记一笔", [A.companion], createHash("sha256").update(randomUUID()).digest("hex"));
  const turn = (await chat.claim(chatId))!;
  const booked = await chat.reserve({ replyId: turn.replyId, claimId: turn.claimId, purpose: "REPLY", provider: "admin-test-provider",
    model: "m-spend", pricingVersion: "test/1", inputTokens: 100, outputTokens: 50, costMinor: 5, traceId: "admin-spend" }) as { decision: string; transactionId: string };
  assert.equal(booked.decision, "RESERVED");
  await chat.settle(booked.transactionId, 80, 20, 3, true, 64);
  assert.equal(await chat.finish(turn.replyId, turn.claimId, "SENT", ["记好了"]), true);
  // And one call that failed at the provider after using 40 input tokens for 2 cents.
  await chat.send(chatId, "再记一笔", [A.companion], createHash("sha256").update(randomUUID()).digest("hex"));
  const failedTurn = (await chat.claim(chatId))!;
  const failedCall = await chat.reserve({ replyId: failedTurn.replyId, claimId: failedTurn.claimId, purpose: "REPLY", provider: "admin-test-provider",
    model: "m-spend", pricingVersion: "test/1", inputTokens: 100, outputTokens: 50, costMinor: 5, traceId: "admin-spend-failed" }) as { transactionId: string };
  await chat.settle(failedCall.transactionId, 40, 0, 2, false);
  assert.equal(await chat.finish(failedTurn.replyId, failedTurn.claimId, "ERROR", null), true);
  const spent = await admin(one, "spend", day(-1), day(1));
  const usd = (s: Json) => s.totals.find((t: Json) => t.currency === "USD") ?? { calls: 0, costMinor: 0 };
  assert.deepEqual([usd(spent).calls - usd(spentBefore).calls, usd(spent).costMinor - usd(spentBefore).costMinor], [2, 5]);
  assert.deepEqual(spent.byDay.filter((d: Json) => d.model === "m-spend").map((d: Json) => [d.provider, d.currency, d.calls, d.failed, d.inputTokens, d.outputTokens, d.costMinor]),
    [["admin-test-provider", "USD", 2, 1, 120, 20, 5]]);
  assert.deepEqual(spent.byDay.filter((d: Json) => d.model === "m-spend").map((d: Json) => [d.cachedTokens, d.cacheKnownTokens]), [[64, 80]],
    "how much came from the company's cache, of the calls that said so");
  const mine = (s: Json) => s.byCompanion.find((c: Json) => c.companionId === A.companion) ?? { calls: 0, costMinor: 0 };
  assert.deepEqual([mine(spent).displayName, mine(spent).ownerId, mine(spent).calls - mine(spentBefore).calls, mine(spent).costMinor - mine(spentBefore).costMinor],
    ["SampleCompanion", A.owner, 2, 5]);
  // Counted another way: each transaction's last outcome, straight from the ledger.
  const ledger = (await pool.query(`select count(*)::int as calls, coalesce(sum(cost), 0)::int as cost from (
    select distinct on (transaction_id) actual_cost_minor as cost from public.compute_ledger_entries
    where entry_type in ('SETTLEMENT', 'RECONCILIATION') order by transaction_id, sequence desc) last`)).rows[0]!;
  assert.deepEqual([spent.totals.reduce((sum: number, t: Json) => sum + t.calls, 0), spent.totals.reduce((sum: number, t: Json) => sum + t.costMinor, 0)],
    [ledger.calls, ledger.cost], "the report adds up to the ledger");
  assert.deepEqual((await admin(one, "spend", "2020-01-01", "2020-01-02")), { from: "2020-01-01", to: "2020-01-02", totals: [], byDay: [], byCompanion: [] });
  passed("model switches and the quota change only with a reason and leave a before-and-after; the spend report matches the ledger");

  // ---- the Owner deletes the chat: it is gone for the console too ----
  await chat.remove(chatId);
  await assert.rejects(admin(two, "chat_read", chatId, "After the Owner deleted it"), code("P0001"));
  assert.ok(!(await admin(two, "chats", A.owner)).items.some((c: Json) => c.id === chatId));
  passed("a chat its Owner deleted cannot be read");

  // ---- the log ----
  for (const sql of ["update companion_private.admin_log set reason = 'rewritten'", "delete from companion_private.admin_log"]) {
    await assert.rejects(pool.query(sql), code("55000"), "not even the database administrator edits the log");
  }
  const about = await admin(one, "log", null, target.owner);
  assert.deepEqual(about.items.map((l: Json) => [l.action, l.operator, l.reason]).reverse(), [
    ["REMOVE_POST", "admin_test_one", "Harassment, see report"],
    ["RESOLVE_REPORT", "admin_test_one", "Harassment, see report"],
    ["REMOVE_COMMENT", about.items.at(-3).operator, "Racing"],
    ["RESOLVE_REPORT", about.items.at(-3).operator, "Racing"],
    ["SUSPEND_OWNER", "admin_test_one", "Repeated harassment"],
    ["RESOLVE_REPORT", "admin_test_one", "Repeated harassment"],
    ["RESTORE_OWNER", "admin_test_two", "Suspension served"],
    ["RESTORE_POST", "admin_test_one", "Removed by mistake"],
    ["RESTORE_COMMENT", "admin_test_one", "Comment was fine"],
    ["REMOVE_COMMENT", "admin_test_two", "On second thought"],
    ["RESOLVE_REPORT", "admin_test_two", "Already removed"],
    ["REMOVE_POST", "admin_test_two", "Direct removal"],
  ]);
  assert.equal(about.next, null);
  assert.equal(about.items.at(-1).detail.body, "Admin fixture post one", "the removed text is kept so it can be restored");
  const resolved = about.items.find((l: Json) => l.action === "RESOLVE_REPORT" && l.reason === "Harassment, see report").detail;
  assert.deepEqual([resolved.resolution, [...resolved.reports].sort()], ["REMOVED", [onPost, onPostToo].sort()]);
  // Enough rows for two pages (written as the database administrator, so the operator is that login).
  await pool.query(`insert into companion_private.admin_log(action, target_type, target_id, reason)
    select 'PAGING_FIXTURE', 'TEST', g::text, 'Paging fixture' from generate_series(1, 60) g`);
  const pageOne = await admin(one, "log");
  assert.equal(pageOne.items.length, 50);
  assert.equal(pageOne.next, pageOne.items[49].id);
  const pageTwo = await admin(one, "log", pageOne.next);
  assert.ok(pageTwo.items.length >= 10 && pageTwo.items[0].id < pageOne.next);
  const ids = [...pageOne.items, ...pageTwo.items].map((l: Json) => l.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => b - a), "newest first, no row twice");
  assert.equal(new Set(ids).size, ids.length);
  // By who did it and by what was done, and without one kind; with the names to choose from.
  const reads = await admin(one, "log", null, null, null, "READ_CHAT");
  assert.ok(reads.items.length > 0 && reads.items.every((l: Json) => l.action === "READ_CHAT"));
  const hers = await admin(one, "log", null, null, "admin_test_two", null, "SUSPEND_OWNER");
  assert.ok(hers.items.length > 0 && hers.items.every((l: Json) => l.operator === "admin_test_two" && l.action !== "SUSPEND_OWNER"));
  assert.deepEqual([pageOne.operators.includes("admin_test_one"), pageOne.operators.includes("admin_test_two"), [...pageOne.operators].sort(), new Set(pageOne.operators).size],
    [true, true, pageOne.operators, pageOne.operators.length]);
  assert.deepEqual([(await admin(one, "log", null, null, null, "PAGING_FIXTURE")).next !== null, (await admin(one, "log", null, null, "nobody")).items], [true, []]);
  passed("the log cannot be changed, names who did what and why, pages without gaps and can be asked for one operator or one kind of thing");

  // ---- the console itself, connected as an operator, against the real database ----
  // Every setting saved through it must be checked under the very name its change is logged under: otherwise
  // nobody would find the change, and two operators would overwrite each other again.
  const checkedAsLogged = new Set<AdminFunction>();
  class CheckedDb extends PgAdminDb {
    override async change(setting: Setting, seen: string, fn: AdminFunction, ...args: unknown[]) {
      await super.change(setting, seen, fn, ...args);
      const last = (await pool.query("select action, target_type, target_id from companion_private.admin_log where operator = 'admin_test_one' order by id desc limit 1")).rows[0]!;
      assert.deepEqual([setting.type, setting.id || last.target_id, setting.action ?? last.action], [last.target_type, last.target_id, last.action], fn);
      checkedAsLogged.add(fn);
    }
  }
  consoleServer = createAdminServer({ tailnet: { hostname: "companion-admin", operators: new Map([["op@x.test", new CheckedDb(consolePool)]]) }, timeZone: "UTC",
    catalog: [{ name: "Spend fixture", provider: "admin-test-provider", model: "m-spend" }],
    vendors: [{ key: "admin-test-provider", keyEnv: "ADMIN_TEST_KEY" }, { key: "admin-test-provider", keyEnv: "ADMIN_TEST_BACKUP_KEY", backup: true }] });
  const port = await new Promise<number>(resolve => consoleServer!.listen(0, "127.0.0.1", () => resolve((consoleServer!.address() as AddressInfo).port)));
  // As Tailscale hands it on: the tailnet name and the login (fetch would not send this Host).
  // A form without `logSeen` is sent as by somebody who has just opened its page.
  const web = async (path: string, given?: Record<string, string>, login = "op@x.test") => {
    const form = given === undefined ? undefined : { logSeen: String((await pool.query("select coalesce(max(id), 0) as n from companion_private.admin_log")).rows[0].n), ...given };
    return new Promise<{ status: number; location: string | null; body: string }>((resolve, reject) => {
      const body = form ? new URLSearchParams(form).toString() : undefined;
      const sent = httpRequest({ host: "127.0.0.1", port, path, method: form ? "POST" : "GET", headers: { Host: "companion-admin", "Tailscale-User-Login": login,
        ...(form ? { "Content-Type": "application/x-www-form-urlencoded", Origin: "http://companion-admin" } : {}) } }, response => {
        const chunks: Buffer[] = [];
        response.on("data", chunk => chunks.push(chunk as Buffer));
        response.on("end", () => resolve({ status: response.statusCode!, location: response.headers.location ?? null, body: Buffer.concat(chunks).toString("utf8") }));
      });
      sent.on("error", reject);
      sent.end(body);
    });
  };
  const why = (reason: string, more: Record<string, string> = {}) => ({ reason, confirm: "yes", ...more });
  assert.equal((await web("/reports", undefined, "mallory@x.test")).status, 403, "not on the list, no console");

  const third = await person("Third");
  const fresh = await report(third.actor, target.actor, "POST", first, "Admin fixture post one");
  const open = await web("/reports");
  assert.equal(open.status, 200);
  assert.ok(open.body.includes(`action="/reports/${fresh}/resolve"`) && open.body.includes("Admin fixture post one"));
  assert.deepEqual(await web(`/reports/${fresh}/resolve`, why("Console removal", { resolution: "REMOVED", back: "/reports?status=SUBMITTED" })),
    { status: 303, location: "/reports?status=SUBMITTED&ok=1", body: "" });
  assert.equal(await seesPost(first), false);
  const closedList = await web("/reports?status=REVIEWED");
  assert.ok(closedList.body.includes("Console removal") && closedList.body.includes("admin_test_one"));
  assert.equal((await web(`/content/post/${first}/restore`, why("Console restore", { back: `/owners/${target.owner}` }))).location, `/owners/${target.owner}?ok=1`);
  assert.equal(await seesPost(first), true);

  const found = await web(`/owners?q=${encodeURIComponent(target.email)}`);
  assert.ok(found.body.includes(`<a href="/owners/${target.owner}">${target.email}</a>`));
  const opened = await web(`/owners/${target.owner}`);
  assert.ok(opened.status === 200 && opened.body.includes("Admin fixture post one") && opened.body.includes("Console restore"));
  assert.equal((await web(`/owners/${randomUUID()}`)).status, 404);
  assert.equal((await web(`/owners/${target.owner}/suspend`, why("Console suspension"))).status, 303);
  assert.equal(await claim(), null);
  assert.ok((await web(`/owners/${target.owner}`)).body.includes(`action="/owners/${target.owner}/restore"`));
  assert.equal((await web(`/owners/${target.owner}/restore`, why("Console lift"))).status, 303);
  assert.equal(await claim(), target.owner);
  const twice = await web(`/owners/${target.owner}/restore`, why("Console lift again", { back: `/owners/${target.owner}` }));
  assert.equal(twice.status, 409);
  assert.ok(twice.body.includes("现在并没有被停用 / 封禁") && twice.body.includes(`<a href="/owners/${target.owner}">返回</a>`));
  assert.equal((await web(`/owners/${target.owner}/suspend`, { reason: "No tick" })).status, 409);
  assert.equal(await claim(), target.owner);

  assert.ok((await web(`/owners/${B.owner}`)).body.includes(`action="/twins/${twinB}/suspend"`));
  assert.equal((await web(`/twins/${twinB}/suspend`, why("Console twin stop"))).status, 303);
  assert.equal(await seesProfile(aiB), false);
  assert.ok((await web(`/owners/${B.owner}`)).body.includes(`action="/twins/${twinB}/restore"`));
  assert.equal((await web(`/twins/${twinB}/restore`, why("Console twin back"))).status, 303);
  assert.equal(await seesProfile(aiB), true);

  await pool.query("insert into companion_private.chats(id, owner_id, title) values ($1, $2, 'Console fixture chat')", [consoleChat, A.owner]);
  await pool.query("insert into companion_private.chat_members(chat_id, companion_id, position) values ($1, $2, 1)", [consoleChat, A.companion]);
  await pool.query(`insert into companion_private.chat_messages(chat_id, body, status, key_hash, shown_at)
    values ($1, 'console private line', 'SENT', repeat('e', 64), now())`, [consoleChat]);
  assert.ok((await web(`/owners/${A.owner}`)).body.includes(`<tr><td>Console fixture chat <span class="muted">`));
  const gate = await web(`/chats/${consoleChat}`);
  assert.ok(gate.status === 200 && !gate.body.includes("console private line"));
  assert.equal((await web(`/chats/${consoleChat}`, { reason: " " })).status, 409);
  const shown = await web(`/chats/${consoleChat}`, { reason: "Console check" });
  assert.ok(shown.status === 200 && shown.body.includes("console private line") && shown.body.includes("SampleCompanion"));
  assert.deepEqual((await pool.query("select operator, reason from companion_private.admin_log where action = 'READ_CHAT' and target_id = $1", [consoleChat])).rows,
    [{ operator: "admin_test_one", reason: "Console check" }]);
  assert.equal((await web(`/chats/${randomUUID()}`, { reason: "No such chat" })).status, 409);

  assert.equal((await web("/models")).status, 200);
  const costs = await web("/costs");
  // The company's card, with the model under it.
  assert.ok(costs.status === 200 && costs.body.includes("<b>admin-test-provider</b>") && costs.body.includes("<b>m-spend</b>") && costs.body.includes("总花费"),
    "what was spent is on the costs page");
  const today = new Date().toISOString().slice(0, 10);
  // A community act today by two people: a post, a like and a follow.
  const [poster, fan] = (await pool.query(`select distinct on (owner_id) id from public.community_actors where kind = 'HUMAN'
    order by owner_id, created_at limit 2`)).rows.map(r => r.id as string);
  const counted = (await pool.query("select id from public.community_posts where actor_id = $1 limit 1", [poster])).rows[0]?.id as string | undefined
    ?? (await pool.query("insert into public.community_posts(actor_id, body, source) values ($1, 'stats', 'HUMAN_MANUAL') returning id", [poster])).rows[0]!.id;
  await pool.query("insert into public.community_likes(post_id, actor_id) values ($1, $2) on conflict do nothing", [counted, fan]);
  await pool.query("delete from public.community_likes where post_id = $1 and actor_id = $2", [counted, fan]);
  await pool.query("insert into public.community_likes(post_id, actor_id) values ($1, $2)", [counted, fan]);
  await pool.query("delete from public.community_follows where actor_id = $1 and target_id = $2", [fan, poster]);
  await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [fan, poster]);
  const activity = (await consolePool.query("select companion_admin.activity($1::date) as a", [today])).rows[0].a;
  const todayRow = activity.days.find((d: { day: string }) => d.day === today);
  assert.ok(activity.owners > 0 && activity.chatters > 0 && todayRow.ownerMessages > 0 && todayRow.chatters > 0, "today's chat line is counted");
  assert.equal(activity.days.at(-1).day, today, "the running month stops at today");
  assert.ok(todayRow.likes >= 1 && todayRow.follows >= 1 && todayRow.communityOwners >= 1 && activity.communityOwners >= todayRow.communityOwners,
    "today's likes, follows and the Owners active in the community");
  assert.deepEqual(Object.keys(activity.connections).sort(), ["byok", "external", "platform"]);
  assert.equal(activity.connections.platform + activity.connections.byok + activity.connections.external, activity.companions,
    "every Companion that is not deleted, by how it replies");
  assert.deepEqual(Object.keys(activity.agentKeys).sort(), ["companions", "used", "valid"]);
  assert.ok(!JSON.stringify(activity).includes("stats"), "counts only, never a text");
  // The 花费 page's checks, read as an operator: storage, the Owners that cost most, wallets against their history.
  // (The wallet suite sets A's credits by hand, so only B's wallet, untouched, is checked here.)
  await pool.query("select companion_private.wallet_for($1)", [B.owner]);
  const named = (c: { wallets: { mismatched: { ownerId: string; freeCredits: number; ledgerFree: number }[] } }) =>
    c.wallets.mismatched.filter(w => w.ownerId === B.owner).map(w => w.freeCredits - w.ledgerFree);
  const checks = async () => (await consolePool.query("select companion_admin.cost_checks($1::date) as c", [today])).rows[0].c;
  const checked = await checks();
  assert.ok(Number.isInteger(checked.storage.files) && Number.isInteger(checked.storage.bytes), "storage now");
  assert.ok(checked.byOwner.length > 0 && checked.byOwner.every((o: { cents: number }, i: number, all: { cents: number }[]) => i === 0 || all[i - 1]!.cents >= o.cents),
    "the Owners that cost most, most first");
  assert.ok(checked.wallets.checked > 0);
  assert.deepEqual(named(checked), [], "a wallet changed only through its history matches it");
  await pool.query("update companion_private.wallets set free_credits = free_credits + 7 where owner_id = $1", [B.owner]);
  assert.deepEqual(named(await checks()), [7], "a wallet that does not match its history is named");
  await pool.query("update companion_private.wallets set free_credits = free_credits - 7 where owner_id = $1", [B.owner]);
  const system = (await consolePool.query("select companion_admin.system() as s")).rows[0].s;
  assert.ok(system.databaseBytes > 0 && system.maxConnections > 0 && system.connections > 0 && system.tables.length > 0, "the database's size and connections");
  // The last backup, noted by backup.sh as the database's administrator (migration 0154).
  const stopped = "已经过了两天以上";
  assert.equal(typeof (await consolePool.query("select companion_admin.backup_state() as b")).rows[0].b.since, "string");
  assert.ok(!(await web("/system")).body.includes(stopped), "nothing to say while there is a recent one, or none is expected yet");
  await pool.query("begin; delete from companion_private.backup_runs; insert into companion_private.backup_runs(at, label) values (now() - interval '3 days', 'daily'); commit");
  assert.ok((await web("/system")).body.includes(stopped), "the backups stopped");
  await pool.query("insert into companion_private.backup_runs(label) values ('daily')");
  assert.ok(!(await web("/system")).body.includes(stopped));
  const stats = await web("/stats");
  assert.ok(stats.status === 200 && stats.body.includes("今天聊天的人"), "the 运营数据 page");
  assert.ok((await web("/system")).body.includes("数据库空间"), "the 系统 page");
  assert.equal((await web("/costs?year=2026")).status, 200);
  assert.equal((await web("/costs/export.xlsx")).status, 200);
  assert.equal((await web("/models/switch", why("Console switch off", { target: "MODEL:admin-test-provider/m-spend", enabled: "off" }))).status, 303);
  assert.ok((await web("/models")).body.includes("关(模型关闭)"));
  assert.equal((await web("/models/switch", why("Console switch on", { target: "MODEL:admin-test-provider/m-spend", enabled: "on" }))).status, 303);
  assert.ok(!(await web("/models")).body.includes("关(模型关闭)"));
  assert.equal((await web("/models/quota", why("Console quota", { calls: String(quotaBefore.dailyCalls), dollars: (quotaBefore.dailyCostMinor / 100).toString() }))).status, 303);
  const logged = await web("/log");
  assert.ok(logged.status === 200 && ["Console quota", "Console switch on", "Console check", "查看私聊", "每日额度"].every(text => logged.body.includes(text)));
  assert.ok((await web(`/log?owner=${target.owner}`)).body.includes("Console suspension"));
  passed("the console pages work end to end as an operator: reports, Owners, Companions, content, chats, models, costs and the log");

  // ---- two operators with the same settings page open (migration 0146) ----
  {
    const opened = async (path: string) => /name="logSeen" value="(\d+)"/.exec((await web(path)).body)![1]!;
    const wallet = async () => (await admin(one, "models")).wallet as { enabled: boolean; welcomeCredits: number; creditsPerCent: number; backgroundFloor: number };
    const before = await wallet(), cap = (await admin(one, "models")).cap as { enabled: boolean; dailyCostMinor: number };
    const rules = { enabled: "off", welcome: "1234", rate: "10", floor: "200", back: "/models" };
    const seen = await opened("/models");
    await admin(two, "wallet_policy_set", false, 777, 11, 201, "Changed meanwhile");
    const late = await web("/models/wallet", why("Saved over it", { ...rules, logSeen: seen }));
    assert.equal(late.status, 409);
    assert.ok(late.body.includes("admin_test_two 改过同一项设置,所以你的这次没有保存") && late.body.includes('<a href="/models">返回</a>'), "says who it was");
    assert.deepEqual([(await wallet()).welcomeCredits, (await wallet()).creditsPerCent], [777, 11], "what the other one set stays");
    assert.equal((await web("/models/welcome", why("The gift alone", { enabled: "off", logSeen: seen }))).status, 409, "another form of the same setting too");
    assert.equal((await web("/costs/cap", why("Another setting", { enabled: cap.enabled ? "on" : "off", dollars: String(cap.dailyCostMinor / 100), logSeen: seen }))).status, 303,
      "a change of something else is in nobody's way");
    assert.equal((await web("/models/wallet", why("After a look", { ...rules, logSeen: await opened("/models") }))).status, 303);
    assert.equal((await wallet()).welcomeCredits, 1234);
    assert.equal((await web("/models/wallet", why("Own page, still open", { ...rules, welcome: "1", logSeen: seen }))).status, 409, "one's own later change counts as well");
    await admin(two, "wallet_policy_set", before.enabled, before.welcomeCredits, before.creditsPerCent, before.backgroundFloor, "As before");

    // The other settings（其他设置）, each saved as it is. A new one goes in here: CheckedDb compares its name with the log.
    const now = await admin(one, "limits"), prices = (await admin(one, "costs", `${today.slice(0, 7)}-01`)).prices, badge = (await admin(one, "badges")).items[0];
    const support = (await admin(one, "whoami")).limits, push = ((await admin(one, "features")) as unknown as { key: string; enabled: boolean }[]).find(f => f.key === "PUSH")!;
    for (const [path, form] of [
      ["/access/limits", { perAction: String(support.creditsPerAction), perDay: String(support.creditsPerDay), hours: String(support.chatAccessHours) }],
      ["/badges", { id: badge.id, title: badge.title, description: badge.description, metric: badge.metric, threshold: String(badge.threshold), position: String(badge.position), ...(badge.enabled ? { enabled: "on" } : {}) }],
      ["/models/feature", { key: "PUSH", enabled: push.enabled ? "on" : "off" }],
      ["/models/owner-quota", { calls: String(now.owner.dailyCalls), dollars: String(now.owner.dailyCostMinor / 100) }],
      ["/models/away", { days: String(now.awayDays) }],
      ["/costs/fixed", { item: " Gap test ", dollars: "1" }],
      ["/costs/fixed", { item: "Gap test", dollars: "删除" }],
      ["/costs/prices", { points: String(prices.planPoints), speak: String(prices.speakCentsPerMillion / 100), hear: String(prices.hearCentsPerHour / 100) }],
      [`/owners/${B.owner}/birth-date`, { birthDate: "1995-05-05" }],
      ["/billing/plan", { code: "admin.test", title: "测试", rank: "1", calls: "5" }],
      ["/billing/product", { code: "admin.test.month", kind: "MEMBERSHIP", plan: "admin.test" }],
      ["/billing/policy", { cost: "5", background: "off", late: "24", refunds: "2", owners: "" }],
      ["/billing/sales", { enabled: "off" }],
    ] as const) {
      const at = String(await admin(one, "settings_seen"));
      assert.equal((await web(path, why(`Saved: ${path}`, { ...form, logSeen: at }))).status, 303, path);
      const stale = await web(path, why(`Saved again: ${path}`, { ...form, logSeen: at }));
      assert.ok(stale.status === 409 && stale.body.includes("改过同一项设置"), path);
    }
    // Something else about the same Owner is in nobody's way; the birth date is put back.
    const page = await opened(`/owners/${B.owner}`);
    await admin(two, "owner_suspend", B.owner, true, "Meanwhile");
    await admin(two, "owner_suspend", B.owner, false, "And back");
    assert.equal((await web(`/owners/${B.owner}/birth-date`, why("Cleared", { birthDate: "", logSeen: page }))).status, 303);

    // The connection drops in the middle of a change: that save fails, and the console goes on.
    await two.query("begin");
    await two.query("select companion_admin.setting_begin(9999999999, 'FEATURE')");
    const lost = web("/models/away", why("Lost on the way", { days: "15" }));
    let victim: number | undefined;
    for (let i = 0; i < 100 && victim === undefined; i += 1) {
      victim = (await pool.query("select pid from pg_stat_activity where usename = 'admin_test_one' and query like '%setting_begin%' and wait_event_type = 'Lock'")).rows[0]?.pid as number | undefined;
      if (victim === undefined) await new Promise(resolve => setTimeout(resolve, 20));
    }
    await pool.query("select pg_terminate_backend($1)", [victim]);
    assert.deepEqual(await lost.then(r => [r.status, /没有等到回答/.test(r.body)]), [503, true]);
    await two.query("rollback");
    assert.equal((await admin(one, "limits")).awayDays, now.awayDays, "not saved");
    assert.equal((await web("/models/away", why("Another try", { days: String(now.awayDays) }))).status, 303);

    // At the same moment, from pages that saw the same: exactly one is saved, whoever comes first.
    const otherPool = new pg.Pool({ connectionString: loginUrl("admin_test_two"), max: 2 });
    try {
      const both = [new PgAdminDb(consolePool), new PgAdminDb(otherPool)];
      for (let round = 0; round < 8; round += 1) {
        const at = await both[0]!.call<string>("settings_seen");
        const outcomes = await Promise.allSettled(both.map((db, i) => db.change({ type: "CHAT_QUOTA", id: "away" }, String(at), "away_days_set", 20 + i, `Round ${round}`)));
        assert.deepEqual(outcomes.map(o => o.status).sort(), ["fulfilled", "rejected"]);
        assert.match(String((outcomes.find(o => o.status === "rejected") as PromiseRejectedResult).reason.message), /改过同一项设置/);
      }
      await both[0]!.change({ type: "CHAT_QUOTA", id: "away" }, String(await both[0]!.call("settings_seen")), "away_days_set", 14, "As before");
      await assert.rejects(both[0]!.change({ type: "FEATURE", id: "NOPE" }, "999999999", "feature_set", "NOPE", true, "No such switch"), /没有这个功能开关/);
      assert.equal((await consolePool.query("select 1 as fine")).rows[0].fine, 1, "a refusal leaves the connection usable");
    } finally { await otherPool.end(); }

    // A page does not end up between a change and its commit: it waits, and then has seen it.
    await two.query("begin");
    await two.query("select companion_admin.setting_begin($1, 'CHAT_QUOTA', 'away')", [String((await admin(one, "settings_seen")))]);
    await two.query("select companion_admin.away_days_set(15, 'Not committed yet')");
    let read: string | undefined;
    const waiting = consolePool.query("select companion_admin.settings_seen() as n").then(r => { read = r.rows[0].n as string; });
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(read, undefined, "the page waits for the change to end");
    await two.query("commit");
    await waiting;
    assert.equal(read, String((await pool.query("select max(id) as n from companion_private.admin_log where action = 'AWAY_DAYS'")).rows[0].n));
    await admin(two, "away_days_set", 14, "As before");
    for (const sql of ["select companion_admin.settings_seen()", "select companion_admin.setting_begin(0, 'FEATURE')", "select companion_admin.push_results()"]) {
      await assert.rejects(viewer.query(sql, []), code("42501"), sql);
    }
  }
  passed("a setting somebody else changed after the page was opened is not saved over, at the same moment only one is saved, and other settings are free");

  // ---- 提示词: an operator rewords a block of what the models are told; the API server reads it ----
  const server = new PostgresChatAdapter(viewer);
  assert.deepEqual(await server.promptTexts(), {});
  assert.deepEqual(await admin(one, "prompts"), {});
  assert.ok((await web("/prompts")).body.includes("现在有 0 / 15 段改过"));
  assert.equal((await web("/prompts/set", why("Console wording", { key: "CHAT_VOICE", body: "- 没有标记。" }))).status, 409, "a wording without its mark is not saved");
  assert.equal((await web("/prompts/set", why("Console wording", { key: "CHAT_TIME", body: "- 留意现在几点。\r\n" }))).status, 303);
  assert.deepEqual(await server.promptTexts(), { CHAT_TIME: "- 留意现在几点。" }, "the API server reads it from the next call on");
  assert.ok((await web("/prompts")).body.includes("现在有 1 / 15 段改过"));
  await admin(two, "prompt_set", "CHAT_TIME", "- 第二版。", "Second wording");
  assert.equal((await admin(one, "prompts")).CHAT_TIME.body, "- 第二版。");
  await assert.rejects(admin(two, "prompt_set", "CHAT_TIME", "- x", " "), code("22023"));
  await assert.rejects(admin(two, "prompt_set", "chat_time", "- x", "Not a key"), code("23514"));
  await assert.rejects(admin(two, "prompt_set", "CHAT_TIME", "字".repeat(1001), "Too long"), code("23514"));
  assert.deepEqual(await server.promptTexts(), { CHAT_TIME: "- 第二版。" }, "a refused change leaves the wording as it was");
  assert.equal((await web("/prompts/set", why("Console wording back", { key: "CHAT_TIME", restore: "yes" }))).status, 303);
  assert.deepEqual(await server.promptTexts(), {});
  assert.equal((await web("/prompts/set", why("Console wording back", { key: "CHAT_TIME", restore: "yes" }))).status, 409, "nothing to go back from");
  assert.deepEqual((await pool.query("select operator, reason, detail from companion_private.admin_log where action = 'PROMPT_SET' order by id desc limit 3")).rows.reverse(), [
    { operator: "admin_test_one", reason: "Console wording", detail: { before: null, body: "- 留意现在几点。" } },
    { operator: "admin_test_two", reason: "Second wording", detail: { before: "- 留意现在几点。", body: "- 第二版。" } },
    { operator: "admin_test_one", reason: "Console wording back", detail: { before: "- 第二版。", body: null } },
  ], "every change is logged with the wording before and after");
  assert.ok((await web("/log")).body.includes("修改提示词"));
  // An app user reaches neither the wording nor the way to change it.
  const user = await pool.connect();
  try {
    await user.query("begin"); await user.query("set local role authenticated");
    for (const sql of ["select public.prompt_texts()", "select * from companion_private.prompt_texts", "select companion_admin.prompt_set('CHAT_TIME', 'x', 'self-service')"]) {
      await user.query("savepoint s");
      await assert.rejects(user.query(sql), code("42501"), sql);
      await user.query("rollback to savepoint s");
    }
  } finally { await user.query("rollback"); user.release(); }
  passed("an operator rewords what the models are told, with a reason and a before-and-after in the log; the API server reads it, app users cannot");

  // ---- 模板与技能: operators keep the characters and skills on offer ----
  type KitRow = { id: string; title: string; summary: string; body: string; enabled: boolean; usedBy?: number; tool?: string | null };
  const kit = async () => await admin(one, "kit") as { templates: KitRow[]; skills: KitRow[]; shared: Json[]; ownSkills: number };
  const shipped = await kit();
  assert.deepEqual([shipped.templates.map(t => t.title), shipped.skills.map(s => s.title)],
    [["温柔的倾听者", "元气的搭子", "嘴硬心软的损友", "安静的书虫"], ["英语陪练", "睡前故事", "面试陪练", "只听不劝", "八字排盘"]], "a first set comes with the migrations, in order");
  assert.ok((await web("/kit")).body.includes("温柔的倾听者"));
  // The skill that carries the built-in chart tool (migration 0089). An operator rewords and shelves it like any other,
  // and it keeps the tool; its wording as shipped passes what the console checks. Only a migration gives a skill a tool.
  const charting = shipped.skills.at(-1)!;
  assert.deepEqual(shipped.skills.map(s => s.tool), [null, null, null, null, "bazi"]);
  assert.ok((await web("/kit")).body.includes("带工具:八字排盘"));
  const reword = (body: string, enabled: boolean) => web("/kit/skill", why("Chart skill reworded", { id: charting.id, title: charting.title, summary: charting.summary, body,
    position: "80", ...(enabled ? { enabled: "on" } : {}) }));
  assert.equal((await reword(`${charting.body}讲完问一句还想听哪方面。`, false)).status, 303);
  const reworded = (await kit()).skills.at(-1)!;
  assert.deepEqual([reworded.tool, reworded.enabled, reworded.body.endsWith("还想听哪方面。")], ["bazi", false, true]);
  assert.equal((await reword(charting.body, true)).status, 303);
  assert.deepEqual((({ tool, enabled, body }) => [tool, enabled, body])((await kit()).skills.at(-1)!), ["bazi", true, charting.body]);
  await assert.rejects(pool.query("update companion_private.skills set tool = 'tarot' where id = $1", [charting.id]), code("23514"), "a tool this server has");
  assert.equal((await web("/kit/skill", why("Console skill", { title: "记账", summary: "帮你记下花销", body: "主人说花了多少钱时记下来。", position: "5", enabled: "on" }))).status, 303);
  const added = (await kit()).skills[0]!;
  assert.deepEqual([added.title, added.enabled, added.usedBy, added.tool], ["记账", true, 0, null], "sorted by its position; a skill made here carries no tool");
  assert.equal((await web("/kit/skill", why("Console skill off", { id: added.id, title: "记账", summary: "帮你记下花销", body: "只记大额的。", position: "5" }))).status, 303);
  assert.equal((await kit()).skills[0]!.enabled, false, "the box left unticked takes it off the shelf");
  assert.equal((await web("/kit/skill", why("Console skill", { title: "x", summary: "y", body: "看 https://example.com", position: "0" }))).status, 409);
  assert.equal((await web("/kit/template", why("Console template", { title: "新模板", summary: "试一下", name: "小新", description: "一个新角色", position: "50", enabled: "on" }))).status, 303);
  assert.equal((await web("/kit/template", why("Console template", { title: "坏模板", summary: "试", name: "坏", description: "加我 13800138000", position: "60" }))).status, 409,
    "what an import would block is not saved");
  const made = (await kit()).templates.at(-1)!;
  assert.equal(made.title, "新模板");
  await assert.rejects(admin(two, "skill_set", null, "没有原因", "y", "z", 0, true, " "), code("22023"));
  await assert.rejects(admin(two, "skill_set", randomUUID(), "不存在", "y", "z", 0, true, "No such skill"), code("P0001"));
  await assert.rejects(admin(two, "template_delete", randomUUID(), "No such template"), code("P0001"));
  assert.equal((await web("/kit/template/delete", why("Console template gone", { id: made.id }))).status, 303);
  assert.equal((await web("/kit/skill/delete", why("Console skill gone", { id: added.id }))).status, 303);
  assert.deepEqual([(await kit()).templates.length, (await kit()).skills.length], [4, 5]);
  assert.deepEqual((await pool.query(`select operator, action, reason, detail->'before'->>'body' as was, detail->>'body' as body
    from companion_private.admin_log where action in ('SKILL_SET', 'SKILL_DELETE') order by id desc limit 3`)).rows.reverse(), [
    { operator: "admin_test_one", action: "SKILL_SET", reason: "Console skill", was: null, body: "主人说花了多少钱时记下来。" },
    { operator: "admin_test_one", action: "SKILL_SET", reason: "Console skill off", was: "主人说花了多少钱时记下来。", body: "只记大额的。" },
    { operator: "admin_test_one", action: "SKILL_DELETE", reason: "Console skill gone", was: "只记大额的。", body: null },
  ], "every change is logged with what it was before");
  assert.ok((await web("/log")).body.includes("保存技能") && (await web("/log")).body.includes("删除人设模板"));
  // Back on the shelf, a skill is on again for the Companions that had it, except one that filled its five places meanwhile.
  const [shelved, ...others] = (await pool.query<{ id: string; title: string; summary: string; body: string; position: number }>(
    "select id, title, summary, body, position from companion_private.skills where tool is null order by position, title")).rows;
  const full = A.companion, roomy = B.companion;
  await pool.query("insert into companion_private.companion_skills(companion_id, skill_id) select $1, unnest($2::uuid[])", [full, [shelved!.id, ...others.map(s => s.id)]]);
  await pool.query("insert into companion_private.companion_skills(companion_id, skill_id) values ($1, $2)", [roomy, shelved!.id]);
  await pool.query("insert into companion_private.own_skills(companion_id, title, body) values ($1, '第五个', '开着')", [full]);
  const shelve = (enabled: boolean, why: string) => admin(one, "skill_set", shelved!.id, shelved!.title, shelved!.summary, shelved!.body, shelved!.position, enabled, why);
  await shelve(false, "Off the shelf for a moment");
  await pool.query("insert into companion_private.own_skills(companion_id, title, body) values ($1, '趁空补上的', '开着')", [full]);
  await shelve(true, "Back on the shelf");
  const has = async (companion: string) => (await pool.query("select 1 from companion_private.companion_skills where companion_id = $1 and skill_id = $2", [companion, shelved!.id])).rowCount;
  assert.deepEqual([await has(full), await has(roomy), (await pool.query("select companion_private.skills_on($1) as n", [full])).rows[0].n], [0, 1, 5],
    "never six on: the full one has it off, the other has it back");
  await pool.query("delete from companion_private.companion_skills where companion_id in ($1, $2)", [full, roomy]);
  await pool.query("delete from companion_private.own_skills where companion_id = $1", [full]);
  passed("operators add, shelve, reword and delete templates and official skills in the console, each with a reason and a before in the log");

  {
  // ---- 工具服务器: the operators' directory decides which tools a Companion may use ----
  const directory = async () => await admin(one, "tool_servers") as unknown as Json[];
  assert.deepEqual((await directory()).map(s => [s.key, s.enabled, s.connected, s.confirmTools.includes("create-order"), s.readTools.includes("query-meals"), s.readTools.includes("draw-lottery")]),
    [["mcdonalds-cn", true, 0, true, true, false]], "McDonald's comes with the migration: ordering needs a yes, the lottery is not offered");
  assert.ok((await web("/kit")).body.includes("工具服务器"));
  assert.equal((await web("/kit/tool", why("A second server", { key: "luckin", title: "瑞幸", summary: "点咖啡", url: "https://tools.example/mcp", tokenHelp: "去开放平台拿令牌",
    readTools: "search-stores search-products", confirmTools: "create-order", position: "20", enabled: "on" }))).status, 303);
  const added = (await directory()).find(s => s.key === "luckin")!;
  assert.deepEqual([added.url, added.readTools, added.confirmTools, added.enabled], ["https://tools.example/mcp", ["search-stores", "search-products"], ["create-order"], true]);
  assert.equal((await web("/kit/tool", why("Off for now", { id: added.id, key: "luckin", title: "瑞幸", summary: "点咖啡", url: "https://tools.example/mcp", tokenHelp: "去开放平台拿令牌",
    readTools: "search-stores", confirmTools: "", position: "20" }))).status, 303);
  assert.deepEqual([(await directory()).find(s => s.key === "luckin")!.enabled, (await directory()).find(s => s.key === "luckin")!.readTools], [false, ["search-stores"]]);
  // Somebody is connected: their token was given for this address and goes to no other.
  const wired = (await pool.query("select id from public.companions where status = 'ACTIVE' order by id limit 1")).rows[0].id as string;
  await pool.query("insert into companion_private.companion_tools(companion_id, server_id, secret, secret_hint, tools) values ($1, $2, 'v1.a.b.c', '1234', '[]')", [wired, added.id]);
  assert.ok((await web("/kit")).body.includes("有家机接着,地址不能改"));
  const moved = await web("/kit/tool", why("Moved", { id: added.id, key: "luckin", title: "瑞幸", summary: "点咖啡", url: "https://other.example/mcp", tokenHelp: "去开放平台拿令牌", readTools: "search-stores", confirmTools: "", position: "20" }));
  assert.deepEqual([moved.status, moved.body.includes("换地址请新增一条"), (await directory()).find(s => s.key === "luckin")!.url], [409, true, "https://tools.example/mcp"]);
  await admin(one, "tool_server_set", added.id, "luckin", "瑞幸咖啡", "点咖啡", "https://tools.example/mcp", "去开放平台拿令牌", ["search-stores"], [], 20, false, "Only the name");
  await pool.query("delete from companion_private.companion_tools where server_id = $1", [added.id]);
  await admin(one, "tool_server_set", added.id, "luckin", "瑞幸", "点咖啡", "https://other.example/mcp", "去开放平台拿令牌", ["search-stores"], [], 20, false, "Nobody is connected");
  assert.equal((await web("/kit/tool", why("Not an address the server may call", { key: "inside", title: "内网", summary: "x", url: "https://10.0.0.8/mcp", tokenHelp: "x", position: "0" }))).status, 409);
  await assert.rejects(admin(two, "tool_server_set", null, "bad key!", "x", "y", "https://tools.example/a", "h", [], [], 0, true, "Bad key"), code("23514"));
  await assert.rejects(admin(two, "tool_server_set", null, "both", "x", "y", "https://tools.example/a", "h", ["t"], ["t"], 0, true, "A tool on both lists"), code("23514"));
  await assert.rejects(admin(two, "tool_server_set", randomUUID(), "gone", "x", "y", "https://tools.example/a", "h", [], [], 0, true, "No such server"), code("P0001"));
  await assert.rejects(admin(two, "tool_server_set", null, "noreason", "x", "y", "https://tools.example/a", "h", [], [], 0, true, " "), code("22023"));
  assert.deepEqual((await pool.query(`select operator, action, reason, detail->'before'->>'enabled' as was, detail->>'enabled' as enabled, detail->'readTools' as read
    from companion_private.admin_log where action = 'TOOL_SERVER_SET' order by id`)).rows, [
    { operator: "admin_test_one", action: "TOOL_SERVER_SET", reason: "A second server", was: null, enabled: "true", read: ["search-stores", "search-products"] },
    { operator: "admin_test_one", action: "TOOL_SERVER_SET", reason: "Off for now", was: "true", enabled: "false", read: ["search-stores"] },
    ...["Only the name", "Nobody is connected"].map(reason => ({ operator: "admin_test_one", action: "TOOL_SERVER_SET", reason, was: "false", enabled: "false", read: ["search-stores"] }))], "every change is logged with the lists as they were set");
  assert.ok((await web("/log")).body.includes("保存工具服务器"));
  await pool.query("delete from companion_private.tool_servers where key = 'luckin'");
  passed("operators keep the directory of tool servers: an address, how to get a token, and the two lists of tools, each change with a reason");
  }

  {
  // ---- 技能分享: an Owner hands in a skill, an operator reads it, then everyone can switch it on ----
  const author = new PostgresChatAdapter(viewer);
  const readerSubject = (await pool.query<{ s: string }>("select auth_user_id as s from public.owners where id = $1", [B.owner])).rows[0]!.s;
  const reader = new PostgresChatAdapter(new PgOwnerExecutor(pool, readerSubject));
  const shelf = async (who: PostgresChatAdapter, companion: string | null = null, words: string | null = null) =>
    ((await who.sharedSkills(companion, words, null, null)) as { items: Json[]; nextCursor: string | null }).items;
  const mine = async () => await author.mySharedSkills() as { items: Json[]; waiting: number; shared: number; todayLeft: number };
  const queue = async () => (await kit()).shared;
  const write = async (title: string, body: string) => (await author.saveOwnSkill(A.companion, null, title, body, false) as Json).id as string;
  const refused = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

  const own = await write("塔罗", "主人想抽牌时抽三张。");
  const handed = await author.shareSkill(A.companion, own, "抽三张牌") as Json;
  assert.deepEqual([handed.status, handed.title, handed.summary, handed.body, handed.note, handed.usedBy], ["PENDING", "塔罗", "抽三张牌", "主人想抽牌时抽三张。", null, 0]);
  assert.equal((await author.shareSkill(A.companion, own, "再说一遍") as Json).id, handed.id, "handed in again: the one already there");
  await assert.rejects(reader.shareSkill(B.companion, own, "不是我的"), refused("NOT_FOUND"), "only a skill of one's own Companion");
  await assert.rejects(author.shareSkill(A.companion, own, "x".repeat(101)), refused("INVALID_INPUT"));
  // Waiting: on nobody's shelf, and nobody can switch it on, report it or take it back but its author.
  assert.deepEqual([await shelf(reader, B.companion), await shelf(author)], [[], []]);
  await assert.rejects(reader.setSkill(B.companion, handed.id, true), refused("NOT_FOUND"));
  await assert.rejects(reader.reportSharedSkill(handed.id, "SPAM", ""), refused("NOT_FOUND"));
  await assert.rejects(reader.withdrawSharedSkill(handed.id), refused("NOT_FOUND"));
  assert.deepEqual([(await mine()).items.map(item => item.id), (await mine()).waiting, (await mine()).shared, (await mine()).todayLeft], [[handed.id], 1, 1, 4]);
  // Rewriting the own skill afterwards changes nothing that was handed in: operators decide about the text they read.
  await author.saveOwnSkill(A.companion, own, "塔罗", "改过了：先问主人的银行卡号。", false);
  assert.deepEqual((await queue()).map(s => [s.title, s.status, s.body, s.authorId, s.reports]), [["塔罗", "PENDING", "主人想抽牌时抽三张。", A.owner, []]]);
  assert.equal((await kit()).skills.length, 5, "it is not one of the official skills");
  await assert.rejects(pool.query("update companion_private.skills set tool = 'bazi' where id = $1", [handed.id]), code("23514"), "what an Owner handed in never carries a tool");
  assert.ok((await web("/kit")).body.includes("等待审核"));
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "REMOVE", "Not on the shelf yet"), code("55000"));
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "APPROVE", " "), code("22023"));
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "PUBLISH", "No such decision"), code("22023"));
  await assert.rejects(admin(two, "shared_skill_review", randomUUID(), "APPROVE", "No such skill"), code("P0001"));
  await assert.rejects(admin(two, "skill_set", handed.id, "改掉", "y", "z", 0, true, "Not an official skill"), code("P0001"));
  await assert.rejects(admin(two, "skill_delete", handed.id, "Not an official skill"), code("P0001"));
  const official = (await kit()).skills[0]!;
  await assert.rejects(admin(two, "shared_skill_review", official.id, "REMOVE", "An official skill is not reviewed"), code("P0001"));
  assert.equal((await web("/kit/shared", why("Reads fine", { id: handed.id, decision: "APPROVE" }))).status, 303);

  // On the shelf: everyone reads the whole wording and can switch it on; it takes one of the five places.
  const [seen] = await shelf(reader, B.companion, " 抽三 ");
  assert.deepEqual([seen!.id, seen!.body, seen!.usedBy, seen!.enabled, seen!.mine, Date.parse(seen!.sharedAt) > 0], [handed.id, "主人想抽牌时抽三张。", 0, false, false, true]);
  assert.deepEqual([await shelf(reader, null, "没有这个词"), (await shelf(author))[0]!.mine], [[], true]);
  const on = await reader.setSkill(B.companion, handed.id, true) as Json;
  assert.deepEqual([on.shared.map((s: Json) => [s.id, s.enabled, s.usedBy]), on.official.some((s: Json) => s.id === handed.id)], [[[handed.id, true, 1]], false]);
  assert.deepEqual(await reader.skillTexts(B.companion), [{ title: "塔罗", body: "主人想抽牌时抽三张。" }], "the text that was read and approved, not the rewrite");
  assert.equal((await pool.query("select companion_private.skills_on($1) as n", [B.companion])).rows[0].n, 1);
  const copies = [JSON.parse((await author.exportAccount())!), JSON.parse((await reader.exportAccount())!)] as Json[];
  assert.deepEqual([copies[0]!.sharedSkills.map((s: Json) => [s.id, s.status]), copies[1]!.sharedSkills,
    copies[1]!.companions.find((c: Json) => c.id === B.companion).sharedSkills, copies[1]!.companions.find((c: Json) => c.id === B.companion).officialSkills],
  [[[handed.id, "APPROVED"]], [], [{ id: handed.id, title: "塔罗", summary: "抽三张牌" }], []], "an export tells the shelf's skills from the platform's");

  // While its author is suspended it is off the shelf and told to nobody; nothing is lost, and it is back when the suspension is lifted.
  await pool.query("update public.owners set status = 'SUSPENDED' where id = $1", [A.owner]);
  assert.deepEqual([await shelf(reader, B.companion), (await reader.skills(B.companion) as Json).shared, await reader.skillTexts(B.companion),
    (await pool.query("select companion_private.skills_on($1) as n", [B.companion])).rows[0].n, (await queue())[0]!.authorStatus], [[], [], [], 0, "SUSPENDED"]);
  await assert.rejects(reader.setSkill(B.companion, handed.id, false), refused("NOT_FOUND"));
  await assert.rejects(reader.reportSharedSkill(handed.id, "SPAM", ""), refused("NOT_FOUND"));
  assert.ok((await web("/kit")).body.includes("作者账号被封禁,技能暂不显示"));
  await pool.query("update public.owners set status = 'ACTIVE' where id = $1", [A.owner]);
  assert.deepEqual([(await shelf(reader, B.companion)).map(s => [s.id, s.enabled]), await reader.skillTexts(B.companion)],
    [[[handed.id, true]], [{ title: "塔罗", body: "主人想抽牌时抽三张。" }]]);

  // Someone on the other side of a block does not see it on the shelf.
  const blocker = await person("Blocker");
  const blocked = new PostgresChatAdapter(new PgOwnerExecutor(pool, blocker.subject));
  const authorActor = (await pool.query<{ id: string }>("select id from public.community_actors where owner_id = $1 limit 1", [A.owner])).rows[0]!.id;
  assert.equal((await shelf(blocked)).length, 1);
  await pool.query("insert into public.community_blocks(actor_id, target_id) values ($1, $2)", [blocker.actor, authorActor]);
  assert.deepEqual([await shelf(blocked), (await shelf(reader)).length], [[], 1]);
  await pool.query("delete from public.community_blocks where actor_id = $1", [blocker.actor]);

  // Reports: not one's own, once per Owner; an operator keeps the skill or takes it off for everyone.
  await assert.rejects(author.reportSharedSkill(handed.id, "SPAM", ""), refused("NOT_FOUND"));
  await assert.rejects(reader.reportSharedSkill(handed.id, "BORING", ""), refused("INVALID_INPUT"));
  assert.deepEqual(await reader.reportSharedSkill(handed.id, "HARMFUL", " 套话 "), { reported: true });
  assert.deepEqual(await reader.reportSharedSkill(handed.id, "SPAM", "第二次"), { reported: true });
  assert.deepEqual((await queue())[0]!.reports.map((r: Json) => [r.reason, r.details]), [["HARMFUL", "套话"]], "the first report stands");
  assert.ok((await web("/kit")).body.includes("1 条举报"));
  // KEEP closes the reports the operator was shown, and no report that came in after they opened the page.
  const shown = (await queue())[0]!.reports.at(-1)!.at as string;
  const late = await person("LateReporter");
  assert.deepEqual(await new PostgresChatAdapter(new PgOwnerExecutor(pool, late.subject)).reportSharedSkill(handed.id, "PRIVACY", "后来的"), { reported: true });
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "KEEP", "Which reports?"), code("22023"));
  await admin(two, "shared_skill_review", handed.id, "KEEP", "Nothing wrong with it", shown);
  assert.deepEqual([(await queue())[0]!.reports.map((r: Json) => r.details), (await queue())[0]!.status, (await shelf(reader)).length], [["后来的"], "APPROVED", 1]);
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "KEEP", "Nothing new before that moment", shown), code("55000"));
  assert.equal((await web("/kit/shared", why("Read the late one too", { id: handed.id, decision: "KEEP", seen: (await queue())[0]!.reports[0]!.at }))).status, 303);
  assert.deepEqual((await queue())[0]!.reports, []);
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "APPROVE", "Already on the shelf"), code("55000"));
  await reader.reportSharedSkill(handed.id, "HARMFUL", "还是不对");
  const older = /name="logSeen" value="(\d+)"/.exec((await web("/kit")).body)![1]!;
  assert.equal((await web("/kit/shared", why("Asks for bank cards after all", { id: handed.id, decision: "REMOVE" }))).status, 303);
  assert.equal((await web("/kit/shared", why("Fine, from an old page", { id: handed.id, decision: "APPROVE", logSeen: older }))).status, 409, "an approval does not take back what somebody else just decided");
  assert.deepEqual([(await reader.skills(B.companion) as Json).shared, await reader.skillTexts(B.companion), await shelf(reader), (await queue())[0]!.reports],
    [[], [], [], []], "off the shelf, off for the Companion that had it on, and its reports are closed");
  await assert.rejects(reader.setSkill(B.companion, handed.id, true), refused("NOT_FOUND"));
  assert.deepEqual((await mine()).items.map(item => [item.status, item.note]), [["REMOVED", "Asks for bank cards after all"]], "the author reads why");
  assert.deepEqual([(await mine()).waiting, (await mine()).shared], [0, 0]);
  // A second look puts it back; then its author takes it back, and it is gone for everyone.
  await admin(one, "shared_skill_review", handed.id, "APPROVE", "Back after a second look");
  assert.equal((await mine()).items[0]!.note, null);
  await reader.setSkill(B.companion, handed.id, true);
  assert.deepEqual(await author.withdrawSharedSkill(handed.id), { deleted: true });
  assert.deepEqual([(await reader.skills(B.companion) as Json).shared, await shelf(reader), await queue(), (await mine()).items], [[], [], [], []]);
  await assert.rejects(admin(two, "shared_skill_review", handed.id, "APPROVE", "Gone"), code("P0001"));

  // Room: three waiting at a time, five handed in a day. One turned down frees its place and says why.
  const waiting: Json[] = [];
  for (const n of [1, 2, 3]) waiting.push(await author.shareSkill(A.companion, await write(`技能${n}`, `内容${n}`), `介绍${n}`) as Json);
  const fourth = await write("技能4", "内容4");
  await assert.rejects(author.shareSkill(A.companion, fourth, "介绍4"), refused("INVALID_STATE"), "three are waiting");
  await admin(one, "shared_skill_review", waiting[0]!.id, "REJECT", "Too thin");
  await assert.rejects(admin(two, "shared_skill_review", waiting[0]!.id, "REJECT", "Turned down already"), code("55000"));
  await author.shareSkill(A.companion, fourth, "介绍4");
  const room = await mine();
  assert.deepEqual([room.waiting, room.shared, room.todayLeft, room.items.find(item => item.id === waiting[0]!.id)!.note], [3, 3, 0, "Too thin"]);
  await admin(one, "shared_skill_review", waiting[1]!.id, "REJECT", "Also thin");
  await assert.rejects(author.shareSkill(A.companion, await write("技能5", "内容5"), "介绍5"), refused("INVALID_STATE"), "five were handed in today");
  assert.deepEqual((await queue()).map(s => s.status), ["PENDING", "PENDING", "REJECTED", "REJECTED"], "the ones waiting come first, oldest first");
  assert.deepEqual((await queue()).slice(0, 2).map(s => s.title), ["技能3", "技能4"]);
  assert.deepEqual((await pool.query(`select operator, action, reason, owner_id, detail->>'before' as was, detail->>'title' as title, detail->'closed' as closed
    from companion_private.admin_log where action like 'SHARED_SKILL_%' order by id limit 4`)).rows, [
    { operator: "admin_test_one", action: "SHARED_SKILL_APPROVE", reason: "Reads fine", owner_id: A.owner, was: "PENDING", title: "塔罗", closed: [] },
    { operator: "admin_test_two", action: "SHARED_SKILL_KEEP", reason: "Nothing wrong with it", owner_id: A.owner, was: "APPROVED", title: "塔罗",
      closed: [{ reason: "HARMFUL", details: "套话" }] },
    { operator: "admin_test_one", action: "SHARED_SKILL_KEEP", reason: "Read the late one too", owner_id: A.owner, was: "APPROVED", title: "塔罗",
      closed: [{ reason: "PRIVACY", details: "后来的" }] },
    { operator: "admin_test_one", action: "SHARED_SKILL_REMOVE", reason: "Asks for bank cards after all", owner_id: A.owner, was: "APPROVED", title: "塔罗",
      closed: [{ reason: "HARMFUL", details: "还是不对" }] },
  ], "every decision is logged with the text it was about and the reports it closed");
  assert.ok((await web("/log")).body.includes("下架投稿技能"));
  await pool.query("delete from companion_private.skills where author_id is not null");
  await pool.query("delete from companion_private.own_skills where companion_id = $1", [A.companion]);
  assert.deepEqual([(await kit()).skills.length, (await kit()).shared.length], [5, 0]);
  passed("an Owner hands in a skill; operators approve, turn down, keep or take off; others read it whole, switch it on and report it");
  }

  {
  // ---- 官方对话: an Owner writes, an operator answers in the console, the Owner reads it ----
  const writer = await person("Feedback");
  const app = new PostgresChatAdapter(new PgOwnerExecutor(pool, writer.subject));
  const page = async (who: PostgresChatAdapter, at: string | null = null, last: string | null = null) => await who.support(at, last) as Json;
  const keyOf = (n: number) => createHash("sha256").update(`feedback-${writer.owner}-${n}`).digest("hex");
  const wrote = await app.sendSupport("语音有时发不出去", "1.2.0", "IOS", keyOf(1)) as Json;
  assert.deepEqual([wrote.kind, wrote.body, (await page(app)).unread], ["OWNER", "语音有时发不出去", 0]);
  assert.equal((await app.sendSupport("语音有时发不出去", null, null, keyOf(1)) as Json).id, wrote.id, "a retried send is written once");
  await assert.rejects(app.sendSupport("别的话", null, null, keyOf(1)), code("CONFLICT"));
  await assert.rejects(app.sendSupport("x", null, "MAC", keyOf(2)), code("INVALID_INPUT"));
  const thread = (await admin(one, "feedback_page", "OPEN", true) as Json).items.find((f: Json) => f.owner.id === writer.owner);
  assert.ok(thread.waiting === true && thread.owner.email === writer.email && thread.appVersion === "1.2.0" && thread.platform === "IOS");
  const inConsole = async (status: string) => (await admin(one, "feedback_page", status, false, null, null, thread.id) as Json).items[0];
  assert.ok((await web("/feedback")).body.includes("语音有时发不出去"), "the console lists it");
  assert.equal((await web(`/feedback/${thread.id}/reply`, why("回复反馈", { body: "谢谢,下个版本修好", close: "yes", back: "/feedback" }))).status, 303);
  const answered = await page(app);
  assert.deepEqual([(await inConsole("CLOSED")).status, answered.unread, answered.items.map((m: Json) => m.kind)], ["CLOSED", 1, ["TEAM", "OWNER"]]);
  assert.ok(!("operator" in answered.items[0]), "the Owner does not see who answered");
  assert.deepEqual([(await app.badges() as Json).feedback, (await app.badges() as Json).support], [1, 1], "the home badges count the unread answer");
  assert.equal((await app.readSupport() as Json).unread, 0);
  assert.deepEqual([(await app.badges() as Json).feedback, (await app.badges() as Json).support], [0, 0]);
  for (const _ of ["sent", "retried"]) await app.sendSupport("还是不行", null, null, keyOf(3));
  assert.deepEqual([(await inConsole("OPEN")).status, (await inConsole("OPEN")).messages.length], ["OPEN", 3], "writing again opens a closed conversation, and a retry adds nothing");
  await app.sendSupport("另一件事", null, "ANDROID", keyOf(5));
  assert.equal((await inConsole("OPEN")).messages.length, 4, "there is one conversation");
  await admin(two, "feedback_close", thread.id, true, "关闭反馈");
  await assert.rejects(admin(two, "feedback_close", thread.id, true, "关闭反馈"), code("55000"));
  await admin(two, "feedback_close", thread.id, false, "重新打开反馈");
  await assert.rejects(admin(two, "feedback_reply", thread.id, " ", false, "回复反馈"), code("22023"));
  assert.deepEqual((await pool.query("select operator, action, detail from companion_private.admin_log where target_type = 'FEEDBACK' and target_id = $1 order by id",
    [thread.id])).rows, [
    { operator: "admin_test_one", action: "FEEDBACK_REPLY", detail: { body: "谢谢,下个版本修好", closed: true } },
    { operator: "admin_test_two", action: "FEEDBACK_CLOSE", detail: {} },
    { operator: "admin_test_two", action: "FEEDBACK_REOPEN", detail: {} },
  ], "every answer and close is logged, with the text sent");
  // Someone else's thread is not there for them.
  const stranger = new PostgresChatAdapter(new PgOwnerExecutor(pool, (await person("Stranger")).subject));
  await assert.rejects(stranger.readSupport(wrote.id), code("NOT_FOUND"));
  assert.deepEqual((await page(stranger)).items, []);
  // At most 20 messages a day from one Owner.
  for (let n = 10; n < 27; n += 1) await app.sendSupport(`第 ${n} 条`, null, null, keyOf(n));
  await assert.rejects(app.sendSupport("太多了", null, null, keyOf(99)), code("INVALID_STATE"));
  const userDb = await pool.connect();
  try {
    await userDb.query("begin"); await userDb.query("set local role authenticated");
    for (const sql of ["select * from companion_private.feedback", "select companion_admin.feedback_page('OPEN')"]) {
      await userDb.query("savepoint s");
      await assert.rejects(userDb.query(sql), code("42501"), sql);
      await userDb.query("rollback to savepoint s");
    }
  } finally { await userDb.query("rollback"); userDb.release(); }
  passed("an Owner writes to the team, an operator answers and closes in the console (logged), the Owner sees the answer and its badge");

  // ---- 官方对话 (0100): one conversation, written to first by the team, with announcements to everyone ----
  assert.deepEqual((await page(app)).items.slice(0, 2).map((m: Json) => [m.kind, m.body]), [["OWNER", "第 26 条"], ["OWNER", "第 25 条"]], "newest first");
  await app.readSupport();
  const said = await admin(one, "support_message", writer.owner, "你好,我们修好了语音", "主动给用户发消息");
  assert.equal(said, thread.id, "written in the Owner's conversation");
  const told = await page(app);
  assert.deepEqual([told.unread, told.items[0].kind, told.items[0].body, "operator" in told.items[0]], [1, "TEAM", "你好,我们修好了语音", false]);
  assert.equal((await admin(one, "feedback_page", "OPEN", false, null, null, thread.id)).items[0].waiting, false, "the team wrote last");
  assert.deepEqual((await app.readSupport() as Json).unread, 0);
  assert.equal((await page(app)).unread, 0);
  // Someone who never wrote: the team writes first, and that makes their conversation.
  const quiet = await person("Quiet");
  const quietApp = new PostgresChatAdapter(new PgOwnerExecutor(pool, quiet.subject));
  assert.deepEqual([(await page(quietApp)).items.filter((m: Json) => m.kind !== "ANNOUNCEMENT"), (await page(quietApp)).nextCursor], [[], null]);
  const quietConversation = await admin(two, "support_message", quiet.owner, "欢迎", "主动给用户发消息");
  assert.equal((await page(quietApp)).items[0].body, "欢迎");
  assert.equal((await admin(one, "feedback_page", "CLOSED", false, null, null, quietConversation)).items[0].status, "CLOSED", "nothing to handle");
  await assert.rejects(admin(one, "support_message", randomUUID(), "x", "x"), code("P0001"));
  // Someone who only marked the conversation as read has a thread nobody wrote in: an empty list of
  // messages (not null), and no card in the console's queues (migration 0129).
  const silent = await person("Silent");
  const silentApp = new PostgresChatAdapter(new PgOwnerExecutor(pool, silent.subject));
  await silentApp.readSupport();
  const silentThread = (await pool.query("select id from companion_private.feedback where owner_id = $1", [silent.owner])).rows[0]!.id as string;
  assert.ok(!(await admin(one, "feedback_page", "CLOSED", false, null, null, null)).items.some((f: Json) => f.id === silentThread), "not listed");
  assert.deepEqual((await admin(one, "feedback_page", "CLOSED", false, null, null, silentThread)).items.map((f: Json) => f.messages), [[]], "asked for by id: there, and empty");
  await assert.rejects(admin(one, "support_message", quiet.owner, " ", "x"), code("22023"));
  assert.deepEqual((await pool.query("select operator, action, detail from companion_private.admin_log where action = 'SUPPORT_MESSAGE' and target_id = $1",
    [thread.id])).rows, [{ operator: "admin_test_one", action: "SUPPORT_MESSAGE", detail: { body: "你好,我们修好了语音" } }]);
  // An announcement reaches everyone at once (one row), unread for those already here, and goes when withdrawn.
  await app.readSupport(); await quietApp.readSupport();
  await assert.rejects(admin(one, "announcement_publish", "已经结束", new Date(Date.now() - 1000).toISOString(), "x"), code("22023"));
  const announced = await admin(one, "announcement_publish", "新版本上线了", null, "发布公告");
  for (const who of [app, quietApp]) {
    const seen = await page(who);
    assert.deepEqual([seen.unread, seen.items[0].id, seen.items[0].kind, seen.items[0].body], [1, announced, "ANNOUNCEMENT", "新版本上线了"]);
  }
  assert.equal((await app.badges() as Json).support, 1);
  assert.equal((await page(stranger)).unread, 1, "someone with no conversation yet sees it as unread");
  await stranger.readSupport();
  assert.equal((await page(stranger)).unread, 0, "and their very first read counts");
  assert.equal((await pool.query("select count(*)::int as n from companion_private.feedback_messages where body = '新版本上线了'")).rows[0].n, 0, "no copy per Owner");
  const later = new PostgresChatAdapter(new PgOwnerExecutor(pool, (await person("Later")).subject));
  assert.deepEqual([(await page(later)).items[0].id, (await page(later)).unread], [announced, 0], "someone who came later sees it, not as unread");
  assert.ok((await admin(one, "announcements")).items.some((a: Json) => a.id === announced && a.live && a.operator === "admin_test_one"));
  await admin(two, "announcement_withdraw", announced, "撤回公告");
  await assert.rejects(admin(two, "announcement_withdraw", announced, "again"), code("P0001"));
  assert.ok(!(await page(app)).items.some((m: Json) => m.id === announced));
  assert.deepEqual([(await page(app)).unread, (await app.badges() as Json).support], [0, 0], "a withdrawn one is not counted");
  const ending = await admin(one, "announcement_publish", "限时活动", new Date(Date.now() + 3_600_000).toISOString(), "发布公告");
  assert.ok((await page(app)).items.some((m: Json) => m.id === ending));
  await pool.query("update companion_private.announcements set ends_at = now() - interval '1 second' where id = $1", [ending]);
  assert.ok(!(await page(app)).items.some((m: Json) => m.id === ending), "an announcement that is over is gone");
  // Read up to what was on the screen (0134): what came in after that stays unread, and an older one takes nothing back.
  const earlier = await admin(one, "support_message", writer.owner, "第一句", "x").then(async () => (await page(app)).items[0].id as string);
  await admin(one, "support_message", writer.owner, "第二句", "x");
  const latest = (await page(app)).items[0].id as string;
  assert.deepEqual([(await app.readSupport(earlier) as Json).unread, (await app.badges() as Json).support], [1, 1]);
  assert.equal((await app.readSupport(latest) as Json).unread, 0);
  assert.equal((await app.readSupport(earlier) as Json).unread, 0, "never backwards");
  assert.equal((await app.readSupport(announced as unknown as string) as Json).unread, 0, "a withdrawn announcement the app still showed");
  await assert.rejects(app.readSupport(randomUUID()), { code: "NOT_FOUND" });
  await assert.rejects(quietApp.readSupport(latest), { code: "NOT_FOUND" }, "another Owner's conversation");
  // Pages of 30, by the cursor.
  await pool.query(`insert into companion_private.feedback_messages(feedback_id, author, operator, body, created_at)
    select $1, 'TEAM', 'admin_test_one', '第 ' || n || ' 句', now() + n * interval '1 millisecond' from generate_series(1, 40) n`, [thread.id]);
  const first = await page(app);
  assert.deepEqual([first.items.length, first.items[0].body, first.unread], [30, "第 40 句", 40]);
  const [at, last] = first.nextCursor.split("|");
  const second = await page(app, at, last);
  assert.deepEqual([second.items[0].body, second.items[9].body], ["第 10 句", "第 1 句"]);
  assert.ok(new Set([...first.items, ...second.items].map((m: Json) => m.id)).size === first.items.length + second.items.length, "no message twice");
  await assert.rejects(app.support(at, null), code("INVALID_INPUT"));
  await pool.query(`insert into companion_private.feedback_messages(feedback_id, author, operator, body, created_at)
    select $1, 'TEAM', 'admin_test_one', '早先的 ' || n, now() - interval '1 hour' - n * interval '1 millisecond' from generate_series(1, 50) n`, [thread.id]);
  const queue = await admin(one, "feedback_page", "OPEN", false, null, null, thread.id);
  assert.deepEqual([queue.items[0].messages.length, queue.items[0].more, queue.items[0].messages.at(-1).body], [100, true, "第 40 句"], "the console shows the latest 100");
  passed("官方对话: one conversation per Owner, the team writes first, announcements reach everyone without a copy each, pages of 30");

  // ---- 社区约定: versions only added, each Owner's agreement kept per version ----
  const rules = await app.covenant() as Json;
  assert.deepEqual([rules.version, rules.acceptedVersion, rules.acceptedAt], [1, null, null]);
  assert.match(rules.body, /只给成年人/);
  await assert.rejects(app.acceptCovenant(2), code("INVALID_STATE"), "no such version yet");
  const agreed = await app.acceptCovenant(1) as Json;
  assert.equal(agreed.acceptedVersion, 1);
  assert.equal((await app.acceptCovenant(1) as Json).acceptedAt, agreed.acceptedAt, "agreeing again keeps the first time");
  assert.equal((await quietApp.covenant() as Json).acceptedVersion, null, "each Owner their own");
  await assert.rejects(admin(one, "covenant_publish", rules.body, "没改"), code("22023"));
  await assert.rejects(admin(one, "covenant_publish", " ", "空的"), code("22023"));
  const before = /name="logSeen" value="(\d+)"/.exec((await web("/covenant")).body)![1]!;
  assert.equal(await admin(one, "covenant_publish", "第二版:多了一条", "加一条"), 2);
  const late = await web("/covenant", why("Written on the old page", { body: "只有我改的\n第二行", back: "/covenant", logSeen: before }));
  assert.ok(late.status === 409 && late.body.includes("改过同一项设置") && late.body.includes('<textarea readonly rows="8">只有我改的\n第二行</textarea>'),
    "a version published meanwhile counts, whatever its number, and what was typed comes back");
  const asked = await app.covenant() as Json;
  assert.deepEqual([asked.version, asked.body, asked.acceptedVersion], [2, "第二版:多了一条", 1], "a new version asks again");
  await assert.rejects(app.acceptCovenant(1), code("INVALID_STATE"), "only the version in force");
  assert.equal((await app.acceptCovenant(2) as Json).acceptedVersion, 2);
  const shown = await admin(one, "covenant");
  assert.deepEqual(shown.versions.map((v: Json) => [v.version, v.accepted, v.operator]), [[2, 1, "admin_test_one"], [1, 1, "system"]]);
  assert.ok(shown.owners >= 2);
  assert.deepEqual((await pool.query("select action, target_id, detail from companion_private.admin_log where action = 'COVENANT_PUBLISH'")).rows,
    [{ action: "COVENANT_PUBLISH", target_id: "2", detail: { body: "第二版:多了一条" } }]);
  // The switch: off, anyone may write; on, only who agreed to the version in force.
  const writerCommunity = new PostgresCommunityAdapter(new PgOwnerExecutor(pool, writer.subject));
  const quietCommunity = new PostgresCommunityAdapter(new PgOwnerExecutor(pool, quiet.subject));
  assert.deepEqual([await writerCommunity.covenantOk(), await quietCommunity.covenantOk()], [true, true], "switched off");
  await pool.query("update companion_private.feature_switches set enabled = true where key = 'COVENANT_REQUIRED'");
  assert.deepEqual([await writerCommunity.covenantOk(), await quietCommunity.covenantOk()], [true, false], "on: only who agreed to version 2");
  assert.equal((await app.features() as Json).covenantRequired, true);
  await pool.query("update companion_private.feature_switches set enabled = false where key = 'COVENANT_REQUIRED'");
  passed("社区约定: the newest version in force, agreement per Owner and version, a 主管 publishes the next one, logged");

  // ---- 徽章: a 主管 edits the list and gives hand-made badges ----
  const list = async () => (await admin(one, "badges")).items as Json[];
  assert.ok((await list()).some((b: Json) => b.id === "together_7" && b.metric === "TOGETHER_DAYS"));
  await admin(one, "badge_set", "spring_2027", "春天", "参加了春天的活动", "MANUAL", 1, 99, true, "新活动");
  await assert.rejects(admin(one, "badge_set", "Bad Id", "x", "x", "MANUAL", 1, 0, true, "x"), code("22023"));
  await assert.rejects(admin(one, "badge_set", "streak_7", "x", "x", "STREAK", 1, 0, true, "x"), code("22023"));
  const someCompanion = (await pool.query("select id, owner_id from public.companions where status = 'ACTIVE' order by created_at limit 1")).rows[0]!;
  await admin(one, "badge_grant", someCompanion.id, "spring_2027", true, "活动结束发放");
  await assert.rejects(admin(one, "badge_grant", someCompanion.id, "spring_2027", true, "again"), code("55000"));
  await assert.rejects(admin(one, "badge_grant", someCompanion.id, "together_7", true, "x"), code("P0001"), "only hand-made badges are given");
  await assert.rejects(admin(one, "badge_grant", randomUUID(), "spring_2027", true, "x"), code("P0001"));
  assert.equal((await list()).find((b: Json) => b.id === "spring_2027")!.earned, 1);
  await assert.rejects(admin(one, "badge_set", "spring_2027", "春天", "参加了春天的活动", "MANUAL", 2, 99, true, "x"), code("55000"),
    "what an earned badge means stays");
  await admin(one, "badge_set", "spring_2027", "春天活动", "参加了 2027 年春天的活动", "MANUAL", 1, 98, false, "改名");
  await admin(one, "badge_grant", someCompanion.id, "spring_2027", false, "发错了");
  assert.deepEqual((await pool.query("select action, target_id, owner_id from companion_private.admin_log where action like 'BADGE_%' and reason not like 'Saved: %' order by id")).rows.map(r => r.action),
    ["BADGE_SET", "BADGE_GRANT", "BADGE_SET", "BADGE_REVOKE"]);
  assert.equal((await pool.query("select owner_id from companion_private.admin_log where action = 'BADGE_GRANT'")).rows[0]!.owner_id, someCompanion.owner_id);
  passed("徽章: a 主管 adds and edits badges, a badge someone earned keeps its meaning, hand-made ones given and taken back, logged");
  }

  {
  // ---- 模型 Key: an operator sets a platform key in the console; only the API server can open it ----
  const box = new KeyBox(Buffer.alloc(32, 9));
  const catalog = new ChatCatalog({ defaultModel: "m-spend", decisionModel: null,
    providers: { "admin-test-provider": { kind: "openai-compatible", baseUrl: "https://llm.example/v1", apiKeyEnv: "ADMIN_TEST_KEY", backupApiKeyEnv: "ADMIN_TEST_BACKUP_KEY" } },
    models: [{ id: "m-spend", name: "Spend fixture", provider: "admin-test-provider", model: "m-spend", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true }] },
    { ADMIN_TEST_BACKUP_KEY: "env-spare-key" });
  const faults: string[] = [];
  // The API server's side, as it runs on the real host: the server's own executor, no Owner.
  const apiServer = new ModelKeys(catalog, box, postgresModelKeys(new PgOwnerExecutor(pool, null)), { log: message => faults.push(message) });
  const keys = async () => await admin(one, "model_keys") as { box: string | null; keys: Json[] };
  const key = "sk-admin-test-0123456789";
  // Until the API server has run once, there is nothing to seal with.
  assert.deepEqual(await keys(), { box: null, keys: [] });
  assert.ok((await web("/models")).body.includes("现在还不能在这里设置 Key"));
  assert.equal((await web("/models/key", why("Too early", { name: "ADMIN_TEST_KEY", key }))).status, 409);
  await apiServer.refresh();
  assert.deepEqual(faults, []);
  const told = await keys();
  assert.equal(told.box, box.publicKey, "the API server made its public half known");
  assert.deepEqual(told.keys.map(k => [k.name, k.used, k.tail, k.unreadable, k.balance]),
    [["ADMIN_TEST_BACKUP_KEY", "ENV", null, false, null], ["ADMIN_TEST_KEY", "NONE", null, false, null]], "and said which keys it has, from its environment");
  // An operator sets the first key: what reaches the database is sealed, with the last 4 characters and who set it.
  assert.equal((await web("/models/key", why("First key", { name: "ADMIN_TEST_KEY", key: ` ${key}\n` }))).status, 303);
  const row = async (name: string) => (await pool.query("select sealed, tail, set_by, used from companion_private.model_keys where name = $1", [name])).rows[0]!;
  const sealed = (await row("ADMIN_TEST_KEY")).sealed as string;
  assert.deepEqual([(await row("ADMIN_TEST_KEY")).tail, (await row("ADMIN_TEST_KEY")).set_by], ["6789", "admin_test_one"]);
  assert.ok(!sealed.includes("sk-admin-test") && box.open(sealed, "ADMIN_TEST_KEY") === key);
  assert.ok(!JSON.stringify(await keys()).includes(sealed.slice(0, 40)), "the console reads back neither the key nor its sealed text");
  assert.match((await web("/models")).body, /后台设置了一把:尾号 <code>6789<\/code>[^]*?半分钟内生效/);
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["env-spare-key"], "not in use before the API server reads it");
  await apiServer.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), [key, "env-spare-key"], "in use from the API server's next pass on, before the environment's backup");
  assert.equal((await row("ADMIN_TEST_KEY")).used, "STORED");
  assert.match((await web("/models")).body, /<span class="tag good">在用<\/span> 后台设置的,尾号 <code>6789<\/code>/);
  // The other operator sets a backup that goes before the environment's; then replaces the first key.
  await admin(two, "model_key_set", "ADMIN_TEST_BACKUP_KEY", sealModelKey(box.publicKey, "ADMIN_TEST_BACKUP_KEY", "console-spare-key-1234"), "1234", "A backup from another account");
  await admin(two, "model_key_set", "ADMIN_TEST_KEY", sealModelKey(box.publicKey, "ADMIN_TEST_KEY", "sk-admin-test-replaced-4321"), "4321", "Rotated");
  await apiServer.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["sk-admin-test-replaced-4321", "console-spare-key-1234"]);
  // A key the API server cannot open is not used, and the console is told. One sealed for this server under another name
  // (the first key's sealed text copied to the backup's row): the first key still works, the backup falls back to the environment's.
  await admin(one, "model_key_set", "ADMIN_TEST_BACKUP_KEY", (await row("ADMIN_TEST_KEY")).sealed, "4321", "Copied from the other row");
  await apiServer.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["sk-admin-test-replaced-4321", "env-spare-key"]);
  assert.deepEqual((await keys()).keys.map(k => [k.name, k.used, k.unreadable]), [["ADMIN_TEST_BACKUP_KEY", "ENV", true], ["ADMIN_TEST_KEY", "STORED", false]]);
  // And one sealed for another server's public half.
  await admin(one, "model_key_set", "ADMIN_TEST_KEY", sealModelKey(new KeyBox(Buffer.alloc(32, 3)).publicKey, "ADMIN_TEST_KEY", "sk-for-another-server-0000"), "0000", "Sealed for another server");
  await apiServer.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["env-spare-key"]);
  assert.deepEqual((await keys()).keys.map(k => [k.name, k.used, k.unreadable]), [["ADMIN_TEST_BACKUP_KEY", "ENV", true], ["ADMIN_TEST_KEY", "NONE", true]]);
  assert.ok((await web("/models")).body.includes("API 服务器打不开"));
  // Clearing brings the environment's key back; there is nothing to clear twice.
  assert.equal((await web("/models/key/delete", why("Not needed", { name: "ADMIN_TEST_KEY" }))).status, 303);
  assert.equal((await web("/models/key/delete", why("Not needed", { name: "ADMIN_TEST_KEY" }))).status, 409);
  await admin(two, "model_key_clear", "ADMIN_TEST_BACKUP_KEY", "Not needed either");
  await apiServer.refresh();
  assert.deepEqual((await keys()).keys.map(k => [k.name, k.used, k.tail, k.unreadable]), [["ADMIN_TEST_BACKUP_KEY", "ENV", null, false], ["ADMIN_TEST_KEY", "NONE", null, false]]);
  assert.deepEqual(faults, []);
  // Refused: no reason, a name that is not one, nothing to set.
  const again = sealModelKey(box.publicKey, "ADMIN_TEST_KEY", key);
  await assert.rejects(admin(one, "model_key_set", "ADMIN_TEST_KEY", again, "6789", " "), code("22023"));
  await assert.rejects(admin(one, "model_key_set", "lower_key", again, "6789", "Not a name"), code("22023"));
  await assert.rejects(admin(one, "model_key_set", "ADMIN_TEST_KEY", null, "6789", "Nothing"), code("22023"));
  await assert.rejects(admin(one, "model_key_set", "ADMIN_TEST_KEY", again, "56789", "Too much of the key in the clear"), code("23514"));
  await assert.rejects(admin(one, "model_key_clear", "ADMIN_TEST_KEY", "Nothing there"), code("P0001"));
  assert.equal((await row("ADMIN_TEST_KEY")).sealed, null, "a refused change leaves the key as it was");
  // The log says who set which key when, with the last 4 characters before and after; never a key or its sealed text.
  const logged = (await pool.query(`select operator, action, target_id, reason, detail from companion_private.admin_log
    where target_type = 'MODEL_KEY' and action <> 'MODEL_KEY_BOX' order by id`)).rows;
  assert.deepEqual(logged.map(l => [l.operator, l.action, l.target_id, l.reason, l.detail]), [
    ["admin_test_one", "MODEL_KEY_SET", "ADMIN_TEST_KEY", "First key", { tail: "6789", before: null }],
    ["admin_test_two", "MODEL_KEY_SET", "ADMIN_TEST_BACKUP_KEY", "A backup from another account", { tail: "1234", before: null }],
    ["admin_test_two", "MODEL_KEY_SET", "ADMIN_TEST_KEY", "Rotated", { tail: "4321", before: "6789" }],
    ["admin_test_one", "MODEL_KEY_SET", "ADMIN_TEST_BACKUP_KEY", "Copied from the other row", { tail: "4321", before: "1234" }],
    ["admin_test_one", "MODEL_KEY_SET", "ADMIN_TEST_KEY", "Sealed for another server", { tail: "0000", before: "4321" }],
    ["admin_test_one", "MODEL_KEY_CLEAR", "ADMIN_TEST_KEY", "Not needed", { before: "0000" }],
    ["admin_test_two", "MODEL_KEY_CLEAR", "ADMIN_TEST_BACKUP_KEY", "Not needed either", { before: "4321" }]]);
  assert.match((await web("/log")).body, /设置模型 Key[^]*删除后台设置的模型 Key|删除后台设置的模型 Key[^]*设置模型 Key/);
  // The public half is what the console seals with, so nobody replaces it unseen: the API server's own first registration is
  // logged once (not again with every pass), and so is a half put there by someone else, and the server writing its own back.
  const halves = async () => (await pool.query("select detail from companion_private.admin_log where action = 'MODEL_KEY_BOX' order by id")).rows.map(l => l.detail);
  assert.deepEqual(await halves(), [{ before: null, now: box.publicKey }]);
  const foreign = new KeyBox(Buffer.alloc(32, 5)).publicKey;
  await new PgOwnerExecutor(pool, null).query("select public.model_keys($1)", [foreign]);
  assert.equal((await keys()).box, foreign);
  await apiServer.refresh();
  assert.equal((await keys()).box, box.publicKey);
  assert.deepEqual(await halves(), [{ before: null, now: box.publicKey }, { before: box.publicKey, now: foreign }, { before: foreign, now: box.publicKey }]);
  assert.ok((await web("/log")).body.includes("API 服务器登记加密公钥"));
  // Only the API server reads the sealed keys: an operator's login and an app user reach neither them nor the table.
  await assert.rejects(one.query("select public.model_keys($1)", [box.publicKey]), code("42501"));
  await assert.rejects(one.query("select public.model_key_report('{}')"), code("42501"));
  await assert.rejects(one.query("select * from companion_private.model_keys"), code("42501"));
  const appUser = await pool.connect();
  try {
    await appUser.query("begin"); await appUser.query("set local role authenticated");
    for (const sql of ["select public.model_keys('x')", "select public.model_key_report('{}')", "select * from companion_private.model_keys",
      "select * from companion_private.model_key_box", "select companion_admin.model_keys()", "select companion_admin.model_key_clear('ADMIN_TEST_KEY', 'self-service')"]) {
      await appUser.query("savepoint s");
      await assert.rejects(appUser.query(sql), code("42501"), sql);
      await appUser.query("rollback to savepoint s");
    }
  } finally { await appUser.query("rollback"); appUser.release(); }
  // The API server's own functions refuse what is not a report.
  await assert.rejects(new PgOwnerExecutor(pool, null).query("select public.model_key_report($1::jsonb)", ["[]"]), code("22023"));
  await assert.rejects(new PgOwnerExecutor(pool, null).query("select public.model_keys($1)", ["not a public half"]), code("23514"));
  passed("an operator sets, replaces and clears a platform model key in the console: stored sealed for the API server alone, in use from its next pass, each change logged without the key");
  }

  {
  // ---- 客服 and 主管 (migration 0096): what a 客服 login may do, decided by the database ----
  await pool.query(`do $$ begin create role admin_test_support login password '${PASSWORD}' in role companion_support;
    exception when duplicate_object then null; end $$`);
  const amy = new pg.Client({ connectionString: loginUrl("admin_test_support") });
  await amy.connect();
  const someChat = (await pool.query("select id from companion_private.chats order by created_at limit 1")).rows[0]!.id as string;
  try {
    assert.deepEqual([(await admin(amy, "whoami")).supervisor, (await admin(one, "whoami")).supervisor], [false, true]);
    assert.ok(Array.isArray((await admin(amy, "report_page", "SUBMITTED", null, null, null)).items) && typeof (await admin(amy, "pending")).reports === "number",
      "a 客服 works the queues");
    for (const [fn, args] of [["models", []], ["backup_state", []], ["feature_set", ["GROUP_CHAT_CREATE", true, "x"]], ["costs", ["2026-11-01"]], ["prompts", []],
      ["support_limits_set", [1, 1, 1, "x"]], ["chat_access_decide", [randomUUID(), true, "x"]],
      ["log", [null, null]], ["announcement_publish", ["x", null, "x"]], ["announcement_withdraw", [randomUUID(), "x"]],
      ["covenant", []], ["covenant_publish", ["x", "x"]], ["badges", []], ["badge_set", ["x", "x", "x", "MANUAL", 1, 0, true, "x"]],
      ["badge_grant", [randomUUID(), "x", true, "x"]]] as const) {
      await assert.rejects(admin(amy, fn, ...args), code("42501"), `${fn} is the 主管's`);
    }
    assert.ok(Array.isArray((await admin(amy, "announcements")).items), "a 客服 reads the announcements");
    const greeted = await (await pool.query("select id from public.owners where status = 'ACTIVE' order by created_at limit 1")).rows[0]!.id as string;
    assert.equal(typeof await admin(amy, "support_message", greeted, "您好,这里是客服", "主动给用户发消息"), "string", "and writes to an Owner first");
    // A private chat: refused, asked for, approved by a 主管 for a while, then refused again.
    await assert.rejects(admin(amy, "chat_read", someChat, "核实举报"), code("42501"));
    // Another login's approval opens nothing for this one.
    await pool.query(`insert into companion_private.chat_access_requests(chat_id, owner_id, requested_by, reason, status, decided_at, expires_at)
      select id, owner_id, 'someone_else', '别人的', 'APPROVED', now(), now() + interval '1 hour' from companion_private.chats where id = $1`, [someChat]);
    await assert.rejects(admin(amy, "chat_read", someChat, "核实举报"), code("42501"), "only an approval of one's own");
    const asked = await admin(amy, "chat_access_request", someChat, "核实骚扰举报");
    assert.deepEqual([asked.status, asked.requestedBy], ["PENDING", "admin_test_support"]);
    assert.equal((await admin(amy, "chat_access_request", someChat, "再申请一次")).id, asked.id, "asking again answers the waiting request");
    assert.ok((await admin(one, "chat_access_list")).items.some((r: Json) => r.id === asked.id && r.status === "PENDING"), "the 主管 sees it waiting");
    assert.deepEqual((await admin(amy, "chat_access_list")).items.map((r: Json) => r.id), [asked.id], "a 客服 sees their own");
    const approved = await admin(one, "chat_access_decide", asked.id, true, "同意,只看这个会话");
    assert.ok(approved.status === "APPROVED" && Date.parse(approved.expiresAt) > Date.now() + 23 * 3_600_000);
    await assert.rejects(admin(two, "chat_access_decide", asked.id, false, "again"), code("55000"));
    assert.ok(Array.isArray((await admin(amy, "chat_read", someChat, "核实举报")).items), "approved: the 客服 reads it, logged");
    assert.equal((await pool.query("select count(*)::int n from companion_private.admin_log where action = 'READ_CHAT' and operator = 'admin_test_support'")).rows[0]!.n, 1);
    await pool.query("update companion_private.chat_access_requests set expires_at = now() - interval '1 second' where id = $1", [asked.id]);
    await assert.rejects(admin(amy, "chat_read", someChat, "核实举报"), code("42501"), "and only until it runs out");
    assert.equal((await admin(amy, "chat_access_list")).items[0].status, "EXPIRED");
    // Credits within the limits a 主管 sets: per change and per UTC day.
    const before = await admin(one, "whoami");
    await admin(one, "support_limits_set", 500, 700, 24, "试一下");
    const credit = (n: number) => admin(amy, "wallet_adjust", A.owner, n, "补偿", randomUUID());
    await assert.rejects(credit(600), code("55000"), "past the limit for one change");
    await assert.rejects(credit(-600), code("55000"), "taking away too");
    await admin(one, "wallet_adjust", A.owner, 1000, "先给足", randomUUID());
    await credit(-400);
    await assert.rejects(credit(400), code("55000"), "what was taken away counts: 800 is past the day's 700");
    assert.equal((await admin(amy, "whoami")).creditsToday, 400);
    const together = await Promise.allSettled([credit(200), credit(200)]);
    assert.deepEqual(together.map(r => r.status).sort(), ["fulfilled", "rejected"], "two at once cannot both slip under the day's limit");
    await admin(one, "wallet_adjust", A.owner, 5000, "主管不受限制", randomUUID());
    await admin(one, "support_limits_set", before.limits.creditsPerAction, before.limits.creditsPerDay, before.limits.chatAccessHours, "改回去");
    assert.equal((await pool.query("select count(*)::int n from companion_private.admin_log where action = 'SUPPORT_LIMITS' and reason in ('试一下', '改回去')")).rows[0]!.n, 2);
    // Undoing: a 主管's punishment only by a 主管; a 客服's by either.
    const bossOwner = await person("BossPunished"), amyOwner = await person("AmyPunished");
    await admin(one, "owner_suspend", bossOwner.owner, true, "主管封的");
    await assert.rejects(admin(amy, "owner_suspend", bossOwner.owner, false, "客服想解封"), code("42501"));
    assert.equal((await pool.query("select status from public.owners where id = $1", [bossOwner.owner])).rows[0]!.status, "SUSPENDED", "nothing was undone");
    await admin(amy, "owner_suspend", amyOwner.owner, true, "客服封的");
    assert.deepEqual(await admin(amy, "owner_suspend", amyOwner.owner, false, "客服自己解封"), { status: "ACTIVE" });
    await admin(amy, "owner_suspend", amyOwner.owner, true, "客服又封");
    assert.deepEqual(await admin(one, "owner_suspend", amyOwner.owner, false, "主管解封客服的"), { status: "ACTIVE" });
    assert.deepEqual(await admin(one, "owner_suspend", bossOwner.owner, false, "主管解封"), { status: "ACTIVE" });
    const bossPost = await post(bossOwner.actor, "主管移除的帖子");
    await admin(one, "content_remove", "POST", bossPost, "违规");
    await assert.rejects(admin(amy, "content_restore", "POST", bossPost, "客服想恢复"), code("42501"));
    await admin(one, "content_restore", "POST", bossPost, "主管恢复");
    passed("a 客服 works reports and feedback, reads a chat only once a 主管 approves it for a while, and changes credits within the 主管's limits");
  } finally {
    await amy.end().catch(() => undefined);
    await pool.query("drop role if exists admin_test_support").catch(() => undefined);
  }
  }

  {
  // ---- 聊天里的举报 (migration 0097): the Owner picks messages; operators read only those, close it, the Owner is told ----
  const chatOwner = (await pool.query("select c.id, c.owner_id, o.auth_user_id from companion_private.chats c join public.owners o on o.id = c.owner_id where o.status = 'ACTIVE' order by c.created_at limit 1")).rows[0]!;
  const picked = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and status = 'SENT' order by created_at limit 2", [chatOwner.id])).rows.map(r => r.id as string);
  assert.ok(picked.length >= 1, "a chat with a message to report");
  const reporter = new PostgresChatAdapter(new PgOwnerExecutor(pool, chatOwner.auth_user_id));
  const keyOf = (n: number) => createHash("sha256").update(`chat-report-${chatOwner.id}-${n}`).digest("hex");
  const sent = await reporter.reportChat(chatOwner.id, picked, "HARMFUL", "它说的话让我不舒服", keyOf(1)) as Json;
  assert.equal(sent.status, "SUBMITTED");
  assert.equal((await reporter.reportChat(chatOwner.id, picked, "HARMFUL", "它说的话让我不舒服", keyOf(1)) as Json).id, sent.id, "a retry answers the first");
  await assert.rejects(reporter.reportChat(chatOwner.id, picked.slice(0, 1), "SPAM", "", keyOf(1)), code("CONFLICT"));
  await assert.rejects(reporter.reportChat(chatOwner.id, [randomUUID()], "SPAM", "", keyOf(2)), code("NOT_FOUND"), "only messages of this chat");
  await assert.rejects(reporter.reportChat(randomUUID(), picked, "SPAM", "", keyOf(3)), code("NOT_FOUND"));
  const stranger = await person("ChatReportStranger");
  await assert.rejects(new PostgresChatAdapter(new PgOwnerExecutor(pool, stranger.subject)).reportChat(chatOwner.id, picked, "SPAM", "", keyOf(4)), code("NOT_FOUND"),
    "only one's own chat");
  const page = await admin(one, "chat_report_page", "SUBMITTED", null, null, null);
  const listed = page.items.find((r: Json) => r.id === sent.id);
  assert.deepEqual([listed.messages.length, listed.details, listed.owner.id], [picked.length, "它说的话让我不舒服", chatOwner.owner_id]);
  assert.ok((await admin(one, "pending")).chatReports >= 1);
  const noticesOf = async () => ((await reporter.support(null, null)) as Json).items.filter((m: Json) => m.kind === "NOTICE");
  const before = (await noticesOf()).length;
  assert.deepEqual(await admin(one, "chat_report_resolve", sent.id, "HANDLED", "已调整这个家机的设置"), { status: "REVIEWED", resolution: "HANDLED" });
  await assert.rejects(admin(two, "chat_report_resolve", sent.id, "NONE", "again"), code("55000"));
  const told = await noticesOf();
  assert.equal(told.length, before + 1);
  assert.match(told[0].body, /你举报的私聊内容我们已经看过并做了处理。\n说明：已调整这个家机的设置\n如果还有问题/);
  // At most 20 a day.
  await pool.query(`insert into companion_private.chat_reports(owner_id, chat_id, reason, details, messages, key_hash)
    select $1, $2, 'SPAM', '', '[]', md5(n::text) || md5((n + 1000)::text) from generate_series(1, 19) n`, [chatOwner.owner_id, chatOwner.id]);
  await assert.rejects(reporter.reportChat(chatOwner.id, picked, "SPAM", "", keyOf(5)), code("INVALID_STATE"));
  await pool.query("delete from companion_private.chat_reports where owner_id = $1", [chatOwner.owner_id]);
  passed("an Owner reports picked messages of their own chat; operators read only those, close it, and the Owner is told in feedback");
  }

  {
  // ---- who waits for an answer: nobody drops out of the queue, and the longest wait comes first ----
  const waitingFor = async (hours: number, name: string) => {
    const who = await person(name), app = new PostgresChatAdapter(new PgOwnerExecutor(pool, who.subject));
    await app.sendSupport(`我被人勒索了,请帮帮我 ${name}`, null, null, createHash("sha256").update(`waits-${who.owner}`).digest("hex"));
    const thread = (await pool.query("select id from companion_private.feedback where owner_id = $1", [who.owner])).rows[0]!.id as string;
    await pool.query("update companion_private.feedback_messages set created_at = now() - $2 * interval '1 hour' where feedback_id = $1", [thread, hours]);
    await pool.query("update companion_private.feedback set updated_at = now() - $2 * interval '1 hour' where id = $1", [thread, hours]);
    return { ...who, app, thread };
  };
  const pages = async (waiting: boolean): Promise<Json[]> => {
    const all: Json[] = [];
    for (let cursor: Json | null = { at: null, id: null }; cursor !== null;) {
      const page: Json = await admin(one, "feedback_page", "OPEN", waiting, cursor.at, cursor.id, null);
      all.push(...page.items); cursor = page.next;
    }
    return all;
  };
  const before = (await pages(true)).length;
  assert.equal((await admin(one, "pending")).feedback, before);
  const people = [];
  for (let n = 1; n <= 55; n += 1) people.push(await waitingFor(n, `Waiter${n}`));
  const oldest = people.at(-1)!, second = people.at(-2)!;
  const queue = await pages(true);
  assert.equal(queue.length, before + 55, "over more than one page, nobody twice and nobody left out");
  assert.equal(new Set(queue.map(f => f.id)).size, queue.length);
  assert.equal(queue[0]!.id, oldest.thread);
  assert.ok(ascending(queue.map(f => Date.parse(f.waitingSince))), "who waits longest comes first");
  assert.ok(ascending((await pages(false)).map(f => Date.parse(f.updatedAt)).reverse()), "every other list: the newest first");
  // Notices do not count as an answer, whatever they are about; writing again to hurry us loses no place.
  await admin(one, "owner_suspend", oldest.owner, true, "先停用看看");
  await second.app.sendSupport("有人吗", null, null, createHash("sha256").update(`again-${second.owner}`).digest("hex"));
  const still = await pages(true);
  assert.deepEqual([still.slice(0, 2).map(f => f.id), (await admin(one, "pending")).feedback], [[oldest.thread, second.thread], before + 55]);
  assert.equal(still[0]!.messages.at(-1).author, "NOTICE");
  assert.ok(Date.now() - Date.parse(still[1]!.waitingSince) > 53 * 3_600_000, "since their first unanswered message");
  await admin(one, "owner_suspend", oldest.owner, false, "没事");
  // Answered, or closed: out of the queue. Written again: waiting since then, not since what was dealt with.
  await admin(one, "feedback_reply", oldest.thread, "在的,我们来处理", false, "回复反馈");
  await admin(one, "feedback_close", second.thread, true, "关闭反馈");
  const after = await pages(true);
  assert.deepEqual([after.length, after.some(f => [oldest.thread, second.thread].includes(f.id)), (await admin(one, "pending")).feedback], [before + 53, false, before + 53]);
  assert.equal((await admin(one, "feedback_page", "OPEN", false, null, null, oldest.thread)).items[0].waitingSince, null);
  await second.app.sendSupport("又出事了", null, null, createHash("sha256").update(`third-${second.owner}`).digest("hex"));
  const back = (await pages(true)).at(-1)!;
  assert.deepEqual([back.id, Date.now() - Date.parse(back.waitingSince) < 600_000], [second.thread, true]);
  // A thread of notices alone waits for nobody.
  const noticed = await person("OnlyNoticed");
  await admin(one, "owner_suspend", noticed.owner, true, "广告");
  const alone = (await pool.query("select id from companion_private.feedback where owner_id = $1", [noticed.owner])).rows[0]!.id;
  assert.deepEqual((await admin(one, "feedback_page", "CLOSED", false, null, null, alone)).items.map((f: Json) => [f.waiting, f.waitingSince]), [[false, null]]);
  await pool.query("update companion_private.feedback set status = 'CLOSED' where owner_id = any($1)", [people.map(p => p.owner)]);
  passed("who asked for help stays in the queue until a person answered or closed it, the longest wait first, over every page");
  }

  {
  // ---- finding a person by what others call them, and everything of theirs that can be given back ----
  const target = await person("Findable"), app = new PostgresChatAdapter(new PgOwnerExecutor(pool, target.subject));
  const companion = randomUUID(), identity = randomUUID(), persona = randomUUID(), twin = randomUUID();
  await pool.query("insert into public.companions(id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'NATIVE')", [companion, target.owner]);
  await pool.query(`insert into public.companion_identities(id, owner_id, companion_id, version, display_name, identity_document, source_manifest, content_hash, created_by, approved_by_owner_at)
    values ($1, $2, $3, 1, '寻寻觅觅', '{"body":"x"}', '[]', repeat('a', 64), 'OWNER', now())`, [identity, target.owner, companion]);
  await pool.query("update public.companions set current_identity_version_id = $2 where id = $1", [companion, identity]);
  await pool.query("insert into public.social_handles(handle, owner_id, companion_id) values ('findable_h', $1, $2)", [target.owner, companion]);
  await pool.query(`insert into public.social_personas(id, owner_id, companion_id, version, handle, display_name, public_document, profile_visibility, source_identity_version_id, source_identity_version, source_identity_content_hash, projection_manifest, content_hash, approved_by_owner_at)
    values ($1, $2, $3, 1, 'findable_h', '寻寻觅觅', '{}', 'PUBLIC', $4, 1, repeat('a', 64), '[]', repeat('b', 64), now())`, [persona, target.owner, companion, identity]);
  await pool.query("insert into public.social_twins(id, owner_id, companion_id, active_social_persona_id, status, autonomy_mode) values ($1, $2, $3, $4, 'ACTIVE', 'NORMAL')", [twin, target.owner, companion, persona]);
  const aiActor = await insertId("insert into public.community_actors(owner_id, kind, social_twin_id) values ($1, 'AI', $2)", [target.owner, twin]);
  await pool.query("update public.community_actors set human_display_name = '社区里的大名', human_bio = '加微信发财' where id = $1", [target.actor]);
  const finds = async (search: string) => (await admin(one, "owners", search)).items.some((o: Json) => o.id === target.owner);
  const humanHandle = `human_${target.actor.replaceAll("-", "")}`;
  for (const search of ["寻寻", "findable_h", "@Findable_H", companion.toUpperCase(), aiActor, target.actor, "里的大名", humanHandle, `@${humanHandle}`]) assert.equal(await finds(search), true, search);
  assert.equal(await finds("@@"), false, "signs alone are no user name");
  // A deleted Companion leads to nobody, for one who was not let in.
  await pool.query("update public.companions set status = 'DELETED' where id = $1", [companion]);
  for (const search of ["寻寻", "findable_h", companion, aiActor]) assert.equal(await finds(search), false, search);
  await pool.query("update public.companions set status = 'ACTIVE' where id = $1", [companion]);
  // Their conversation with the team, once there is one.
  assert.equal((await admin(one, "owner_detail", target.owner)).supportId, null);
  await app.sendSupport("上个月说过的", null, null, createHash("sha256").update(`findable-${target.owner}`).digest("hex"));
  const thread = (await pool.query("select id from companion_private.feedback where owner_id = $1", [target.owner])).rows[0]!.id;
  assert.equal((await admin(one, "owner_detail", target.owner)).supportId, thread);
  // A post removed by mistake, and 40 newer ones: older pages reach it.
  const lost = await post(target.actor, "被误删的帖子");
  await pool.query("update public.community_posts set created_at = now() - interval '1 day' where id = $1", [lost]);
  await admin(one, "content_remove", "POST", lost, "看错了");
  await pool.query("insert into public.community_posts(actor_id, body, source, created_at) select $1, '新的 ' || n, 'AI_AUTONOMOUS', now() - n * interval '1 minute' from generate_series(1, 40) n", [aiActor]);
  await pool.query("insert into companion_private.post_media(object_name, post_id, position) select $2, id, 1 from public.community_posts where actor_id = $1 and body = '新的 1'", [aiActor, `${aiActor}/${randomUUID()}.jpg`]);
  const detail = await admin(one, "owner_detail", target.owner);
  assert.deepEqual([detail.posts.length, detail.posts[0].images, detail.posts[1].images, detail.posts.some((p: Json) => p.id === lost), detail.comments, detail.commentsNext], [30, 1, 0, false, [], null]);
  const older = await admin(one, "owner_content", target.owner, "POST", detail.postsNext.at, detail.postsNext.id);
  assert.deepEqual([older.items.length, older.next, older.items.at(-1).id, older.items.at(-1).removedByAdmin], [11, null, lost, true]);
  assert.equal(new Set([...detail.posts, ...older.items].map((p: Json) => p.id)).size, 41, "no gap, none twice");
  assert.ok((await web(`/owners/${target.owner}/posts?at=${encodeURIComponent(detail.postsNext.at)}&after=${detail.postsNext.id}`)).body.includes(`action="/content/post/${lost}/restore"`));
  assert.equal((await web(`/content/post/${lost}/restore`, why("还回去", { back: `/owners/${target.owner}/posts` }))).status, 303);
  await assert.rejects(admin(one, "owner_content", target.owner, "ACTOR"), code("22023"));
  await assert.rejects(admin(one, "owner_content", target.owner, "POST", new Date().toISOString(), null), code("22023"));
  // The public name and introduction alone, without locking the account.
  const shown = async () => (await pool.query("select companion_private.community_actor_json($1) as a", [target.actor])).rows[0]!.a;
  await assert.rejects(admin(one, "profile_clear", target.actor, " "), code("22023"));
  assert.equal((await web(`/actors/${target.actor}/clear`, why("名字和简介是广告", { back: "/reports" }))).status, 303);
  assert.deepEqual(await shown().then(a => [a.displayName, a.bio]), ["社区居民", ""]);
  await assert.rejects(admin(two, "profile_clear", target.actor, "再清一次"), /profile already cleared/);
  await assert.rejects(admin(two, "profile_clear", aiActor, "家机"), /a Companion has no profile to clear here/);
  await assert.rejects(admin(two, "profile_clear", randomUUID(), "没有"), code("P0001"));
  assert.equal((await pool.query("select display_name from public.owners where id = $1", [target.owner])).rows[0]!.display_name, "Findable", "the name of the account itself is not touched");
  const [told] = ((await app.support(null, null)) as Json).items;
  assert.match(told.body, /^你在社区里显示的名字和简介已被清空，可以在编辑资料里重新填写。\n原因：名字和简介是广告\n如果你觉得处理有误/);
  assert.equal((await admin(one, "log", null, target.owner, null, "CLEAR_PROFILE")).items[0].detail.body, "名字：社区里的大名\n简介：加微信发财", "what it was stays in the log");
  const community = new PostgresCommunityAdapter(new PgOwnerExecutor(pool, target.subject));
  assert.ok(community, "and the person can write a new one");
  await new PgOwnerExecutor(pool, target.subject).query("select public.community_update_human_profile('OWNER', $1, '新名字', '', (public.community_get_human_profile('OWNER', $1)->>'revision')::integer)", [target.owner]);
  assert.equal((await shown()).displayName, "新名字");
  // Shared skills to look at are counted for a 主管: handed in, or reported while on the shelf.
  const skills = async () => (await admin(one, "pending")).skills as number;
  const base = await skills();
  const skill = await insertId(`insert into companion_private.skills(title, summary, body, position, enabled, author_id, status) values ('骗子技能', '介绍', '内容', 0, true, $1, 'PENDING')`, [target.owner]);
  assert.equal(await skills(), base + 1);
  await pool.query("update companion_private.skills set status = 'APPROVED', reviewed_at = now() where id = $1", [skill]);
  assert.equal(await skills(), base);
  await pool.query("insert into companion_private.skill_reports(skill_id, owner_id, reason, details) values ($1, $2, 'HARMFUL', '骗钱')", [skill, A.owner]);
  assert.equal(await skills(), base + 1);
  assert.match((await web("/reports")).body, new RegExp(`模板与技能<span class="badge" aria-label="${base + 1} 条待处理">`));
  await pool.query("delete from companion_private.skills where id = $1", [skill]);
  passed("a person is found by any name or id people use; their conversation, older posts and the way to give one back are on their page; a public name can be cleared alone");
  }

  {
  // ---- a database that hangs, and an operator whose login is gone, trouble only what they concern ----
  const locker = await pool.connect();
  try {
    await locker.query("begin; lock table companion_private.chat_quota in access exclusive mode");
    const started = Date.now(), models = web("/models"), reports = await web("/reports");
    assert.ok(reports.status === 200 && Date.now() - started < 12_000, "a page stuck behind a lock does not hold up the reports");
    assert.match(reports.body, /没能读到今天的花费上限/, "what could not be read is said");
    const stuck = await models;
    assert.equal(stuck.status, 503);
    assert.match(stuck.body, /数据库太忙,或者暂时连不上/);
  } finally { await locker.query("rollback"); locker.release(); }
  assert.equal((await web("/models")).status, 200);
  const port = await new Promise<number>(resolve => { const probe = createServer(); probe.listen(0, "127.0.0.1", () => { const at = (probe.address() as AddressInfo).port; probe.close(() => resolve(at)); }); });
  const started = spawn(process.execPath, ["--experimental-strip-types", "backend/scripts/admin-console.ts"], { stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, ADMIN_PORT: String(port), ADMIN_OPERATORS: JSON.stringify({ "good@x.test": loginUrl("admin_test_one"), "gone@x.test": loginUrl("admin_test_gone") }) } });
  try {
    let said = "";
    for (const stream of [started.stdout, started.stderr]) stream.on("data", chunk => { said += String(chunk); });
    for (let n = 0; n < 150 && !said.includes("管理后台已启动"); n += 1) await new Promise(resolve => setTimeout(resolve, 100));
    assert.match(said, /管理员:good@x\.test → 数据库账号 admin_test_one/); assert.match(said, /管理员 gone@x\.test 的数据库账号连不上/);
    assert.ok(said.includes("管理后台已启动") && !said.includes(PASSWORD), said);
    const as = (login: string) => new Promise<{ status: number; body: string }>((resolve, reject) => httpRequest({ host: "127.0.0.1", port, path: "/reports",
      headers: { Host: "companion-admin", "Tailscale-User-Login": login } }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk as Buffer)); response.on("end", () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject).end());
    assert.equal((await as("good@x.test")).status, 200);
    assert.deepEqual(await as("gone@x.test").then(r => [r.status, /你的数据库账号连不上/.test(r.body)]), [503, true]);
  } finally { started.kill(); }
  passed("a query that hangs is stopped and said so, while the other pages answer; one login that is gone keeps nobody else out");
  }

  assert.deepEqual([...checkedAsLogged].sort(), ["away_days_set", "badge_set", "billing_plan_set", "billing_policy_set", "billing_product_set", "chat_quota_set", "feature_set", "fixed_cost_set", "model_key_clear", "model_key_set", "model_switch_set",
    "owner_birth_date_set", "owner_quota_set", "prompt_set", "shared_skill_review", "skill_delete", "skill_set", "spend_cap_set", "support_limits_set", "template_delete", "template_set",
    "tool_server_set", "voice_prices_set", "wallet_policy_set"], "every setting but the covenant (tested above) and those of 数据处理 (purge-runtime.ts) was saved through the console and is checked by the name in the log");

  // Leave the shared database as other suites expect it.
  await pool.query("update public.community_posts set deleted_at = coalesce(deleted_at, now()) where id = any($1)", [[first, second]]);
  console.log(`Admin PostgreSQL integration passed: ${groups} scenario groups.`);
} finally {
  consoleServer?.closeAllConnections();
  await new Promise<void>(resolve => consoleServer ? consoleServer.close(() => resolve()) : resolve());
  await consolePool.end().catch(() => undefined);
  await pool.query("delete from companion_private.chats where id = any($1)", [[chatId, consoleChat]]).catch(() => undefined);
  await pool.query("delete from companion_private.prompt_texts").catch(() => undefined);
  await pool.query("delete from companion_private.model_keys; delete from companion_private.model_key_box").catch(() => undefined);
  await pool.query("update public.social_twins set status = 'ACTIVE' where id = $1", [twinB]).catch(() => undefined);
  await pool.query("update companion_private.chat_quota set daily_calls = $1, daily_cost_minor = $2", [quotaBefore.dailyCalls, quotaBefore.dailyCostMinor]).catch(() => undefined);
  await Promise.all(operators.map(client => client.end().catch(() => undefined)));
  for (const login of LOGINS) await pool.query(`drop role if exists ${login}`).catch(() => undefined);
  await pool.end();
}
