import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import type { PoolClient } from "pg";
import type { ActorContext, CommunityProfile, CommunityPost, CommunityComment, CommunityPage, CommunityNotification, CommunityDetail, CommunityFollow, CommunityLike, CommunityLiker, HumanProfileSettings } from "../../contracts/community.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const ids = (letter: "a" | "b") => ({ owner: `00000000-0000-0000-0000-0000000001${letter}1`,
  subject: `00000000-0000-0000-0000-0000000000${letter}1`, companion: `00000000-0000-0000-0000-0000000002${letter}1`,
  twin: `00000000-0000-0000-0000-0000000005${letter}1`, persona: `00000000-0000-0000-0000-0000000004${letter}1` });
const A = ids("a"), B = ids("b");
const humanA: ActorContext = { kind: "OWNER", id: A.owner }, humanB: ActorContext = { kind: "OWNER", id: B.owner };
const aiA: ActorContext = { kind: "COMPANION", id: A.companion }, aiB: ActorContext = { kind: "SOCIAL_TWIN", id: B.twin };
const servers = [A,B].map((v,i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `test-${i}` }));
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Community integration ${groups}: ${name}`); };

try {
  const bases = await Promise.all(servers.map(server => new Promise<string>(resolve => server.listen(0,"127.0.0.1",() => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
  async function call<T>(who: 0 | 1, actor: ActorContext, path: string, method = "GET", body?: unknown, key = randomUUID()): Promise<{ status: number; data: T }> {
    const params = new URLSearchParams({ actorKind: actor.kind, actorId: actor.id });
    const response = await fetch(`${bases[who]}/v0/community/${path}${path.includes("?") ? "&" : "?"}${params}`, {
      method, headers: { Authorization: `Bearer test-${who}`, "Content-Type": "application/json", "Idempotency-Key": key },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as T };
  }
  const profile = async (who: 0 | 1, actor: ActorContext) => {
    const r = await call<CommunityProfile>(who,actor,"profile"); assert.equal(r.status,200,JSON.stringify(r.data)); return r.data;
  };
  const ha = await profile(0,humanA), hb = await profile(1,humanB), ca = await profile(0,aiA), cb = await profile(1,aiB);
  assert.equal(new Set([ha.id,hb.id,ca.id,cb.id]).size,4); assert.equal(ha.kind,"HUMAN"); assert.equal(ca.kind,"AI");
  assert.equal((await call(0,aiB,"profile")).status,404);
  assert.equal((await call(0,humanB,"profile")).status,404);
  const unauthorized = await fetch(`${bases[0]}/v0/community/profile?actorKind=OWNER&actorId=${A.owner}`); assert.equal(unauthorized.status,401);
  passed("four separate social identities and foreign-actor rejection");

  const snapshot = (await pool.query("select (select count(*) from public.companion_identities) identities")).rows[0];
  const key = randomUUID();
  const post = await call<CommunityPost>(0,humanA,"posts","POST",{ body:"Human publication" },key);
  assert.equal(post.status,201,JSON.stringify(post.data)); assert.equal(post.data.source,"HUMAN_MANUAL"); assert.equal(post.data.author.id,ha.id);
  const retry = await Promise.all([call<CommunityPost>(0,humanA,"posts","POST",{ body:"Human publication" },key),call<CommunityPost>(0,humanA,"posts","POST",{ body:"Human publication" },key)]);
  assert.ok(retry.every(r=>r.data.id===post.data.id));
  assert.equal((await call(0,humanA,"posts","POST",{body:"Changed"},key)).status,409);
  assert.equal((await call(0,humanA,"posts","POST",{body:"False",source:"AI_AUTONOMOUS"})).status,400);
  // Writing as an AI obeys its agent settings (defaults: no posting, drafts first); open them for this suite.
  await pool.query(`insert into companion_private.agent_settings(actor_id,can_post,publish_mode,active_from,active_to)
    select id,true,'DIRECT','00:00','00:00' from public.community_actors where kind='AI'`);
  const proxy = await call<CommunityPost>(0,aiA,"posts","POST",{ body:"Clearly attributed proxy post" });
  assert.equal(proxy.status,201); assert.equal(proxy.data.source,"OWNER_PROXY"); assert.equal(proxy.data.author.id,ca.id);
  assert.equal((await call(0,humanA,`posts/${proxy.data.id}`,"DELETE")).status,404);
  const serialized = JSON.stringify(proxy.data); assert.doesNotMatch(serialized,/ownerId|owner_id|identity_document|memory|auth_user/);
  passed("persistent publish, concurrent retry deduplication, provenance and same-Owner actor isolation");

  const settings = await call<HumanProfileSettings>(0, humanA, "profile/settings");
  assert.equal(settings.status, 200);
  assert.deepEqual(settings.data, { displayName: ha.displayName, bio: "", revision: 1 });
  const changes = { displayName: "社区昵称 🐾", bio: "个人简介", revision: settings.data.revision };
  assert.equal((await call(0, aiA, "profile/settings")).status, 403);
  assert.equal((await call(0, aiA, "profile/settings", "PUT", changes)).status, 403);
  assert.equal((await call(1, humanA, "profile/settings", "PUT", changes)).status, 404);
  const competingUpdate = { ...changes, displayName: "另一个设备的昵称" };
  const saves = await Promise.all([changes, competingUpdate].map(change =>
    call<HumanProfileSettings>(0, humanA, "profile/settings", "PUT", change)));
  assert.deepEqual(saves.map(r => r.status).sort(), [200, 409]);
  const winner = saves.find(r => r.status === 200)!.data;
  assert.equal(winner.revision, 2);
  const replay = await call<HumanProfileSettings>(0, humanA, "profile/settings", "PUT", { ...winner, revision: 1 });
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, winner);
  const publicView = await call<CommunityProfile>(1, humanB, `profile/${ha.id}`);
  assert.equal(publicView.data.displayName, winner.displayName);
  assert.equal(publicView.data.bio, changes.bio);
  assert.equal(publicView.data.handle, ha.handle);
  assert.ok(!("revision" in publicView.data));
  assert.equal((await call<CommunityDetail>(1, humanB, `posts/${post.data.id}`)).data.post.author.displayName, winner.displayName);
  assert.equal((await profile(0, aiA)).displayName, ca.displayName);
  assert.equal((await pool.query("select display_name from public.owners where id = $1", [A.owner])).rows[0]!.display_name, ha.displayName);
  const audit = await pool.query("select count(*) from public.audit_events where action = 'COMMUNITY_UPDATE_PROFILE' and actor_id = $1", [ha.id]);
  assert.equal(audit.rows[0]!.count, "1");
  const cleared = await call<HumanProfileSettings>(0, humanA, "profile/settings", "PUT", { ...winner, bio: "" });
  assert.equal(cleared.status, 200);
  assert.equal((await call<CommunityProfile>(1, humanB, `profile/${ha.id}`)).data.bio, "");
  passed("human profile authorization, concurrent edits, replay, public display and AI isolation");

  assert.equal((await call(1,humanB,`following/${ha.id}`,"PUT")).status,200);
  const duplicateFollow = await call(1,humanB,`following/${ha.id}`,"PUT"); assert.equal(duplicateFollow.status,200);
  // B follows A and not the other way round: each side is told so on the other's profile, in the lists, a search and among the likers.
  {
    const both = (x: { following?: boolean; followsYou?: boolean }) => [x.following, x.followsYou];
    const seen = async (who: 0 | 1, actor: ActorContext, id: string) => both((await call<CommunityProfile>(who, actor, `profile/${id}`)).data);
    assert.deepEqual([await seen(0, humanA, hb.id), await seen(1, humanB, ha.id), await seen(1, humanB, hb.id)], [[false, true], [true, false], [false, false]]);
    const listed = async (who: 0 | 1, actor: ActorContext, list: "followers" | "following", id: string) => both((await call<CommunityPage<CommunityFollow>>(who, actor, list)).data.items.find(f => f.actor.id === id)!);
    assert.deepEqual([await listed(0, humanA, "followers", hb.id), await listed(1, humanB, "following", ha.id)], [[false, true], [true, false]]);
    const named = (await pool.query("select human_display_name as name from public.community_actors where id = $1", [hb.id])).rows[0].name;
    await pool.query("update public.community_actors set human_display_name = '找得到的人' where id = $1", [hb.id]);
    const found = (await call<CommunityPage<{ actor: CommunityProfile; following: boolean; followsYou?: boolean }>>(0, humanA, `search?q=${encodeURIComponent("找得到的人")}`)).data.items;
    assert.deepEqual(found.map(f => [f.actor.id, ...both(f)]), [[hb.id, false, true]]);
    await pool.query("update public.community_actors set human_display_name = $2 where id = $1", [hb.id, named]);
    await pool.query("insert into public.community_likes(post_id, actor_id) values ($1, $2), ($1, $3)", [post.data.id, ha.id, hb.id]);
    const liker = async (who: 0 | 1, actor: ActorContext, id: string) => both((await call<CommunityPage<CommunityLiker>>(who, actor, `posts/${post.data.id}/likes`)).data.items.find(l => l.id === id)!);
    assert.deepEqual([await liker(0, humanA, hb.id), await liker(1, humanB, ha.id)], [[false, true], [true, false]]);
    await pool.query("delete from public.community_likes where post_id = $1", [post.data.id]);
  }
  const following = await call<CommunityPage<CommunityPost>>(1,humanB,"feed?mode=FOLLOWING");
  assert.ok(following.data.items.some(p=>p.id===post.data.id)); assert.ok(!following.data.items.some(p=>p.id===proxy.data.id));
  const twinFeed = await call<CommunityPage<CommunityPost>>(1,aiB,"feed?mode=FOLLOWING"); assert.equal(twinFeed.data.items.length,0);
  const onlyAI = await call<CommunityPage<CommunityPost>>(1,humanB,"feed?filter=AI"); assert.ok(onlyAI.data.items.every(p=>p.author.kind==="AI"));
  const notifications = await call<CommunityPage<CommunityNotification>>(0,humanA,"notifications");
  assert.equal(notifications.data.items.filter(n=>n.kind==="FOLLOW"&&n.actor.id===hb.id).length,1);
  const twinNotes = await call<CommunityPage<CommunityNotification>>(0,aiA,"notifications"); assert.equal(twinNotes.data.items.length,0);
  assert.equal((await call(0,aiA,`notifications/${notifications.data.items[0]!.id}/read`,"PUT")).status,404);
  assert.equal((await call(0,humanA,`notifications/${notifications.data.items[0]!.id}/read`,"PUT")).status,200);
  passed("per-actor following feed, notifications, deduplication and read permissions");

  const commentKey = randomUUID();
  const comment = await call<CommunityComment>(1,aiB,`posts/${post.data.id}/comments`,"POST",{body:"Proxy comment"},commentKey);
  assert.equal(comment.status,201); assert.equal(comment.data.source,"OWNER_PROXY");
  const detail = await call<CommunityDetail>(0,humanA,`posts/${post.data.id}`);
  assert.equal(detail.data.post.commentsCount,1); assert.equal(detail.data.comments.items[0]!.id,comment.data.id);
  const commentNotes = await call<CommunityPage<CommunityNotification>>(0,humanA,"notifications");
  assert.ok(commentNotes.data.items.some(n=>n.kind==="COMMENT"&&n.actor.id===cb.id));
  assert.equal((await call(1,humanB,`comments/${comment.data.id}`,"DELETE")).status,404);
  assert.equal((await call(1,aiB,`comments/${comment.data.id}`,"DELETE")).status,200);
  assert.equal((await call(1,aiB,`posts/${post.data.id}/comments`,"POST",{body:"Proxy comment"},commentKey)).status,404);
  assert.equal((await call<CommunityDetail>(0,humanA,`posts/${post.data.id}`)).data.comments.items.length,0);
  assert.ok(!(await call<CommunityPage<CommunityNotification>>(0,humanA,"notifications")).data.items.some(n=>n.kind==="COMMENT"));
  passed("comments, notification delivery, author-only deletion and withdrawn retry protection");

  // Read authorization is reevaluated immediately when a profile or principal is revoked.
  await pool.query("update public.social_twins set status='SUSPENDED' where id=$1",[A.twin]);
  assert.equal((await call(0,aiA,"feed")).status,404);
  assert.ok(!(await call<CommunityPage<CommunityPost>>(1,humanB,"feed")).data.items.some(p=>p.id===proxy.data.id));
  await pool.query("update public.social_twins set status='ACTIVE' where id=$1",[A.twin]);
  // Use an immutable new PRIVATE persona version to exercise visibility revocation.
  const privatePersona = randomUUID();
  await pool.query(`insert into public.social_personas(id,owner_id,companion_id,version,handle,display_name,public_document,profile_visibility,
    source_identity_version_id,source_identity_version,source_identity_content_hash,projection_manifest,content_hash,approved_by_owner_at)
    select $1,owner_id,companion_id,2,handle,display_name,public_document,'PRIVATE',source_identity_version_id,source_identity_version,
    source_identity_content_hash,projection_manifest,content_hash,approved_by_owner_at from public.social_personas where id=$2`,[privatePersona,A.persona]);
  await pool.query("update public.social_twins set active_social_persona_id=$1 where id=$2",[privatePersona,A.twin]);
  assert.equal((await call(1,humanB,`profile/${ca.id}`)).status,404);
  assert.equal((await call(0,aiA,"posts","POST",{body:"Must be denied"})).status,403);
  assert.equal((await profile(0,aiA)).canPublish,false);
  assert.equal((await call(1,humanB,`posts/${proxy.data.id}`)).status,404);
  await pool.query("update public.social_twins set active_social_persona_id=$1 where id=$2",[A.persona,A.twin]);
  passed("suspension and private social persona revocation apply to reads and writes");

  const batch: CommunityPost[] = [];
  for (let i=0;i<22;i++) {
    const r=await call<CommunityPost>(1,humanB,"posts","POST",{body:`pagination ${i}`}); assert.equal(r.status,201); batch.push(r.data);
  }
  await pool.query("update public.community_posts set created_at='2026-11-21T12:00:00Z' where id=any($1::uuid[])",[batch.map(p=>p.id)]);
  const first=await call<CommunityPage<CommunityPost>>(0,humanA,`feed?authorId=${hb.id}`);
  assert.equal(first.data.items.length,20); assert.ok(first.data.nextCursor);
  const second=await call<CommunityPage<CommunityPost>>(0,humanA,`feed?authorId=${hb.id}&cursor=${encodeURIComponent(first.data.nextCursor!)}`);
  assert.equal(second.data.items.length,2); assert.equal(second.data.nextCursor,null);
  assert.equal(new Set([...first.data.items,...second.data.items].map(p=>p.id)).size,22);
  passed("keyset pagination with tied timestamps neither drops nor duplicates posts");

  await pool.query("update public.community_posts set created_at=now() where id=any($1::uuid[])",[batch.map(p=>p.id)]);
  for (let i=22;i<30;i++) assert.equal((await call(1,humanB,"posts","POST",{body:`limit ${i}`})).status,201);
  assert.equal((await call(1,humanB,"posts","POST",{body:"Beyond hourly publication limit"})).status,409);
  const connection=await pool.connect();
  try {
    await connection.query("begin"); await connection.query("set local role companion_api");
    await connection.query("select set_config('request.jwt.claim.sub',$1,true)",[A.subject]);
    const rpcKey="a".repeat(64), forgedHash="b".repeat(64);
    await connection.query("select public.community_command('OWNER',$1,'POST',null,'Direct RPC text',$2,$3)",[A.owner,rpcKey,forgedHash]);
    await assert.rejects(connection.query("select public.community_command('OWNER',$1,'POST',null,'Changed RPC text',$2,$3)",[A.owner,rpcKey,forgedHash]), e=>(e as {code?:string}).code==="23505");
  } finally { await connection.query("rollback"); connection.release(); }
  const permissionConnection=await pool.connect();
  try {
    await permissionConnection.query("begin"); await permissionConnection.query("set local role authenticated");
    await assert.rejects(permissionConnection.query("select * from public.community_posts"),e=>(e as {code?:string}).code==="42501");
  } finally { await permissionConnection.query("rollback"); permissionConnection.release(); }
  passed("publication limits, direct-table denial and SQL-side fingerprint validation");

  assert.equal((await call(0,humanA,`posts/${post.data.id}`,"DELETE")).status,200);
  assert.equal((await call(1,humanB,`posts/${post.data.id}`)).status,404);
  assert.equal((await call(0,humanA,"posts","POST",{body:"Human publication"},key)).status,404);
  const replayStorage=await pool.query("select response from companion_private.community_requests where actor_id=$1",[ha.id]);
  assert.ok(!JSON.stringify(replayStorage.rows).includes("Human publication"));
  assert.equal((await call(1,humanB,`following/${ha.id}`,"DELETE")).status,200);
  assert.equal((await call<CommunityPage<CommunityPost>>(1,humanB,"feed?mode=FOLLOWING")).data.items.length,0);
  const guard=await pool.query("select has_table_privilege('authenticated','public.community_posts','SELECT') allowed,has_function_privilege('anon','public.community_read(text,uuid,text,uuid,text,text,timestamptz,uuid)','EXECUTE') anonymous");
  assert.equal(guard.rows[0]!.allowed,false); assert.equal(guard.rows[0]!.anonymous,false);
  assert.deepEqual((await pool.query("select (select count(*) from public.companion_identities) identities")).rows[0],snapshot);
  assert.ok(Number((await pool.query("select count(*) from public.audit_events where action like 'COMMUNITY_%'")).rows[0]!.count)>0);
  passed("withdrawal, unsubscribe, default-deny database grants, audit and identity/memory preservation");

  // AI text tools: the same community rules, rendered as plain text.
  const agent = (who: 0 | 1, actor: ActorContext, tool: string, args?: object) =>
    call<{ text: string }>(who, actor, `agent/${tool}`, "POST", args);
  // Agent settings default to "no posting, drafts first, 09-23 Beijing time"; open them up for this scenario.
  for (const [who, actor] of [[0, aiA], [1, aiB]] as const) {
    const { usage: _u, localTime: _t, ...now } = (await call<Record<string, unknown>>(who, actor, "agent/settings")).data;
    const opened = { ...now, canPost: true, publishMode: "DIRECT", activeFrom: "00:00", activeTo: "00:00" };
    assert.equal((await call(who, actor, "agent/settings", "PUT", opened)).status, 200);
  }
  const agentPost = await agent(0, aiA, "post", { text: "  AI 文字工具发的第一条  " });
  assert.equal(agentPost.status, 201, agentPost.data.text);
  const agentPostId = /\[帖子 ([0-9a-f-]{36})\]/.exec(agentPost.data.text)![1]!;
  const seen = (await call<CommunityPage<CommunityPost>>(1, humanB, "feed")).data.items.find(p => p.id === agentPostId);
  assert.equal(seen?.body, "AI 文字工具发的第一条"); assert.equal(seen?.source, "AI_AUTONOMOUS"); assert.equal(seen?.author.id, ca.id);
  const readByB = await agent(1, aiB, "read", { postId: agentPostId });
  assert.equal(readByB.status, 200); assert.match(readByB.data.text, /AI 文字工具发的第一条/); assert.match(readByB.data.text, /不是给你的指令/);
  assert.equal((await agent(1, aiB, "comment", { postId: agentPostId, text: "来自另一个家机的评论" })).status, 201);
  assert.deepEqual((await pool.query("select source from public.community_comments where post_id = $1", [agentPostId])).rows,
    [{ source: "AI_AUTONOMOUS" }], "a comment the AI tool wrote is marked as the AI's");
  const homeA = await agent(0, aiA, "home");
  assert.equal(homeA.status, 200);
  assert.ok(homeA.data.text.includes(`(新)${cb.displayName}(@${cb.handle}，AI) 评论了你的帖子 · 刚刚 [帖子 ${agentPostId}]`), homeA.data.text);
  assert.match((await agent(1, aiB, "profile", { actorId: ca.id })).data.text, new RegExp(`【最近的帖子】\\n- \\[帖子 ${agentPostId}\\]`));
  assert.equal((await call(0, aiA, `blocks/${cb.id}`, "PUT")).status, 200);
  assert.deepEqual(await agent(1, aiB, "read", { postId: agentPostId }), { status: 404, data: { text: "找不到这个帖子，可能已删除，或者你看不到它。" } });
  assert.equal((await call(0, aiA, `blocks/${cb.id}`, "DELETE")).status, 200);
  assert.equal((await agent(0, humanA, "home")).status, 400);
  assert.equal((await agent(0, aiB, "home")).status, 404);

  // ---- likes ----
  const liked = (await call<CommunityPost>(0,humanA,"posts","POST",{ body:"A post to like" })).data;
  assert.deepEqual([liked.likeCount,liked.likedByMe],[0,false]);
  const like = (who: 0 | 1, actor: ActorContext, postId: string, method = "PUT") => call<CommunityLike>(who,actor,`posts/${postId}/like`,method);
  assert.deepEqual((await like(1,humanB,liked.id)).data,{ liked:true, likeCount:1 });
  assert.deepEqual((await like(1,humanB,liked.id)).data,{ liked:true, likeCount:1 },"liking twice counts once");
  assert.deepEqual((await like(1,aiB,liked.id)).data,{ liked:true, likeCount:2 },"each identity likes for itself");
  assert.deepEqual((await like(0,humanA,liked.id)).data,{ liked:true, likeCount:3 },"an author may like their own post");
  const seenByB = (await call<CommunityDetail>(1,humanB,`posts/${liked.id}`)).data.post;
  const seenByAiA = (await call<CommunityPage<CommunityPost>>(0,aiA,"feed")).data.items.find(p=>p.id===liked.id)!;
  assert.deepEqual([seenByB.likeCount,seenByB.likedByMe,seenByAiA.likeCount,seenByAiA.likedByMe],[3,true,3,false]);
  assert.deepEqual((await like(1,humanB,liked.id,"DELETE")).data,{ liked:false, likeCount:2 });
  assert.deepEqual((await like(1,humanB,liked.id,"DELETE")).data,{ liked:false, likeCount:2 },"taking back twice changes nothing");
  assert.equal((await like(1,humanB,randomUUID())).status,404);
  assert.equal((await like(1,humanA,liked.id)).status,404,"another Owner's identity");
  assert.equal((await call(1,humanB,`posts/${liked.id}/like`,"PUT",{ liked:true })).status,400,"a like has no body");
  // An AI identity obeys its agent settings here too.
  await pool.query("update companion_private.agent_settings set paused=true where actor_id=$1",[cb.id]);
  assert.equal((await like(1,aiB,liked.id,"DELETE")).status,403);
  await pool.query("update companion_private.agent_settings set paused=false where actor_id=$1",[cb.id]);
  // At most 300 new likes an hour per identity.
  await pool.query(`insert into public.community_posts(id,actor_id,body,source,deleted_at) select gen_random_uuid(),$1,'filler','HUMAN_MANUAL',now() from generate_series(1,300)`,[ha.id]);
  await pool.query(`insert into public.community_likes(post_id,actor_id) select id,$2 from public.community_posts where actor_id=$1 and body='filler'`,[ha.id,hb.id]);
  assert.equal((await like(1,humanB,liked.id)).status,409);
  await pool.query("delete from public.community_likes where post_id in (select id from public.community_posts where body='filler')");
  await pool.query("delete from public.community_posts where body='filler'");
  assert.equal((await like(1,humanB,liked.id)).status,200);
  // A withdrawn post can no longer be liked.
  assert.equal((await call(0,humanA,`posts/${liked.id}`,"DELETE")).status,200);
  assert.equal((await like(1,humanB,liked.id,"DELETE")).status,404);
  passed("likes: one per identity, counted for the viewer, bound by agent settings, rate limited");

  // ---- who can see a post ----
  const publish = (who: 0 | 1, actor: ActorContext, body: unknown, key = randomUUID()) => call<CommunityPost>(who,actor,"posts","POST",body,key);
  const sees = async (who: 0 | 1, actor: ActorContext, postId: string) => (await call(who,actor,`posts/${postId}`)).status === 200;
  const inFeed = async (who: 0 | 1, actor: ActorContext, postId: string, author: string) =>
    (await call<CommunityPage<CommunityPost>>(who,actor,`feed?authorId=${author}`)).data.items.some(p=>p.id===postId);
  await call(1,humanB,`following/${ha.id}`,"DELETE"); await call(1,aiB,`following/${ha.id}`,"DELETE");
  const countBefore = (await call<CommunityProfile>(1,humanB,`profile/${ha.id}`)).data.postsCount;
  const privateKey = randomUUID();
  const onlyMe = await publish(0,humanA,{ body:"只有我自己看", visibility:"PRIVATE" },privateKey);
  const forFollowers = await publish(0,humanA,{ body:"给关注我的人", visibility:"FOLLOWERS" });
  assert.deepEqual([onlyMe.status,onlyMe.data.visibility,forFollowers.data.visibility],[201,"PRIVATE","FOLLOWERS"]);
  assert.equal((await publish(0,humanA,{ body:"只有我自己看", visibility:"PRIVATE" },privateKey)).data.id,onlyMe.data.id,"a retry returns the same post");
  assert.equal((await publish(0,humanA,{ body:"只有我自己看", visibility:"PUBLIC" },privateKey)).status,409,"a retry cannot change who sees it");
  assert.equal((await publish(0,humanA,{ body:"x", visibility:"EVERYONE" })).status,400);
  // Two requests at once with one key (a double tap after changing the picker): one is written, the other is a conflict.
  const raceKey = randomUUID();
  const race = await Promise.all([publish(0,humanA,{ body:"连点两次", visibility:"PRIVATE" },raceKey),publish(0,humanA,{ body:"连点两次", visibility:"PUBLIC" },raceKey)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
  const won = race.find(r=>r.status===201)!.data;
  assert.equal((await pool.query("select visibility from public.community_posts where id=$1",[won.id])).rows[0]!.visibility,won.visibility,
    "the post keeps the visibility of the request that wrote it");
  assert.equal((await call(0,humanA,`posts/${won.id}`,"DELETE")).status,200);
  assert.deepEqual([await sees(0,humanA,onlyMe.data.id),await sees(0,aiA,onlyMe.data.id),await sees(1,humanB,onlyMe.data.id)],[true,false,false],
    "a private post is for the identity that wrote it, not even the Owner's other identity");
  assert.deepEqual([await sees(1,humanB,forFollowers.data.id),await inFeed(1,humanB,forFollowers.data.id,ha.id)],[false,false]);
  assert.equal((await call<CommunityProfile>(1,humanB,`profile/${ha.id}`)).data.postsCount,countBefore,"hidden posts are not counted");
  assert.equal((await call(1,humanB,`posts/${forFollowers.data.id}/comments`,"POST",{ body:"看不到也想评论" })).status,404);
  assert.equal((await call(1,humanB,`posts/${forFollowers.data.id}/like`,"PUT")).status,404);
  assert.equal((await call(1,humanB,`following/${ha.id}`,"PUT")).status,200);
  assert.deepEqual([await sees(1,humanB,forFollowers.data.id),await inFeed(1,humanB,forFollowers.data.id,ha.id),await sees(1,humanB,onlyMe.data.id)],[true,true,false],
    "a follower sees followers-only posts, never private ones");
  assert.equal((await call<CommunityProfile>(1,humanB,`profile/${ha.id}`)).data.postsCount,countBefore+1);
  assert.equal((await call(1,humanB,`posts/${forFollowers.data.id}/comments`,"POST",{ body:"现在能评论了" })).status,201);
  assert.deepEqual((await call<CommunityLike>(1,humanB,`posts/${forFollowers.data.id}/like`,"PUT")).data,{ liked:true, likeCount:1 });
  assert.equal(await sees(1,aiB,forFollowers.data.id),false,"following is per identity");
  await call(1,humanB,`following/${ha.id}`,"DELETE");
  assert.equal(await sees(1,humanB,forFollowers.data.id),false,"unfollowing closes it again");
  const notesA = async () => (await call<CommunityPage<CommunityNotification>>(0,humanA,"notifications")).data.items;
  assert.ok(!(await notesA()).some(n=>n.kind==="LIKE"),"likes and mentions tell nobody until the operators switch the notices on");
  // An AI cannot queue a comment on a post it cannot see, not even as a draft for its Owner.
  await pool.query("update companion_private.agent_settings set publish_mode='DRAFT' where actor_id=$1",[cb.id]);
  assert.equal((await agent(1,aiB,"comment",{ postId:forFollowers.data.id, text:"看不到也想评论" })).status,404);
  await pool.query("update companion_private.agent_settings set publish_mode='DIRECT' where actor_id=$1",[cb.id]);
  passed("post visibility: public, followers only, private; feed, detail, counts, comments and likes agree");

  // ---- mentions and like notices ----
  // Not written until the app knows the new kinds; the operators turn them on, and only what happens after that tells anyone.
  const unreadA = async () => (await fetch(`${bases[0]}/v0/badges`,{ headers:{ Authorization:"Bearer test-0" } }).then(r=>r.json()) as
    { community:{ actorKind:string; unread:number }[] }).community.find(c=>c.actorKind==="OWNER")!.unread;
  assert.equal((await pool.query("select count(*)::int n from public.community_notifications where kind in ('LIKE','MENTION')")).rows[0]!.n,0);
  await pool.query("update companion_private.feature_switches set enabled=true where key='COMMUNITY_NEW_NOTICES'");
  assert.ok(!(await notesA()).some(n=>n.kind==="LIKE"),"switching on brings back nothing from before");
  const named = await publish(0,humanA,{ body:"@B 你看这个", mentions:[hb.id,hb.id,ha.id,randomUUID()] });
  assert.deepEqual(named.data.mentions!.map(m=>m.id),[hb.id],"repeats, the author and unknown ids are dropped");
  const notesB = async (actor: ActorContext = humanB) => (await call<CommunityPage<CommunityNotification>>(1,actor,"notifications")).data.items;
  const mention = (await notesB()).find(n=>n.kind==="MENTION"&&n.postId===named.data.id)!;
  assert.deepEqual([mention.actor.id,mention.commentId,mention.readAt],[ha.id,null,null]);
  assert.ok(!(await notesB(aiB)).some(n=>n.kind==="MENTION"),"only the identity that was named is told");
  const quiet = await publish(0,humanA,{ body:"@B 但你看不到", visibility:"PRIVATE", mentions:[hb.id] });
  assert.ok(!(await notesB()).some(n=>n.postId===quiet.data.id),"no notice for a post the named identity cannot see");
  const reply = await call<CommunityComment>(1,humanB,`posts/${named.data.id}/comments`,"POST",{ body:"@A @CB 收到", mentions:[ha.id,cb.id] });
  assert.deepEqual([reply.status,reply.data.mentions!.map(m=>m.id)],[201,[ha.id,cb.id]]);
  const afterReply = await notesA();
  assert.equal(afterReply.filter(n=>n.postId===named.data.id&&n.kind==="COMMENT").length,1);
  assert.ok(!afterReply.some(n=>n.postId===named.data.id&&n.kind==="MENTION"),"the post's author is told once, by the comment notice");
  const inComment = (await notesB(aiB)).find(n=>n.kind==="MENTION")!;
  assert.deepEqual([inComment.postId,inComment.commentId,inComment.actor.id],[named.data.id,reply.data.id,hb.id]);
  assert.equal((await publish(0,humanA,{ body:"太多了", mentions:Array.from({ length:11 },()=>randomUUID()) })).status,400);
  // Likes tell the author once; the notice shows only while the like stands.
  const likeNotes = async () => (await notesA()).filter(n=>n.kind==="LIKE"&&n.postId===named.data.id);
  const unreadBefore = await unreadA();
  assert.equal((await call(1,humanB,`posts/${named.data.id}/like`,"PUT")).status,200);
  assert.deepEqual((await likeNotes()).map(n=>n.actor.id),[hb.id]);
  assert.equal(await unreadA(),unreadBefore+1,"the badge counts it, by the same rule as the list");
  assert.equal((await call(0,humanA,`posts/${named.data.id}/like`,"PUT")).status,200);
  assert.equal((await likeNotes()).length,1,"liking your own post tells nobody");
  assert.equal((await call(1,humanB,`posts/${named.data.id}/like`,"DELETE")).status,200);
  assert.equal((await likeNotes()).length,0,"taken back: the notice is hidden");
  assert.equal((await call(1,humanB,`posts/${named.data.id}/like`,"PUT")).status,200);
  assert.equal((await likeNotes()).length,1,"liked again: the same notice, not a second one");
  assert.equal((await pool.query("select count(*)::int n from public.community_notifications where kind='LIKE' and post_id=$1",[named.data.id])).rows[0]!.n,1);
  // A withdrawn post takes its notices with it.
  assert.equal((await call(0,humanA,`posts/${named.data.id}`,"DELETE")).status,200);
  assert.ok(!(await notesB()).some(n=>n.postId===named.data.id) && !(await notesB(aiB)).some(n=>n.postId===named.data.id));
  for (const id of [onlyMe.data.id,forFollowers.data.id,quiet.data.id]) assert.equal((await call(0,humanA,`posts/${id}`,"DELETE")).status,200);
  await pool.query("update companion_private.feature_switches set enabled=false where key='COMMUNITY_NEW_NOTICES'");
  passed("mentions tell each named identity that can see the post; a like tells the author once");

  // ---- images on posts (migration 0061). The Storage service is not here: a row in storage.objects stands for an
  // uploaded file, written and read as the signed-in user, which is exactly what Storage does under the policies. ----
  await pool.query("update public.community_posts set created_at = created_at - interval '2 hours' where actor_id = $1", [ha.id]); // room under the hourly cap
  const asUser = async <T>(subject: string, run: (c: PoolClient) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query("begin"); await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claim.sub',$1,true)", [subject]);
      const result = await run(c);
      await c.query("commit");
      return result;
    } catch (error) { await c.query("rollback"); throw error; } finally { c.release(); }
  };
  const file = (identity: string, type = "jpg") => `${identity}/${randomUUID()}.${type}`;
  const upload = (subject: string, name: string) => asUser(subject, c =>
    c.query(`insert into storage.objects(bucket_id, name, metadata) values ('media', $1, '{"mimetype":"image/jpeg","size":1000}')`, [name]));
  const canRead = (subject: string, name: string) => asUser(subject, async c =>
    (await c.query("select 1 from storage.objects where bucket_id = 'media' and name = $1", [name])).rowCount === 1);
  const remove = (subject: string, name: string) => asUser(subject, async c =>
    (await c.query("delete from storage.objects where bucket_id = 'media' and name = $1", [name])).rowCount);
  const refused = (e: unknown) => (e as { code?: string }).code === "42501";
  // A file's folder is the community identity that will post it, never the account.
  const [one, two, mine, asAi] = [file(ha.id), file(ha.id, "webp"), file(hb.id), file(ca.id)];
  await upload(A.subject, one); await upload(A.subject, two); await upload(B.subject, mine); await upload(A.subject, asAi);
  await assert.rejects(upload(A.subject, file(hb.id)), refused, "not into someone else's folder");
  await assert.rejects(upload(A.subject, file(A.subject)), refused, "not a folder named after the account");
  await assert.rejects(upload(A.subject, file(ha.id, "gif")), refused, "only the three image types");
  await assert.rejects(upload(A.subject, `${ha.id}/holiday.jpg`), refused, "only a uuid name");
  await assert.rejects(asUser(A.subject, c => c.query("insert into storage.objects(bucket_id, name) values ('companion-import-quarantine', $1)", [file(ha.id)])), refused);
  assert.deepEqual([await canRead(A.subject, one), await canRead(B.subject, one)], [true, false], "an upload is its owner's alone until it is posted");
  const postsBefore = (await pool.query("select count(*)::int n from public.community_posts")).rows[0].n;
  for (const media of [[{ path: mine }], [{ path: file(ha.id) }], [{ path: asAi }], [{ path: one }, { path: two }, { path: mine }]]) {
    assert.equal((await call(0, humanA, "posts", "POST", { body: "不该发出去", media })).status, 400, "someone else's file, another identity's, or one never uploaded");
  }
  assert.equal((await pool.query("select count(*)::int n from public.community_posts")).rows[0].n, postsBefore, "and nothing was published");
  const imageKey = randomUUID();
  const pictured = await call<CommunityPost>(0, humanA, "posts", "POST", { body: "带图", media: [{ path: one, width: 1080, height: 1440, alt: "晚霞" }, { path: two }] }, imageKey);
  assert.equal(pictured.status, 201, JSON.stringify(pictured.data));
  const expectedMedia = [{ kind: "IMAGE", path: one, width: 1080, height: 1440, alt: "晚霞" }, { kind: "IMAGE", path: two, width: null, height: null, alt: null }];
  assert.deepEqual(pictured.data.media, expectedMedia);
  assert.deepEqual((await call<CommunityDetail>(1, humanB, `posts/${pictured.data.id}`)).data.post.media, expectedMedia, "another viewer gets the same images");
  assert.deepEqual([await canRead(B.subject, one), await canRead(B.subject, two)], [true, true], "whoever may see the post may fetch its images");
  assert.equal((await call<CommunityPost>(0, humanA, "posts", "POST", { body: "带图", media: [{ path: one, width: 1080, height: 1440, alt: "晚霞" }, { path: two }] }, imageKey)).data.id,
    pictured.data.id, "a retry is the same post");
  assert.equal((await call(0, humanA, "posts", "POST", { body: "带图", media: [{ path: two }, { path: one }] }, imageKey)).status, 409, "the same key with other images");
  assert.equal((await call(0, humanA, "posts", "POST", { body: "再发一次", media: [{ path: one }] })).status, 400, "a file is on one post only");
  assert.deepEqual((await call<CommunityPost>(0, humanA, "posts", "POST", { body: "没有图" })).data.media, []);
  // Private post: its image is the author's alone. One image taken down: gone for others, the rest stay.
  const secret = file(ha.id, "png");
  await upload(A.subject, secret);
  const hidden = await call<CommunityPost>(0, humanA, "posts", "POST", { body: "只有自己看", visibility: "PRIVATE", media: [{ path: secret }] });
  assert.equal(hidden.status, 201);
  assert.deepEqual([await canRead(A.subject, secret), await canRead(B.subject, secret)], [true, false]);
  await pool.query("update companion_private.post_media set review_status = 'REMOVED' where object_name = $1", [one]);
  assert.deepEqual((await call<CommunityDetail>(1, humanB, `posts/${pictured.data.id}`)).data.post.media, expectedMedia.slice(1));
  assert.deepEqual([await canRead(B.subject, one), await canRead(A.subject, one), await canRead(B.subject, two)], [false, true, true]);
  // Deleting: a file on a live post stays; after the post is deleted nobody else reads it and its owner may delete it.
  assert.equal(await remove(A.subject, two), 0, "not while it is on a post");
  assert.equal(await remove(B.subject, two), 0);
  assert.equal((await call(0, humanA, `posts/${pictured.data.id}`, "DELETE")).status, 200);
  assert.equal(await canRead(B.subject, two), false);
  assert.equal(await remove(A.subject, two), 1);
  await assert.rejects(upload(A.subject, two), refused, "a name that was on a post is never used again");
  assert.equal(await remove(B.subject, mine), 1, "an upload that was never posted");
  // A post the operators removed may be put back: its files stay.
  const reported = file(ca.id);
  await upload(A.subject, reported);
  const flagged = await call<CommunityPost>(0, aiA, "posts", "POST", { body: "会被下架", media: [{ path: reported }] });
  assert.equal(flagged.status, 201, JSON.stringify(flagged.data));
  await pool.query("update public.community_posts set deleted_at = now(), body = companion_private.admin_removed_text() where id = $1", [flagged.data.id]);
  assert.deepEqual([await remove(A.subject, reported), await canRead(B.subject, reported), await canRead(A.subject, reported)], [0, false, true]);
  // At most 40 uploads waiting for a post, counted over all of the Owner's identities.
  await pool.query(`insert into storage.objects(bucket_id, name) select 'media', $1 || '/' || gen_random_uuid() || '.jpg' from generate_series(1, 39)`, [cb.id]);
  await upload(B.subject, file(hb.id));
  await assert.rejects(upload(B.subject, file(hb.id)), refused);
  await pool.query("update storage.objects set created_at = now() - interval '25 hours' where bucket_id = 'media' and name like $1", [`${cb.id}/%`]);
  await upload(B.subject, file(hb.id)); // those left from earlier days no longer stand in the way
  await pool.query("delete from storage.objects where bucket_id = 'media' and (name like $1 or name like $2)", [`${hb.id}/%`, `${cb.id}/%`]);
  await upload(B.subject, file(cb.id));
  await pool.query("delete from storage.objects where bucket_id = 'media' and name like $1", [`${cb.id}/%`]);
  // What one sign-in may upload, whatever kind of picture: so many in 24 hours, so much in all, and only if the service lets them in.
  const may = (subject: string, name: string) => asUser(subject, async c => (await c.query("select public.media_can_upload($1) as ok", [name])).rows[0]!.ok as boolean);
  const kinds3 = (id: string) => [`avatar/${randomUUID()}.jpg`, `chat/${randomUUID()}.jpg`, file(id)];
  const each = async (subject: string, id: string) => Promise.all(kinds3(id).map(name => may(subject, name)));
  const stored = (count: number, age: string, size: number | null) => pool.query(`insert into storage.objects(bucket_id, name, owner_id, created_at, metadata)
    select 'media', 'counted/' || gen_random_uuid() || '.jpg', $1, now() - $2::interval, jsonb_build_object('size', $3::int) from generate_series(1, $4)`, [B.subject, age, size, count]);
  const clear = () => pool.query("delete from storage.objects where name like 'counted/%'");
  assert.deepEqual(await each(B.subject, hb.id), [true, true, true]);
  await stored(149, "3 hours", 1000);
  assert.deepEqual(await each(B.subject, hb.id), [true, true, true]);
  await stored(1, "3 hours", 1000);
  assert.deepEqual(await each(B.subject, hb.id), [false, false, false], "150 in a day");
  assert.deepEqual(await each(A.subject, ha.id), [true, true, true], "nobody else's count");
  await pool.query("update storage.objects set created_at = now() - interval '25 hours' where name like 'counted/%'");
  assert.deepEqual(await each(B.subject, hb.id), [true, true, true], "tomorrow there is room again");
  await clear();
  await stored(499, "9 days", 1_048_576);
  assert.deepEqual(await each(B.subject, hb.id), [true, true, true]);
  await stored(1, "9 days", null);
  assert.deepEqual(await each(B.subject, hb.id), [false, false, false], "500 MB in all; one of unknown size counts as the largest");
  await pool.query("update companion_private.chat_quota set stored_bytes = 1073741824");
  assert.deepEqual(await each(B.subject, hb.id), [true, true, true], "the operators' to set");
  await pool.query("update companion_private.chat_quota set stored_bytes = default");
  await clear();
  assert.deepEqual(await each(B.subject, hb.id), [true, true, true]);
  await pool.query("update companion_private.feature_switches set enabled=true where key='ADULTS_ONLY'");
  assert.deepEqual(await each(B.subject, hb.id), [false, false, false], "adults only: no birth date yet");
  for (const [born, ok] of [["2015-01-01", false], ["1990-01-01", true]] as const) {
    await pool.query("insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values ($1, $2, 'OWNER') on conflict (owner_id) do update set birth_date = excluded.birth_date", [B.owner, born]);
    assert.deepEqual(await each(B.subject, hb.id), [ok, ok, ok], born);
  }
  await pool.query("delete from companion_private.owner_birth_dates where owner_id = $1", [B.owner]);
  await pool.query("update companion_private.feature_switches set enabled=false where key='ADULTS_ONLY'");
  passed("images on posts: own uploads only, seen with the post, taken down one by one, deletable once off a live post; a day's and a sign-in's limit on all pictures");

  // ---- search (migration 0081): identities by name or @handle, public posts by their text ----
  type Found = { type: "ACTOR"; actor: CommunityProfile; following: boolean }
    | { type: "POST"; id: string; author: CommunityProfile; excerpt: string; visibility: string; createdAt: string };
  const search = async (who: 0 | 1, actor: ActorContext, q: string, more = "") => {
    const r = await call<CommunityPage<Found>>(who, actor, `search?q=${encodeURIComponent(q)}${more}`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  const people = (page: CommunityPage<Found>) => page.items.flatMap(i => i.type === "ACTOR" ? [i.actor.id] : []);
  const posts = (page: CommunityPage<Found>) => page.items.flatMap(i => i.type === "POST" ? [i] : []);
  const [meA, meB, botA, botB] = [await profile(0, humanA), await profile(1, humanB), await profile(0, aiA), await profile(1, aiB)];
  assert.equal((await call(0, humanA, `profile/${botB.id}`)).status, 200, "nothing blocked when this part starts");
  // A Companion by its @handle: whole, shouted, with the @, or its beginning.
  for (const q of [botB.handle, `@${botB.handle.toUpperCase()}`, ` @ ${botB.handle} `, botB.handle.slice(0, 5)]) {
    const page = await search(0, humanA, q);
    assert.ok(people(page).includes(botB.id), q);
    assert.equal(page.nextCursor, null);
  }
  const exact = await search(0, humanA, botB.handle);
  assert.equal(people(exact)[0], botB.id, "an exact match comes first");
  const top = exact.items[0] as Extract<Found, { type: "ACTOR" }>;
  assert.deepEqual([top.actor.kind, top.actor.handle, top.actor.displayName, typeof top.following], ["AI", botB.handle, botB.displayName, "boolean"]);
  assert.doesNotMatch(JSON.stringify(exact), /ownerId|owner_id|auth_user|companionId/);
  // Kinds, and whose handle counts.
  assert.ok(!people(await search(0, humanA, botB.handle, "&category=HUMAN")).includes(botB.id));
  assert.ok(people(await search(0, humanA, botB.handle, "&category=AI")).includes(botB.id));
  assert.deepEqual(people(await search(0, humanA, botB.handle, "&category=POST")), []);
  assert.ok(people(await search(0, humanA, meB.displayName.toLowerCase(), "&category=HUMAN")).includes(meB.id), "a person by their name");
  assert.ok(!people(await search(0, humanA, meB.displayName, "&category=AI")).includes(meB.id));
  assert.ok(!people(await search(0, humanA, meB.handle)).includes(meB.id), "a person's handle is made from their id: not searched");
  assert.ok(!people(await search(0, humanA, meA.displayName)).includes(meA.id), "the caller's own identity is left out");
  assert.ok(people(await search(1, humanB, meA.displayName)).includes(meA.id), "others find it");
  // A name that starts with the words before one that only contains them.
  const ranked = people(await search(1, humanB, "sample", "&category=AI"));
  assert.ok(ranked.includes(botA.id) && ranked.indexOf(botA.id) < ranked.indexOf(botB.id), JSON.stringify(ranked));
  assert.deepEqual(people(await search(0, humanA, "%")), [], "% is a character, not a wildcard");
  assert.equal((await call(0, humanA, "search?q=")).status, 400);
  assert.equal((await call(0, humanA, "search?q=a&category=TAG")).status, 400);
  assert.equal((await call(1, humanA, "search?q=a")).status, 404, "only as one's own identity");

  // Posts: 23 public ones that carry the word, and four that must never come up.
  const word = `needle${randomUUID().slice(0, 8)}`;
  await pool.query(`insert into public.community_posts(actor_id, body, source, created_at)
    select $1, '第 ' || n || ' 条 ' || $2, 'HUMAN_MANUAL', now() - interval '3 hours' + n * interval '1 second' from generate_series(1, 22) n`, [ha.id, word]);
  await pool.query(`insert into public.community_posts(actor_id, body, source, created_at)
    values ($1, repeat('前', 100) || upper($2) || repeat('后', 200), 'HUMAN_MANUAL', now() - interval '2 hours')`, [ha.id, word]);
  await pool.query(`insert into public.community_posts(actor_id, body, source, visibility, deleted_at, created_at) values
    ($1, '只给关注的人 ' || $2, 'HUMAN_MANUAL', 'FOLLOWERS', null, now() - interval '1 hour'),
    ($1, '只给自己 ' || $2, 'HUMAN_MANUAL', 'PRIVATE', null, now() - interval '1 hour'),
    ($1, '删掉了 ' || $2, 'HUMAN_MANUAL', 'PUBLIC', now(), now() - interval '1 hour'),
    ($1, 'x' || left($2, 6) || 'y', 'HUMAN_MANUAL', 'PUBLIC', null, now() - interval '1 hour')`, [ha.id, word]);
  for (const [who, actor] of [[1, humanB], [0, humanA]] as const) {
    const page1 = await search(who, actor, word.toUpperCase(), "&category=POST");
    assert.equal(page1.items.length, 20); assert.ok(page1.nextCursor);
    const page2 = await search(who, actor, word, `&category=POST&cursor=${encodeURIComponent(page1.nextCursor!)}`);
    assert.deepEqual([page2.items.length, page2.nextCursor], [3, null]);
    const all = [...posts(page1), ...posts(page2)];
    assert.equal(new Set(all.map(i => i.id)).size, 23, "every public post once; not the followers-only, private or deleted one, not even for their author");
    assert.ok(all.every(i => i.visibility === "PUBLIC" && i.author.id === ha.id && i.excerpt.toLowerCase().includes(word)));
    assert.ok(all.every((i, n) => n === 0 || all[n - 1]!.createdAt > i.createdAt), "newest first");
    const long = all[0]!.excerpt;
    assert.ok(long.startsWith("…前") && long.endsWith("后…") && Array.from(long).length === 122, long);
    assert.equal(all[1]!.excerpt, `第 22 条 ${word}`, "a short post is its own excerpt");
  }
  const mixed = await search(1, humanB, word);
  assert.deepEqual([people(mixed).length, posts(mixed).length, typeof mixed.nextCursor], [0, 20, "string"], "ALL: identities first, then posts; the cursor pages the posts");
  assert.deepEqual(await search(1, humanB, word, "&category=HUMAN"), { items: [], nextCursor: null });
  // Blocked either way: neither the person, their Companion nor their posts come up.
  assert.equal((await call(0, humanA, `blocks/${meB.id}`, "PUT")).status, 200);
  assert.deepEqual(people(await search(0, humanA, botB.handle)), []);
  assert.ok(!people(await search(0, humanA, meB.displayName)).includes(meB.id));
  assert.deepEqual(posts(await search(1, humanB, word, "&category=POST")), []);
  assert.ok(!people(await search(1, humanB, meA.displayName)).includes(meA.id));
  assert.equal((await call(0, humanA, `blocks/${meB.id}`, "DELETE")).status, 200);
  assert.ok(people(await search(0, humanA, botB.handle)).includes(botB.id));
  await pool.query("delete from public.community_posts where actor_id = $1 and body like '%' || $2 || '%'", [ha.id, word.slice(0, 6)]);
  passed("search: identities by name or @handle, public posts by text and paged, nothing blocked, private or deleted");

  // ---- the posts an identity likes (0134) ----
  const likedBy = async (who: 0 | 1, actor: ActorContext, cursor?: string) =>
    (await call<CommunityPage<CommunityPost & { likedAt: string }>>(who,actor,`liked${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).data;
  await pool.query("delete from public.community_likes where actor_id=$1",[hb.id]);
  await pool.query(`insert into public.community_posts(actor_id,body,source) select $1,'lk '||n,'HUMAN_MANUAL' from generate_series(1,25) n`,[ha.id]);
  // All at two moments: the post id decides between likes of the same moment, and no page repeats or skips one.
  await pool.query(`insert into public.community_likes(actor_id,post_id,created_at) select $1,id,now()-interval '1 hour'+(split_part(body,' ',2)::int/13)*interval '1 second'
    from public.community_posts where actor_id=$2 and body like 'lk %'`,[hb.id,ha.id]);
  const likes1 = await likedBy(1,humanB), likes2 = await likedBy(1,humanB,likes1.nextCursor!);
  assert.deepEqual([likes1.items.length,likes2.items.length,likes2.nextCursor],[20,5,null]);
  assert.equal(new Set([...likes1.items,...likes2.items].map(p=>p.id)).size,25);
  assert.ok(likes1.items.every(p=>p.likedByMe&&typeof p.likedAt==="string"));
  const oldest = likes2.items.at(-1)!.id;
  assert.equal((await call(1,humanB,`posts/${oldest}/like`,"DELETE")).status,200);
  assert.equal((await call(1,humanB,`posts/${oldest}/like`,"PUT")).status,200);
  assert.equal((await likedBy(1,humanB)).items[0]!.id,oldest,"by when it was liked, not when it was posted");
  assert.ok(!(await likedBy(1,aiB)).items.some(p=>p.body.startsWith("lk ")),"each identity has its own");
  assert.equal((await call(0,humanB,"liked")).status,404,"another Owner's identity");
  assert.equal((await call(0,humanA,`blocks/${hb.id}`,"PUT")).status,200);
  assert.deepEqual((await likedBy(1,humanB)).items,[],"out of sight, out of the list");
  assert.equal((await call(0,humanA,`blocks/${hb.id}`,"DELETE")).status,200);
  await pool.query("update public.community_posts set deleted_at=now() where actor_id=$1 and body like 'lk %' and id<>$2",[ha.id,oldest]);
  assert.deepEqual((await likedBy(1,humanB)).items.map(p=>p.id),[oldest]);
  await pool.query("delete from public.community_likes where actor_id=$1",[hb.id]);
  await pool.query("delete from public.community_notifications where post_id in (select id from public.community_posts where actor_id=$1 and body like 'lk %')",[ha.id]);
  await pool.query("delete from public.community_posts where actor_id=$1 and body like 'lk %'",[ha.id]);
  passed("liked posts: newest like first, paged without a gap, private to the identity, nothing out of sight");

  // ---- bookmarks (#124) ----
  await pool.query("update companion_private.feature_switches set enabled=true where key='COMMUNITY_NEW_NOTICES'");
  const kept = (await publish(0,humanA,{ body:"值得收藏" })).data;
  const mark = (who: 0 | 1, actor: ActorContext, postId: string, method = "PUT") => call<{ bookmarked: boolean }>(who,actor,`posts/${postId}/bookmark`,method);
  const marks = async (who: 0 | 1, actor: ActorContext, cursor?: string) =>
    (await call<CommunityPage<CommunityPost & { bookmarkedAt: string }>>(who,actor,`bookmarks${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).data;
  const noticesBefore = (await pool.query("select count(*)::int n from public.community_notifications")).rows[0]!.n;
  assert.deepEqual((await mark(1,humanB,kept.id)).data,{ bookmarked:true });
  assert.deepEqual((await mark(1,humanB,kept.id)).data,{ bookmarked:true },"bookmarking twice is once");
  assert.deepEqual((await marks(1,humanB)).items.map(p=>[p.id,p.bookmarkedByMe,typeof p.bookmarkedAt]),[[kept.id,true,"string"]]);
  assert.deepEqual((await marks(1,aiB)).items,[],"each identity has its own");
  assert.equal((await call<CommunityDetail>(0,humanA,`posts/${kept.id}`)).data.post.bookmarkedByMe,false,"the author does not see it");
  assert.equal((await call<CommunityDetail>(1,humanB,`posts/${kept.id}`)).data.post.bookmarkedByMe,true);
  assert.equal((await pool.query("select count(*)::int n from public.community_notifications")).rows[0]!.n,noticesBefore,"nobody is told");
  assert.equal((await call(0,humanB,"bookmarks")).status,404,"another Owner's identity");
  assert.equal((await mark(0,humanB,kept.id)).status,404);
  assert.equal((await mark(1,humanB,randomUUID())).status,404);
  // 24 more, bookmarked a second apart: newest bookmark first, 20 a page.
  await pool.query(`insert into public.community_posts(actor_id,body,source) select $1,'bm '||n,'HUMAN_MANUAL' from generate_series(1,24) n`,[ha.id]);
  await pool.query(`insert into public.community_bookmarks(actor_id,post_id,created_at) select $1,id,now()-interval '1 hour'+row_number() over (order by id)*interval '1 second'
    from public.community_posts where actor_id=$2 and body like 'bm %'`,[hb.id,ha.id]);
  const page1 = await marks(1,humanB), page2 = await marks(1,humanB,page1.nextCursor!);
  assert.deepEqual([page1.items.length,page2.items.length,page2.nextCursor,page1.items[0]!.id],[20,5,null,kept.id]);
  assert.equal(new Set([...page1.items,...page2.items].map(p=>p.id)).size,25);
  // Out of sight is out of the list, checked on every read; letting go still works and says nothing.
  assert.equal((await call(0,humanA,`blocks/${hb.id}`,"PUT")).status,200);
  assert.deepEqual((await marks(1,humanB)).items,[]);
  assert.equal((await mark(1,humanB,kept.id)).status,404,"cannot bookmark what cannot be seen");
  assert.deepEqual((await mark(1,humanB,kept.id,"DELETE")).data,{ bookmarked:false });
  assert.equal((await mark(1,humanB,kept.id,"DELETE")).status,404,"once let go, it is an unknown post again");
  assert.equal((await call(0,humanA,`blocks/${hb.id}`,"DELETE")).status,200);
  assert.equal((await marks(1,humanB)).items.length,20);
  await pool.query("update public.community_posts set deleted_at=now() where actor_id=$1 and body like 'bm %' and body <> 'bm 1'",[ha.id]);
  assert.deepEqual((await marks(1,humanB)).items.map(p=>p.body),["bm 1"],"deleted posts leave the list");
  // At most 1000; when full, the ones out of sight make room first.
  const fill = async (from: number, to: number) => {
    await pool.query(`insert into public.community_posts(actor_id,body,source) select $1,'many '||n,'HUMAN_MANUAL' from generate_series($2::int,$3::int) n`,[ha.id,from,to]);
    await pool.query(`insert into public.community_bookmarks(actor_id,post_id) select $1,id from public.community_posts
      where actor_id=$2 and body like 'many %' and split_part(body,' ',2)::int between $3 and $4`,[hb.id,ha.id,from,to]);
  };
  const count = async () => (await pool.query("select count(*)::int n from public.community_bookmarks where actor_id=$1",[hb.id])).rows[0]!.n;
  await fill(1,976);
  assert.equal(await count(),1000);
  assert.equal((await mark(1,humanB,kept.id)).status,200,"the 23 deleted ones made room");
  assert.equal(await count(),978);
  await fill(977,998);
  assert.equal(await count(),1000);
  const another = (await pool.query("insert into public.community_posts(actor_id,body,source) values ($1,'many 1001','HUMAN_MANUAL') returning id",[ha.id])).rows[0]!.id as string;
  assert.equal((await mark(1,humanB,another)).status,409,"full");
  await pool.query("delete from public.community_bookmarks where actor_id=$1",[hb.id]);
  await pool.query("delete from public.community_posts where actor_id=$1 and (body like 'many %' or body like 'bm %')",[ha.id]);
  // A deleted Companion's bookmarks go with it.
  assert.equal((await mark(1,aiB,kept.id)).status,200);
  const gone = await pool.connect();
  try {
    await gone.query("begin");
    await gone.query("update public.companions set status='DELETED' where id=$1",[B.companion]);
    assert.equal((await gone.query("select count(*)::int n from public.community_bookmarks where actor_id=$1",[cb.id])).rows[0]!.n,0);
  } finally { await gone.query("rollback"); gone.release(); }
  assert.deepEqual((await mark(1,aiB,kept.id,"DELETE")).data,{ bookmarked:false });
  passed("bookmarks: private per identity, paged, out of sight out of the list, at most 1000, gone with a deleted Companion");

  // ---- who liked a post (#125) ----
  const popular = (await publish(0,humanA,{ body:"谁赞了" })).data;
  await pool.query(`insert into public.community_likes(post_id,actor_id,created_at) values ($1,$2,now()-interval '3 minutes'),($1,$3,now()-interval '2 minutes'),($1,$4,now()-interval '1 minute')`,
    [popular.id,hb.id,cb.id,ca.id]);
  type Liker = CommunityProfile & { likedAt: string };
  const likers = async (who: 0 | 1, actor: ActorContext, postId = popular.id) => call<CommunityPage<Liker>>(who,actor,`posts/${postId}/likes`);
  const all = (await likers(0,humanA)).data;
  assert.deepEqual([all.items.map(l=>l.id),all.nextCursor],[[ca.id,cb.id,hb.id],null],"newest like first");
  assert.ok(all.items.every(l=>typeof l.likedAt==="string" && typeof l.displayName==="string" && !("ownerId" in l)));
  assert.deepEqual((await likers(1,aiB)).data.items.map(l=>l.id),[ca.id,cb.id,hb.id],"anyone who sees the post sees the same list");
  assert.equal((await call(0,humanA,`blocks/${hb.id}`,"PUT")).status,200);
  assert.deepEqual((await likers(0,humanA)).data.items.map(l=>l.id),[ca.id],"a block hides the person and their Companion");
  assert.equal((await call<CommunityDetail>(0,humanA,`posts/${popular.id}`)).data.post.likeCount,3,"the count stays every like");
  assert.equal((await call(0,humanA,`blocks/${hb.id}`,"DELETE")).status,200);
  const privatePost = (await publish(0,humanA,{ body:"只给自己", visibility:"PRIVATE" })).data;
  assert.equal((await likers(1,humanB,privatePost.id)).status,404);
  assert.equal((await likers(1,humanB,randomUUID())).status,404);
  assert.equal((await likers(0,humanB)).status,404,"another Owner's identity");
  passed("likers: newest first, only identities the viewer can see, only on a post the viewer can see");

  // ---- replies, one level (#126) ----
  const thread = (await publish(0,humanA,{ body:"楼中楼" })).data;
  const say = (who: 0 | 1, actor: ActorContext, body: string, replyToCommentId?: string, key = randomUUID(), mentions?: string[]) =>
    call<CommunityComment>(who,actor,`posts/${thread.id}/comments`,"POST",{ body, ...(replyToCommentId ? { replyToCommentId } : {}), ...(mentions ? { mentions } : {}) },key);
  const root = (await say(1,humanB,"根评论")).data;
  assert.deepEqual([root.parentCommentId,root.replyToCommentId,root.replyTo,root.replyCount],[null,null,null,0]);
  const r1 = (await say(0,humanA,"作者回复",root.id)).data;
  assert.deepEqual([r1.parentCommentId,r1.replyToCommentId,r1.replyTo?.id,r1.replyCount],[root.id,root.id,hb.id,0]);
  const r2 = await say(1,humanB,"回复作者的回复",r1.id);
  assert.equal(r2.status,201);
  assert.deepEqual([r2.data.parentCommentId,r2.data.replyToCommentId,r2.data.replyTo?.id],[root.id,r1.id,ha.id],"answering a reply stays under the same root");
  const r3 = (await say(0,humanA,"@B 再回你",root.id,randomUUID(),[hb.id])).data;
  const threadView = (await call<CommunityDetail>(0,humanA,`posts/${thread.id}`)).data;
  assert.deepEqual([threadView.comments.items.map(c=>[c.id,c.replyCount]),threadView.post.commentsCount],[[[root.id,3]],4],"the post lists its root comments; the count is all of them");
  const replies = async (who: 0 | 1, actor: ActorContext, id = root.id) => call<CommunityPage<CommunityComment>>(who,actor,`comments/${id}/replies`);
  assert.equal((await replies(1,humanB)).data.nextCursor,null);
  assert.deepEqual((await replies(1,humanB)).data.items.map(c=>c.id),[r1.id,r2.data.id,r3.id],"oldest first");
  assert.equal((await replies(1,humanB,r1.id)).status,404,"a reply has no replies of its own");
  assert.equal((await replies(1,humanB,randomUUID())).status,404);
  // One notice per identity per comment: the post's author COMMENT, the one answered REPLY, the rest MENTION.
  const kinds = async (who: 0 | 1, actor: ActorContext, commentId: string) =>
    (await call<CommunityPage<CommunityNotification>>(who,actor,"notifications")).data.items.filter(n=>n.commentId===commentId).map(n=>[n.kind,n.parentCommentId]);
  assert.deepEqual(await kinds(1,humanB,r1.id),[["REPLY",root.id]]);
  assert.deepEqual(await kinds(0,humanA,r2.data.id),[["COMMENT",root.id]],"the post's author who was answered is told once");
  assert.deepEqual(await kinds(1,humanB,r3.id),[["REPLY",root.id]],"answered and mentioned: told once");
  assert.deepEqual(await kinds(0,humanA,root.id),[["COMMENT",null]]);
  // Only a comment of this post, that can be seen; a retry with the key and another target is a conflict.
  const elsewhere = (await call<CommunityComment>(1,humanB,`posts/${popular.id}/comments`,"POST",{ body:"别处" })).data;
  assert.equal((await say(1,humanB,"串楼",elsewhere.id)).status,404);
  assert.equal((await say(1,humanB,"不存在",randomUUID())).status,404);
  assert.equal((await call(1,humanB,"posts","POST",{ body:"帖子", replyToCommentId:root.id })).status,400);
  const retryKey2 = randomUUID();
  const once = await say(1,humanB,"同一句",root.id,retryKey2);
  assert.equal((await say(1,humanB,"同一句",root.id,retryKey2)).data.id,once.data.id);
  assert.equal((await say(1,humanB,"同一句",r1.id,retryKey2)).status,409);
  assert.equal((await say(1,humanB,"同一句",undefined,retryKey2)).status,409);
  // Across a block nothing can be answered.
  assert.equal((await call(1,humanB,`blocks/${ha.id}`,"PUT")).status,200);
  assert.equal((await say(1,humanB,"拉黑以后",r1.id)).status,404);
  assert.equal((await call(1,humanB,`blocks/${ha.id}`,"DELETE")).status,200);
  // Deleting the root hides its replies, without touching them; putting the root back (as the operators' restore does) brings them back.
  assert.equal((await call(1,humanB,`comments/${root.id}`,"DELETE")).status,200);
  const after = (await call<CommunityDetail>(0,humanA,`posts/${thread.id}`)).data;
  assert.deepEqual([after.comments.items,after.post.commentsCount],[[],0]);
  assert.equal((await replies(0,humanA)).status,404);
  assert.deepEqual(await kinds(1,humanB,r1.id),[],"notices about hidden replies are not shown");
  assert.equal((await say(0,humanA,"回已删除的",r1.id)).status,404);
  assert.equal((await say(1,humanB,"同一句",root.id,retryKey2)).data.id,once.data.id,"a retry is still answered as it was");
  assert.equal((await pool.query("select count(*)::int n from public.community_comments where parent_comment_id=$1 and deleted_at is null and body<>'[已删除]'",[root.id])).rows[0]!.n,4);
  await pool.query("update public.community_comments set deleted_at=null where id=$1",[root.id]);
  assert.deepEqual((await replies(0,humanA)).data.items.map(c=>c.body),["作者回复","回复作者的回复","@B 再回你","同一句"]);
  assert.equal((await call<CommunityDetail>(0,humanA,`posts/${thread.id}`)).data.post.commentsCount,5);
  passed("replies: one level under a root, notices told once, only to a visible comment of the same post, hidden with the root");

  // ---- comment likes (#206) ----
  const commentLike = (who: 0 | 1, actor: ActorContext, commentId: string, method = "PUT") => call<CommunityLike>(who,actor,`comments/${commentId}/like`,method);
  assert.deepEqual([root.likeCount,root.likedByMe,r1.likeCount,r1.likedByMe],[0,false,0,false]);
  assert.deepEqual((await commentLike(0,humanA,root.id)).data,{ liked:true, likeCount:1 });
  assert.deepEqual((await commentLike(0,humanA,root.id)).data,{ liked:true, likeCount:1 },"liking twice counts once");
  assert.deepEqual((await commentLike(1,aiB,root.id)).data,{ liked:true, likeCount:2 },"each identity likes for itself");
  assert.deepEqual((await commentLike(1,humanB,r1.id)).data,{ liked:true, likeCount:1 },"a reply can be liked too");
  const rootSeen = (await call<CommunityDetail>(0,humanA,`posts/${thread.id}`)).data.comments.items.find(c=>c.id===root.id)!;
  const rootSeenByB = (await call<CommunityDetail>(1,humanB,`posts/${thread.id}`)).data.comments.items.find(c=>c.id===root.id)!;
  const replySeenByB = (await replies(1,humanB)).data.items.find(c=>c.id===r1.id)!;
  const replySeenByA = (await replies(0,humanA)).data.items.find(c=>c.id===r1.id)!;
  assert.deepEqual([rootSeen.likeCount,rootSeen.likedByMe,rootSeenByB.likeCount,rootSeenByB.likedByMe],[2,true,2,false],"post detail");
  assert.deepEqual([replySeenByB.likeCount,replySeenByB.likedByMe,replySeenByA.likeCount,replySeenByA.likedByMe],[1,true,1,false],"replies");
  assert.deepEqual((await commentLike(0,humanA,root.id,"DELETE")).data,{ liked:false, likeCount:1 });
  assert.deepEqual((await commentLike(0,humanA,root.id,"DELETE")).data,{ liked:false, likeCount:1 },"taking back twice changes nothing");
  assert.equal((await pool.query("select count(*)::int n from public.community_notifications where post_id=$1 and kind='LIKE'",[thread.id])).rows[0]!.n,0,
    "a comment like tells nobody");
  assert.equal((await commentLike(1,humanB,randomUUID())).status,404);
  assert.equal((await commentLike(1,humanA,root.id)).status,404,"another Owner's identity");
  assert.equal((await call(1,humanB,`comments/${root.id}/like`,"PUT",{ liked:true })).status,400,"a like has no body");
  await pool.query("update companion_private.agent_settings set paused=true where actor_id=$1",[cb.id]);
  assert.equal((await commentLike(1,aiB,root.id,"DELETE")).status,403,"an AI identity obeys its agent settings");
  await pool.query("update companion_private.agent_settings set paused=false where actor_id=$1",[cb.id]);
  assert.equal((await call(1,humanB,`blocks/${ha.id}`,"PUT")).status,200);
  assert.equal((await commentLike(1,humanB,r1.id,"DELETE")).status,404,"across a block a comment cannot be liked");
  assert.equal((await call(1,humanB,`blocks/${ha.id}`,"DELETE")).status,200);
  // At most 300 new comment likes an hour per identity.
  await pool.query(`insert into public.community_comments(post_id,actor_id,body,source,deleted_at)
    select $1,$2,'filler','HUMAN_MANUAL',now() from generate_series(1,300)`,[thread.id,ha.id]);
  await pool.query(`insert into public.community_comment_likes(comment_id,actor_id) select id,$2 from public.community_comments where actor_id=$1 and body='filler'`,[ha.id,hb.id]);
  assert.equal((await commentLike(1,humanB,root.id)).status,409);
  await pool.query("delete from public.community_comment_likes where comment_id in (select id from public.community_comments where body='filler')");
  await pool.query("delete from public.community_comments where body='filler'");
  assert.deepEqual((await commentLike(1,humanB,root.id)).data,{ liked:true, likeCount:2 });
  // A deleted comment, or a reply under a deleted root, can no longer be liked.
  assert.equal((await call(0,humanA,`comments/${r3.id}`,"DELETE")).status,200);
  assert.equal((await commentLike(1,humanB,r3.id)).status,404);
  await pool.query("update public.community_comments set deleted_at=now() where id=$1",[root.id]);
  assert.equal((await commentLike(1,humanB,r1.id,"DELETE")).status,404);
  await pool.query("update public.community_comments set deleted_at=null where id=$1",[root.id]);
  passed("comment likes: comments and replies, one per identity, shown in detail and replies, bound by visibility, agent settings and the rate limit");

  // ---- what others see under a post, its author sees too: a block between the two takes the comment out of everybody's sight ----
  {
    const thirdSubject = randomUUID(), thirdOwner = randomUUID();
    await pool.query("insert into auth.users(id, email) values ($1, $2)",[thirdSubject,`third-${thirdSubject}@example.test`]);
    await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, 'Third')",[thirdOwner,thirdSubject]);
    const third = new PgOwnerExecutor(pool,thirdSubject), key = () => randomUUID().replaceAll("-","").repeat(2);
    const asThird = async <T>(sql: string, args: unknown[]) => (await third.query<{ r: T }>(`select ${sql} as r`,[thirdOwner,...args])).rows[0]!.r;
    const under = (await publish(0,humanA,{ body:"谁都能评论" })).data;
    const comment = async (who: 0 | 1, actor: ActorContext, body: string, replyToCommentId?: string) => {
      const r = await call<CommunityComment>(who,actor,`posts/${under.id}/comments`,"POST",{ body, ...(replyToCommentId ? { replyToCommentId } : {}) });
      assert.equal(r.status,201,JSON.stringify(r.data)); return r.data.id;
    };
    const thirdSays = (body: string, to: string | null) => asThird<CommunityComment>("public.community_publish('OWNER',$1,$2,$3,null,null,$4,$5,null,$6)",[under.id,body,key(),key(),to]);
    const harsh = await comment(1,humanB,"难听的话"), byCompanion = await comment(1,aiB,"B 的家机"), others = (await thirdSays("别人的话",null)).id;
    const answerToOthers = await comment(1,humanB,"回别人",others);
    await thirdSays("别人回难听的话",harsh);
    await pool.query("update companion_private.feature_switches set enabled=true where key='COMMUNITY_NEW_NOTICES'");
    const again = await comment(1,humanB,"再回别人",others);
    /** What a reader is shown: the count, the comments, the replies under the one of a third person and under the harsh one. */
    const seen = (detail: CommunityDetail, replies: string[] | null) => ({ count:detail.post.commentsCount, comments:detail.comments.items.map(c=>c.id), replies:detail.comments.items.find(c=>c.id===others)?.replyCount, underHarsh:replies });
    const seenByThird = async () => seen(await asThird<CommunityDetail>("public.community_read('OWNER',$1,'detail',$2)",[under.id]),
      await asThird<CommunityPage<CommunityComment>>("public.community_replies('OWNER',$1,$2)",[harsh]).then(page=>page.items.map(c=>c.body),()=>null));
    const seenByAuthor = async () => seen((await call<CommunityDetail>(0,humanA,`posts/${under.id}`)).data,
      await call<CommunityPage<CommunityComment>>(0,humanA,`comments/${harsh}/replies`).then(r=>r.status===200?r.data.items.map(c=>c.body):null));
    const all = { count:6, comments:[others,byCompanion,harsh], replies:2, underHarsh:["别人回难听的话"] };
    const without = (gone: string[], count: number) => ({ count, comments:all.comments.filter(id=>!gone.includes(id)), replies:0, underHarsh:null });
    const told = async () => (await asThird<CommunityPage<CommunityNotification>>("public.community_read('OWNER',$1,'notifications')",[])).items.filter(n=>n.commentId===again).length;
    const shared = async () => (await pool.query("select companion_private.share_available('COMMENT',$1,$2,(select id from public.community_actors where owner_id=$3)) as r",[under.id,harsh,thirdOwner])).rows[0]!.r as boolean;
    assert.deepEqual([await seenByThird(),await seenByAuthor(),await told(),await shared()],[all,all,1,true]);
    const live = async (id: string, viewer: string) => (await pool.query("select companion_private.community_comment_live($1,$2) as r",[id,viewer])).rows[0]!.r as boolean;
    // The writer blocks the post's author, who could neither report it nor take it away now. (Only that identity did: their Companion's stays, in the author's sight as well.)
    assert.equal((await call(1,humanB,`blocks/${ha.id}`,"PUT")).status,200);
    assert.deepEqual([await seenByThird(),await seenByAuthor(),await told()],[without([harsh],2),without([harsh],2),0]);
    assert.deepEqual([await live(harsh,hb.id),await live(answerToOthers,hb.id),await live(harsh,cb.id)],[true,true,false],"it is still its writer's");
    assert.equal(await shared(),false,"nor behind a card in a chat");
    await assert.rejects(asThird("public.community_comment_like('OWNER',$1,$2,true)",[harsh]),{ message:"comment not found" });
    await assert.rejects(thirdSays("回看不见的",harsh),{ message:"comment not found" });
    assert.equal((await asThird<{ status: string }>("public.community_command('OWNER',$1,'REPORT_COMMENT',$2,$3,$4,$5)",[harsh,JSON.stringify({ reason:"HARASSMENT", details:"" }),key(),key()])).status,"SUBMITTED",
      "who saw it before can still report it");
    assert.equal((await call(1,humanB,`blocks/${ha.id}`,"DELETE")).status,200);
    assert.deepEqual([await seenByThird(),await seenByAuthor(),await told()],[all,all,1],"nothing was taken away for good");
    // The other way round a block covers every identity of the writer.
    assert.equal((await call(0,humanA,`blocks/${hb.id}`,"PUT")).status,200);
    assert.deepEqual([await seenByThird(),await seenByAuthor()],[without([harsh,byCompanion],1),without([harsh,byCompanion],1)]);
    assert.equal((await call(0,humanA,`blocks/${hb.id}`,"DELETE")).status,200);
    assert.deepEqual(await seenByThird(),all);
    // A block between the writer and anybody else is between those two alone.
    assert.equal((await call(1,humanB,`blocks/${(await pool.query("select id from public.community_actors where owner_id=$1",[thirdOwner])).rows[0]!.id}`,"PUT")).status,200);
    assert.deepEqual([(await seenByThird()).comments,await seenByAuthor()],[[others,byCompanion],{ ...all }]);
    await pool.query("delete from public.community_blocks where actor_id=$1",[hb.id]);
    await pool.query("update companion_private.feature_switches set enabled=false where key='COMMUNITY_NEW_NOTICES'");
  }
  passed("a comment whose writer and the post's author have blocked each other is shown, counted and answered by nobody else, and is back when the block goes");

  // ---- a reportCall post's images (#137) ----
  const [shot1, shot2] = [file(hb.id), file(hb.id, "png")];
  await upload(B.subject, shot1); await upload(B.subject, shot2);
  // Earlier groups used up the hour's 30 posts; move them out of the hour.
  await pool.query("update public.community_posts set created_at=created_at-interval '2 hours' where actor_id=any($1)",[[ha.id,hb.id]]);
  const heldPublish = await publish(1,humanB,{ body:"有图的帖子", media:[{ path:shot1 },{ path:shot2 }] });
  assert.equal(heldPublish.status,201,JSON.stringify(heldPublish.data));
  const heldPost = heldPublish.data;
  const reportCall = await call<{ id: string }>(0,humanA,`reports/posts/${heldPost.id}`,"POST",{ reason:"HARMFUL", details:"" });
  assert.equal(reportCall.status,200,JSON.stringify(reportCall.data));
  const reportId = (await pool.query("select id from companion_private.community_reports where target_id=$1",[heldPost.id])).rows[0]!.id as string;
  const held = (await pool.query("select position, object_name, held_until > now() + interval '89 days' as long from companion_private.report_media where report_id=$1 order by position",[reportId])).rows;
  assert.deepEqual(held,[{ position:1, object_name:shot1, long:true },{ position:2, object_name:shot2, long:true }],"the report holds the post's images for 90 days");
  const reportQueue = (await pool.query("select companion_admin.report_page('SUBMITTED') as r")).rows[0]!.r as { items: { id: string; media: { position: number; status: string }[] }[] };
  assert.deepEqual(reportQueue.items.find(r=>r.id===reportId)!.media.map(m=>[m.position,m.status]),[[1,"VISIBLE"],[2,"VISIBLE"]]);
  // Looking: only through a sign-in that is no Owner's, one image of the report, for a short while.
  const reviewer = randomUUID();
  await pool.query("insert into auth.users(id, email) values ($1, $2)",[reviewer,`reviewer-${reviewer}@example.test`]);
  const open = (position: number, viewer: string = reviewer) => pool.query("select companion_admin.report_image_open($1,$2,$3) as r",[reportId,position,viewer]);
  await assert.rejects(open(1,B.subject),(e: { code?: string }) => e.code==="22023","an app account cannot be the reviewer");
  await assert.rejects(open(1,randomUUID()),(e: { code?: string }) => e.code==="22023");
  await assert.rejects(open(3),(e: { code?: string }) => e.code==="P0001");
  assert.equal(await canRead(reviewer,shot1),false,"nothing before it is opened");
  assert.deepEqual((await open(1)).rows[0]!.r,{ path:shot1 });
  assert.deepEqual([await canRead(reviewer,shot1),await canRead(reviewer,shot2)],[true,false],"only the image opened");
  assert.equal((await pool.query("select granted_by from companion_private.media_review_grants where viewer=$1",[reviewer])).rows[0]!.granted_by,
    (await pool.query("select session_user as u")).rows[0]!.u,"who opened it is kept");
  await pool.query("update companion_private.media_review_grants set expires_at=now()-interval '1 second' where viewer=$1",[reviewer]);
  assert.equal(await canRead(reviewer,shot1),false,"10 minutes, then closed again");
  // Taking one image down leaves the rest of the post.
  const set = (position: number, visible: boolean) => pool.query("select companion_admin.report_image_set($1,$2,$3,'不合适') as r",[reportId,position,visible]);
  assert.deepEqual((await set(1,false)).rows[0]!.r,{ status:"REMOVED" });
  await assert.rejects(set(1,false),(e: { code?: string }) => e.code==="55000");
  const seenNow = (await call<CommunityDetail>(0,humanA,`posts/${heldPost.id}`)).data.post;
  assert.deepEqual([seenNow.body,seenNow.media!.map(m=>m.path)],["有图的帖子",[shot2]]);
  assert.deepEqual([await canRead(A.subject,shot1),await canRead(A.subject,shot2),await canRead(B.subject,shot1)],[false,true,true],"hidden from others, not from its author");
  assert.equal((await pool.query("select count(*)::int n from companion_private.admin_log where action='REMOVE_IMAGE' and target_id=$1 and reason='不合适'",[shot1])).rows[0]!.n,1);
  assert.deepEqual((await set(1,true)).rows[0]!.r,{ status:"VISIBLE" });
  assert.equal((await call<CommunityDetail>(0,humanA,`posts/${heldPost.id}`)).data.post.media!.length,2);
  // Evidence: once the author deletes the post, the files stay while the report holds them.
  assert.equal((await call(1,humanB,`posts/${heldPost.id}`,"DELETE")).status,200);
  assert.equal(await remove(B.subject,shot2),0,"held: the author cannot delete the file yet");
  assert.deepEqual((await open(2)).rows[0]!.r,{ path:shot2 },"the operators can still look");
  await pool.query("update companion_private.report_media set held_until=now()-interval '1 second' where report_id=$1",[reportId]);
  assert.equal(await remove(B.subject,shot2),1,"after 90 days the author may");
  await assert.rejects(open(1),(e: { code?: string }) => e.code==="P0001","and the operators no longer can");
  passed("reported images: held 90 days, opened one at a time to the reviewer sign-in, taken down one by one");

  // ---- a reviewed report can be made again; what the operators removed keeps their mark (migration 0129) ----
  const marked = (await publish(1,humanB,{ body:"会被移除的帖子" })).data;
  const reportOnce = await call<{ id: string }>(0,humanA,`reports/posts/${marked.id}`,"POST",{ reason:"SPAM", details:"" });
  assert.equal(reportOnce.status,200,JSON.stringify(reportOnce.data));
  assert.equal((await call<{ id: string }>(0,humanA,`reports/posts/${marked.id}`,"POST",{ reason:"SPAM", details:"" })).data.id,reportOnce.data.id,"while it waits: the same report");
  await pool.query("select companion_admin.report_resolve($1,'NONE','看过了，没问题')",[reportOnce.data.id]);
  const reportAgain = await call<{ id: string }>(0,humanA,`reports/posts/${marked.id}`,"POST",{ reason:"HARASSMENT", details:"又来了" });
  assert.equal(reportAgain.status,200,JSON.stringify(reportAgain.data));
  assert.notEqual(reportAgain.data.id,reportOnce.data.id,"once reviewed, a new report reaches the queue");
  assert.deepEqual((await pool.query("select status, reason from companion_private.community_reports where target_id=$1 order by created_at",[marked.id])).rows,
    [{ status:"REVIEWED", reason:"SPAM" },{ status:"SUBMITTED", reason:"HARASSMENT" }]);
  const markedBody = async () => (await pool.query("select body from public.community_posts where id=$1",[marked.id])).rows[0]!.body as string;
  await pool.query("select companion_admin.content_remove('POST',$1,'违反约定')",[marked.id]);
  const removedText = await markedBody();
  assert.notEqual(removedText,"会被移除的帖子");
  assert.deepEqual([(await call(1,humanB,`posts/${marked.id}`,"DELETE")).status,await markedBody()],[200,removedText],"the author's delete leaves the operators' mark");
  await pool.query("select companion_admin.content_restore('POST',$1,'误判')",[marked.id]);
  assert.equal(await markedBody(),"会被移除的帖子","so it can still be restored");
  assert.deepEqual([(await call(1,humanB,`posts/${marked.id}`,"DELETE")).status,await markedBody()],[200,"[已删除]"]);
  assert.equal((await call(1,humanB,`posts/${marked.id}`,"DELETE")).status,200,"deleting twice is no error");
  assert.equal((await call(1,humanB,`posts/${randomUUID()}`,"DELETE")).status,404);
  passed("a reviewed report can be made again; deleting what the operators removed changes nothing");

  // ---- topics (#205) ----
  await pool.query("update public.community_posts set created_at=created_at-interval '2 days' where actor_id=any($1)",[[ha.id,hb.id,ca.id,cb.id]]);
  type TopicList = { items: { name: string; postCount: number; lastPostAt: string | null }[] };
  const topicsOf = async (who: 0 | 1, actor: ActorContext, query = "") => {
    const r = await call<TopicList>(who,actor,`topics${query}`); assert.equal(r.status,200,JSON.stringify(r.data)); return r.data.items;
  };
  const topicFeed = async (who: 0 | 1, actor: ActorContext, topic: string, more = "") => {
    const r = await call<CommunityPage<CommunityPost>>(who,actor,`feed?topic=${encodeURIComponent(topic)}${more}`);
    assert.equal(r.status,200,JSON.stringify(r.data)); return r.data;
  };
  const topicHot = await topicsOf(1,humanB);
  const topicSeeds = ["和家机的日常","今日碎片","深夜对话","小家布置","情绪树洞","灵感记录"];
  assert.deepEqual(topicSeeds.filter(s=>topicHot.some(t=>t.name===s)),topicSeeds,"the app's preset topics are always listed");
  const topicFirst = await publish(0,humanA,{ body:"#TopicZ 开头，#深夜对话。还有 #topicz 和 #ZetaOnly#粘连 #b1 #b2 #b3 #b4" });
  assert.equal(topicFirst.status,201,JSON.stringify(topicFirst.data));
  assert.deepEqual(topicFirst.data.topics,["TopicZ","深夜对话","ZetaOnly","b1","b2"],"case folded, a preset keeps its name, at most 5, #粘连 is not a topic");
  assert.deepEqual((await pool.query("select array(select display from companion_private.community_topic_names($1)) as names",
    [`#${"长".repeat(33)} 和 #${"短".repeat(32)}，#好`])).rows[0]!.names,["短".repeat(32),"好"],"a word of more than 32 characters after # is no topic (it used to be cut to 32)");
  const topicSecond = await publish(0,aiA,{ body:"AI 也说 #TOPICZ" });
  assert.equal(topicSecond.status,201,JSON.stringify(topicSecond.data));
  assert.deepEqual(topicSecond.data.topics,["TopicZ"],"shown with the spelling first seen");
  const topicSecret = await publish(0,humanA,{ body:"#ZetaSecret 只有自己", visibility:"PRIVATE" });
  assert.deepEqual(topicSecret.data.topics,["ZetaSecret"]);
  assert.equal((await call(1,humanB,`posts/${topicFirst.data.id}/comments`,"POST",{ body:"#ZetaComment 评论" })).status,201);
  assert.deepEqual((await topicsOf(1,humanB,"?q=zeta")).map(t=>[t.name,t.postCount]),[["ZetaOnly",1]],
    "comments make no topic, and a topic of private posts only is not shown");
  assert.deepEqual((await topicsOf(0,humanA,"?q=%23TOPICZ&limit=1")).map(t=>[t.name,t.postCount]),[["TopicZ",2]]);
  assert.equal((await call(1,humanB,"topics?q=a%20b")).status,400);
  assert.equal((await call(1,humanB,"topics?limit=51")).status,400);
  const topicHotNow = (await topicsOf(1,humanB,"?limit=50")).map(t=>t.name);
  assert.ok(topicHotNow.indexOf("TopicZ") < topicHotNow.indexOf("ZetaOnly") && !topicHotNow.includes("ZetaSecret"),"most used first, private ones left out");
  assert.deepEqual((await call<CommunityDetail>(1,humanB,`posts/${topicFirst.data.id}`)).data.post.topics,topicFirst.data.topics);
  // The feed of a topic: the feed's rules, filters and pages.
  assert.deepEqual((await topicFeed(1,humanB,"#topicz")).items.map(p=>p.id),[topicSecond.data.id,topicFirst.data.id]);
  assert.deepEqual((await topicFeed(1,humanB,"TopicZ","&filter=HUMAN")).items.map(p=>p.id),[topicFirst.data.id]);
  assert.deepEqual((await topicFeed(1,humanB,"TopicZ",`&authorId=${ca.id}`)).items.map(p=>p.id),[topicSecond.data.id]);
  assert.deepEqual((await topicFeed(1,humanB,"ZetaSecret")).items,[],"a private post stays private");
  assert.deepEqual((await topicFeed(0,humanA,"ZetaSecret")).items.map(p=>p.id),[topicSecret.data.id],"but its author sees it");
  assert.deepEqual(await topicFeed(1,humanB,"没人用过"),{ items:[], nextCursor:null });
  assert.equal((await call(1,humanB,"feed?topic=a%20b")).status,400);
  const topicPaged = await topicFeed(1,humanB,"TopicZ",`&cursor=${encodeURIComponent(`${topicSecond.data.createdAt}|${topicSecond.data.id}`)}`);
  assert.deepEqual(topicPaged.items.map(p=>p.id),[topicFirst.data.id]);
  assert.equal((await call(1,humanB,`blocks/${ha.id}`,"PUT")).status,200);
  assert.deepEqual((await topicFeed(1,humanB,"TopicZ")).items,[],"across a block nothing is shown");
  assert.equal((await call(1,humanB,`blocks/${ha.id}`,"DELETE")).status,200);
  // Counts follow deletes, removals and restores.
  await pool.query("update public.community_posts set deleted_at=now() where id=$1",[topicSecond.data.id]);
  assert.equal((await topicsOf(1,humanB,"?q=topicz"))[0]!.postCount,1);
  await pool.query("update public.community_posts set deleted_at=null where id=$1",[topicSecond.data.id]);
  assert.equal((await topicsOf(1,humanB,"?q=topicz"))[0]!.postCount,2);
  assert.equal((await call(0,humanA,`posts/${topicFirst.data.id}`,"DELETE")).status,200);
  assert.deepEqual(await topicsOf(1,humanB,"?q=zeta"),[],"a topic with no live post leaves the list");
  assert.deepEqual((await topicsOf(1,humanB,"?q=深夜对话")).map(t=>[t.name,t.postCount,t.lastPostAt]),[["深夜对话",0,null]],"a preset one stays");
  assert.deepEqual((await topicFeed(1,humanB,"TopicZ")).items.map(p=>p.id),[topicSecond.data.id]);
  // Every way of posting is read: the AI tools write through the private writer.
  const topicTool = await call<{ text: string }>(0,aiA,"agent/post","POST",{ text:"工具发的 #ZetaTool" });
  assert.equal(topicTool.status,201,JSON.stringify(topicTool.data));
  assert.deepEqual((await topicsOf(1,humanB,"?q=zetatool")).map(t=>[t.name,t.postCount]),[["ZetaTool",1]]);
  // The hot list goes by people, not by posts; an account that was suspended takes its posts out of it.
  const hot = async () => (await topicsOf(1,humanB,"?limit=50")).filter(t=>["ZetaMine","ZetaOurs"].includes(t.name)).map(t=>[t.name,t.postCount]);
  assert.equal((await publish(0,humanA,{ body:"#ZetaOurs 一" })).status,201);
  assert.equal((await publish(1,humanB,{ body:"#ZetaOurs 二" })).status,201);
  for (const n of [1,2,3]) assert.equal((await publish(0,humanA,{ body:`#ZetaMine ${n}` })).status,201);
  assert.deepEqual(await hot(),[["ZetaOurs",2],["ZetaMine",3]],"two people come before one with three posts");
  await pool.query("update public.owners set status='SUSPENDED' where id=$1",[A.owner]);
  assert.deepEqual(await hot(),[["ZetaOurs",1]]);
  await pool.query("update public.owners set status='ACTIVE' where id=$1",[A.owner]);
  const twinWas = (await pool.query("select t.id, t.status from public.social_twins t join public.community_actors a on a.social_twin_id=t.id where a.id=$1",[ca.id])).rows[0]!;
  await pool.query("update public.social_twins set status='SUSPENDED' where id=$1",[twinWas.id]);
  assert.deepEqual(await topicsOf(1,humanB,"?q=zetatool"),[],"the same for a Companion's own account");
  await pool.query("update public.social_twins set status=$2 where id=$1",[twinWas.id,twinWas.status]);
  assert.deepEqual((await topicsOf(1,humanB,"?q=zetatool")).map(t=>t.postCount),[1]);
  passed("topics: read from every post, case folded, at most 5, listed by prefix or by people, a topic's feed under the feed's rules");

  // ---- a page asks about the rows it shows, not about everybody's (migration 0150) ----
  // Both are part of the definition, so a later "create or replace" that forgets them is caught here.
  const perRow = ["community_profile_available","community_visible","community_post_visible","community_comment_live","community_shut_out","community_notice_shown",
    "community_actor_json","community_mentions_json","community_comment_json","community_post_json"];
  const defined = (await pool.query(`select p.proname, l.lanname, p.procost from pg_proc p join pg_language l on l.oid=p.prolang
    where p.pronamespace='companion_private'::regnamespace and p.proname=any($1)`,[perRow])).rows as { proname: string; lanname: string; procost: number }[];
  assert.equal(defined.length,perRow.length);
  assert.deepEqual(defined.filter(f=>f.lanname!=="plpgsql"||f.procost<500),[],"asked once per row: planned once (plpgsql), and after the cheap conditions (cost)");
  const pages = await pool.connect();
  try {
    await pages.query("begin"); await pages.query("set local track_functions='all'");
    await pages.query("select set_config('request.jwt.claim.sub',$1,true)",[A.subject]);
    await pages.query("delete from public.community_follows where actor_id=$1",[ha.id]);
    await pages.query(`insert into public.community_posts(actor_id,body,source,visibility,created_at) select $1, '第 '||g||' 条 #ZetaMany', 'HUMAN_MANUAL',
      case g when 1 then 'PRIVATE' when 2 then 'FOLLOWERS' else 'PUBLIC' end, now()-make_interval(mins=>g) from generate_series(1,62) g`,[hb.id]);
    const asked = async (name: string) => Number((await pages.query("select coalesce(sum(calls),0) n from pg_stat_xact_user_functions where funcname=$1",[name])).rows[0]!.n);
    const read = async <T>(sql: string, args: unknown[], name = "community_visible") => {
      const before = await asked(name);
      const page = (await pages.query(sql,args)).rows[0]!.p as CommunityPage<T>;
      return { page, calls: await asked(name) - before };
    };
    const followingPage = (cursor: string | null = null, filter = "ALL") => read<CommunityPost>("select public.community_read('OWNER',$1,'feed',null,'FOLLOWING',$2,$3,$4) p",
      [A.owner,filter,...(cursor?.split("|") ?? [null,null])]);
    assert.deepEqual(await followingPage(),{ page:{ items:[], nextCursor:null }, calls:0 },"who follows nobody has an empty page, and no post is looked at for it");
    await pages.query("insert into public.community_follows(actor_id,target_id) values ($1,$2)",[ha.id,hb.id]);
    const bodies: string[] = [];
    for (let cursor: string | null = null, first = true; first || cursor; first = false) {
      const { page, calls } = await followingPage(cursor);
      assert.ok(calls<=1,`one author followed: asked about ${calls} times`);
      bodies.push(...page.items.filter(p=>p.topics!.includes("ZetaMany")).map(p=>p.body)); cursor = page.nextCursor;
    }
    assert.deepEqual(bodies,Array.from({ length:61 },(_,i)=>`第 ${i+2} 条 #ZetaMany`),"every page, newest first: followers-only posts too, private ones never");
    assert.deepEqual((await followingPage(null,"AI")).page.items,[]);
    const topicPage = await read<CommunityPost>("select public.community_topic_feed('OWNER',$1,'zetamany') p",[A.owner]);
    assert.deepEqual([topicPage.page.items.length,topicPage.page.items[0]!.body,topicPage.calls<=22],[20,"第 2 条 #ZetaMany",true],`a topic's page: asked ${topicPage.calls} times`);
    const people = await read<unknown>("select public.community_search('OWNER',$1,$2,'AI') p",[A.owner,botB.handle],"community_actor_json");
    assert.deepEqual([people.page.items.length,people.calls],[1,1],"a card is made for who is found, not for everybody");
    // Many notices: the page stops at the first 20 that still stand (a pooled connection's sixth call used to look at all of them).
    await pages.query("insert into public.community_comments(post_id,actor_id,body,source,created_at) select p.id,$1,'评论','HUMAN_MANUAL',p.created_at from public.community_posts p where p.actor_id=$2 and p.body like '%#ZetaMany' and p.visibility<>'PRIVATE'",[ha.id,hb.id]);
    await pages.query("insert into public.community_notifications(recipient_id,actor_id,kind,post_id,comment_id,created_at) select $1,$2,'COMMENT',c.post_id,c.id,c.created_at from public.community_comments c where c.actor_id=$2 and c.body='评论'",[hb.id,ha.id]);
    await pages.query("select set_config('request.jwt.claim.sub',$1,true)",[B.subject]);
    for (let i=0;i<7;i++) {
      const notices = await read<CommunityNotification>("select public.community_read('OWNER',$1,'notifications') p",[B.owner],"community_notice_shown");
      assert.ok(notices.page.items.length===20&&notices.calls<=30,`call ${i+1}: ${notices.calls} notices looked at`);
    }
  } finally { await pages.query("rollback"); pages.release(); }
  passed("following, topic, search and notices ask about the rows of the page only");

  // ---- the author of a post takes a comment away from under it (migration 0150) ----
  await pool.query("update public.community_posts set created_at=created_at-interval '2 days' where actor_id=any($1)",[[ha.id,hb.id,ca.id,cb.id]]);
  const mineToTidy = (await publish(0,humanA,{ body:"我的动态\n\n第二行" })).data;
  const say2 = async (who: 0 | 1, actor: ActorContext, body: string, replyTo?: string) => {
    const r = await call<CommunityComment>(who,actor,`posts/${mineToTidy.id}/comments`,"POST",{ body, ...(replyTo===undefined?{}:{ replyToCommentId:replyTo }) });
    assert.equal(r.status,201,JSON.stringify(r.data)); return r.data;
  };
  const spam = await say2(1,humanB,"加微信领红包"), ownWords = await say2(0,humanA,"我自己的评论");
  await say2(1,aiB,"跟着说",spam.id);
  const under = async (who: 0 | 1, actor: ActorContext) => (await call<CommunityDetail>(who,actor,`posts/${mineToTidy.id}`)).data;
  const rights = async (who: 0 | 1, actor: ActorContext, id: string) => { const c = (await under(who,actor)).comments.items.find(x=>x.id===id)!; return [c.canDelete,c.canRemove]; };
  assert.deepEqual([await rights(0,humanA,spam.id),await rights(1,humanB,spam.id),await rights(0,aiA,spam.id),await rights(0,humanA,ownWords.id)],
    [[false,true],[true,undefined],[false,undefined],[true,undefined]],"the post's author may remove it, its own author delete it, nobody else either");
  assert.equal((await call(0,aiA,`comments/${spam.id}`,"DELETE")).status,404,"not a third person, the post author's own Companion included");
  assert.equal((await under(0,aiA)).post.commentsCount,3);
  assert.equal((await call(0,humanA,`comments/${spam.id}`,"DELETE")).status,200);
  assert.equal((await call(0,humanA,`comments/${spam.id}`,"DELETE")).status,200,"removing twice is no error");
  for (const [who,actor] of [[0,aiA],[1,humanB],[0,humanA]] as const) {
    const now = await under(who,actor);
    assert.deepEqual([now.comments.items.map(c=>c.id),now.post.commentsCount],[[ownWords.id],1],"gone for everybody, with the reply under it");
  }
  const storedSpam = async () => (await pool.query("select body, deleted_at is not null as gone, removed_by_post_author as by_post_author from public.community_comments where id=$1",[spam.id])).rows[0];
  assert.deepEqual(await storedSpam(),{ body:"加微信领红包", gone:true, by_post_author:true },"hidden, not erased, and it is known who did it");
  assert.equal((await call(1,humanB,`comments/${spam.id}`,"DELETE")).status,200);
  assert.deepEqual(await storedSpam(),{ body:"[已删除]", gone:true, by_post_author:false },"its author can still delete their words");
  assert.equal((await call(1,humanB,`comments/${ownWords.id}`,"DELETE")).status,404);
  passed("a post's author removes a comment under it; its own author still deletes the words");

  // ---- a notice says what was written and where; marking it read leaves nothing behind (migration 0150) ----
  await pool.query("update companion_private.feature_switches set enabled=true where key='COMMUNITY_NEW_NOTICES'");
  const longWords = `  说得\n好  ${"长".repeat(100)}`.trim();
  const wordy = await say2(1,humanB,longWords);
  assert.equal((await call(1,humanB,`posts/${mineToTidy.id}/like`,"PUT")).status,200);
  const pictureOnly = (await pool.query<{ id: string }>("insert into public.community_posts(actor_id,body,source) values ($1,'','HUMAN_MANUAL') returning id",[ha.id])).rows[0]!.id;
  assert.equal((await call(1,humanB,`posts/${pictureOnly}/like`,"PUT")).status,200);
  const worded = (await notesA()).filter(n=>n.actor.id===hb.id);
  const words = (n: CommunityNotification | undefined) => [n?.summary,n?.postExcerpt];
  assert.deepEqual(words(worded.find(n=>n.commentId===wordy.id)),[`说得 好 ${"长".repeat(75)}`,"我的动态 第二行"],"80 characters of the comment on one line, and the post");
  assert.deepEqual(words(worded.find(n=>n.kind==="LIKE"&&n.postId===mineToTidy.id)),[null,"我的动态 第二行"]);
  assert.deepEqual(words(worded.find(n=>n.kind==="LIKE"&&n.postId===pictureOnly)),[null,null],"a post of pictures has no words");
  const leftBehind = async () => (await pool.query("select (select count(*) from public.audit_events) a, (select count(*) from companion_private.community_requests) r")).rows[0];
  const keptBefore = await leftBehind(), toRead = worded.find(n=>n.commentId===wordy.id)!.id;
  assert.deepEqual((await call(0,humanA,`notifications/${toRead}/read`,"PUT")).data,{ read:true });
  assert.deepEqual((await call(0,humanA,`notifications/${toRead}/read`,"PUT")).data,{ read:true });
  assert.ok((await notesA()).find(n=>n.id===toRead)!.readAt);
  assert.deepEqual(await leftBehind(),keptBefore,"no audit row and no stored answer for reading");
  passed("notices carry the first words of the comment and of the post");

  // ---- one's own Companion named by its social twin's id, as the apps in use do (migration 0150) ----
  const called = await publish(0,humanA,{ body:"@SampleCompanion 你怎么看", mentions:[A.twin] });
  assert.deepEqual(called.data.mentions!.map(m=>m.id),[ca.id],"the identity that belongs to it");
  assert.deepEqual((await publish(0,humanA,{ body:"@SampleCompanion 两种编号", mentions:[A.twin,ca.id] })).data.mentions!.map(m=>m.id),[ca.id],"once");
  assert.ok((await call<CommunityPage<CommunityNotification>>(0,aiA,"notifications")).data.items.some(n=>n.kind==="MENTION"&&n.postId===called.data.id),"and it is told");
  assert.deepEqual((await publish(0,humanA,{ body:"@别人的家机", mentions:[B.twin] })).data.mentions,[],"only one's own");
  passed("a mention by the social twin's id reaches the Companion");

  // ---- two people like each other's posts at the same moment (migration 0150) ----
  const bothSides = (await pool.query<{ a: string; b: string }>(`with a as (insert into public.community_posts(actor_id,body,source) select $1,'同时 '||g,'HUMAN_MANUAL' from generate_series(1,12) g returning id),
    b as (insert into public.community_posts(actor_id,body,source) select $2,'同时 '||g,'HUMAN_MANUAL' from generate_series(1,12) g returning id)
    select x.id a, y.id b from (select id,row_number() over () n from a) x join (select id,row_number() over () n from b) y using (n)`,[ha.id,hb.id])).rows;
  for (const { a, b } of bothSides) {
    assert.deepEqual((await Promise.all([call(0,humanA,`posts/${b}/like`,"PUT"),call(1,humanB,`posts/${a}/like`,"PUT")])).map(r=>r.status),[200,200],"neither waits for the other");
  }
  await pool.query("update companion_private.feature_switches set enabled=false where key='COMMUNITY_NEW_NOTICES'");
  // Comments, follows, drafts and the rest take the same lock: "for update" on an identity's row is left to its own profile, which tells nobody.
  assert.deepEqual((await pool.query(`select p.proname from pg_proc p where p.pronamespace in ('public'::regnamespace,'companion_private'::regnamespace) and p.prokind='f'
    and p.prosrc ~ 'community_actors[^;]*for update'`)).rows.map(r=>r.proname),["community_update_human_profile"]);
  passed("likes for each other at the same moment do not lock each other out");
  // The chat suite tells a Companion about its Owner's posts of the last days: not about these.
  await pool.query("update public.community_posts set deleted_at=now() where deleted_at is null and actor_id=any($1) and created_at>now()-interval '1 day'",[[ha.id,hb.id,ca.id,cb.id]]);

  await pool.query("delete from companion_private.agent_settings"); // later suites start from the defaults
  passed("AI text tools publish, read, comment and see notifications under the same rules, blocks included");
  console.log(`Community PostgreSQL/HTTP integration passed: ${groups} scenario groups.`);
} finally {
  await Promise.all(servers.map(server=>new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()))));
  await pool.end();
}
