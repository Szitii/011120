import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { PoolClient } from "pg";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { ConnectionFailed } from "../src/connections/failure.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import type { ChatModel } from "../src/chat/model.ts";
import { ChatCatalog } from "../src/chat/models.ts";
import { PlatformChatModel } from "../src/chat/platform.ts";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import { memoryPrompt } from "../src/chat/prompt/background.ts";
import type { ChatClaim, DiaryJob, MemoryJob } from "../src/chat/port.ts";
import type { AccountExport, Chat, ChatPage, ChatSendResult, ChatSettings, CompanionActionResult, CompanionSkills, CompanionTools, DiaryPage, DiarySettings,
  DiaryWriteResult, ToolRequest, ToolServer, VoiceList } from "../../contracts/chat.ts";
import { SecretBox } from "../src/connections/secret-box.ts";
import { openToolbox } from "../src/tools/box.ts";
import type { ModelResult } from "../src/connections/completion.ts";
import type { ReplyTrace } from "../src/chat/trace.ts";
import { VERSION } from "../src/version.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
// Reading and typing delays run at 2% of real time here; set before the test's connections open.
const PACE = 0.02;
const setup = createPgPool(connectionString);
await setup.query(`do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '${PACE}'); end $$`);
await setup.end();

const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", subject: "00000000-0000-0000-0000-0000000000b1", companion: "00000000-0000-0000-0000-0000000002b1" };
const second = "00000000-0000-0000-0000-0000000002a2";
const servers = [A, B].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `chat-${i}` }));
const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const keyHash = () => createHash("sha256").update(randomUUID()).digest("hex");
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Chat integration ${groups}: ${name}`); };

try {
  // A second Companion for Owner A, so group chats can be tested.
  await pool.query("insert into public.companions (id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [second, A.owner]);
  await pool.query(`insert into public.companion_identities (id, owner_id, companion_id, version, display_name, identity_document,
      source_manifest, content_hash, created_by, approved_by_owner_at)
    values ('00000000-0000-0000-0000-0000000003a2', $1, $2, 1, 'SecondCompanion', '{"body":"calm"}', '{"fixture":"chat"}',
      repeat('c', 64), 'IMPORT_FIREWALL', now())`, [A.owner, second]);
  await pool.query("update public.companions set current_identity_version_id = '00000000-0000-0000-0000-0000000003a2' where id = $1", [second]);

  const bases = await Promise.all(servers.map(server => new Promise<string>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
  async function call<T>(who: 0 | 1, path: string, method = "GET", body?: unknown, key: string = randomUUID()) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer chat-${who}`, "Content-Type": "application/json", "Idempotency-Key": key },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as T };
  }
  /** Reads the chat until no reply is on the way, like the app polling (not so often that this suite uses up what one Owner may ask of the server: http/limits.ts). */
  async function settle(chatId: string): Promise<ChatPage> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const page = await call<ChatPage>(0, `chats/${chatId}`);
      assert.equal(page.status, 200, JSON.stringify(page.data));
      if (!page.data.chat.replying) return page.data;
      await pause(60);
    }
    throw new Error("replies never finished");
  }
  /** Who spoke, oldest first, one letter per turn (several messages in a row count once). */
  const turns = (page: ChatPage) => [...page.items].reverse().map(m => m.companionId === null ? "O" : m.companionId === A.companion ? "A" : "S")
    .filter((who, i, all) => i === 0 || who !== all[i - 1]).join("");
  const putSettings = async (companion: string, change: Partial<ChatSettings>) => {
    const now = (await call<ChatSettings>(0, `companions/${companion}/chat-settings`)).data;
    return call<ChatSettings>(0, `companions/${companion}/chat-settings`, "PUT", { ...now, ...change });
  };

  const direct = await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] });
  assert.equal(direct.status, 200, JSON.stringify(direct.data));
  assert.deepEqual([direct.data.direct, direct.data.title, direct.data.members, direct.data.replying],
    [true, null, [{ companionId: A.companion, displayName: "SampleCompanion", avatar: null }], false]);
  assert.equal((await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data.id, direct.data.id);
  assert.equal((await call(1, "chats", "POST", { companionIds: [A.companion] })).status, 404);
  assert.equal((await call(1, `chats/${direct.data.id}`)).status, 404);
  assert.equal((await call(0, "chats", "POST", { companionIds: [A.companion], title: "no titles one-to-one" })).status, 400);
  passed("one chat per Companion; other Owners cannot open or read it");

  const key = randomUUID();
  const sent = await call<ChatSendResult>(0, `chats/${direct.data.id}/messages`, "POST", { body: " 你好呀 " }, key);
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  // It reads the message before it starts typing.
  assert.deepEqual([sent.data.message.body, sent.data.message.companionId, sent.data.typing, sent.data.replying], ["你好呀", null, [], true]);
  let page = await settle(direct.data.id);
  assert.deepEqual(page.items.map(m => m.body), ["收到：「你好呀」", "（开发环境假回复）我是SampleCompanion", "你好呀"]);
  const replay = await call<ChatSendResult>(0, `chats/${direct.data.id}/messages`, "POST", { body: "你好呀" }, key);
  assert.equal(replay.data.message.id, sent.data.message.id);
  assert.equal((await settle(direct.data.id)).items.length, 3);
  assert.equal((await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "别的话" }, key)).status, 409);
  assert.equal((await call(1, `chats/${direct.data.id}/messages`, "POST", { body: "intruder" })).status, 404);
  assert.equal((await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "hi", mentions: [B.companion] })).status, 400);
  passed("send, a reply of two short messages, retry with the same key, and refusals");

  const timeline = (await pool.query<{ typing: number; shown: number; len: number }>(`
    select extract(epoch from m.typing_at - o.shown_at)::float8 as typing,
      extract(epoch from m.shown_at - o.shown_at)::float8 as shown, char_length(m.body) as len
    from companion_private.chat_messages m join companion_private.chat_messages o on o.id = $2
    where m.chat_id = $1 and m.companion_id is not null order by m.shown_at`, [direct.data.id, sent.data.message.id])).rows;
  const [first, then] = timeline as [typeof timeline[0], typeof timeline[0]];
  const typed = (len: number) => PACE * Math.min(6, Math.max(1, 0.8 + 0.08 * len));
  assert.ok(first.typing >= PACE * 1 - 0.001 && first.typing <= PACE * 3 + 0.001, `reading delay ${first.typing}`);
  assert.ok(first.shown >= first.typing + typed(first.len) - 0.001, "typed for a time that grows with its length");
  assert.ok(then.typing >= first.shown + PACE * 0.6 - 0.001 && then.shown >= then.typing + typed(then.len) - 0.001,
    "the second message is typed after the first appears");
  // A message is not shown before its time; meanwhile its writer shows as typing.
  await pool.query("update companion_private.chat_messages set typing_at = now() - interval '1 second', shown_at = now() + interval '1 hour' where chat_id = $1 and part = 2", [direct.data.id]);
  page = (await call<ChatPage>(0, `chats/${direct.data.id}`)).data;
  assert.deepEqual([page.items.length, page.chat.typing, page.chat.replying, page.chat.lastMessage?.body],
    [2, [A.companion], true, "（开发环境假回复）我是SampleCompanion"]);
  await pool.query("update companion_private.chat_messages set shown_at = now() where chat_id = $1 and part = 2", [direct.data.id]);
  passed("pacing: a reading delay, typing time by length, one message after another, nothing shown early");

  // ---- group chats are paused at launch (feature switches, migration 0050) ----
  const setFeature = (key: string, on: boolean) => pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, on]);
  assert.deepEqual((await call(0, "features")).data, { groupChatCreate: false, groupChatSend: false, voiceInput: true, companionReach: true, companionTools: false, push: false, companionMood: false, covenantRequired: false, companionWeather: false, userDms: false, voiceClone: false, chatLogTwin: false, legalRequired: false, aiCompanionImport: true, connections: false, version: VERSION });
  assert.equal((await call(0, "chats", "POST", { companionIds: [A.companion, second] }, "group-key-paused-001")).status, 409);
  assert.equal((await call(0, "chats", "POST", { companionIds: [A.companion] })).status, 200, "one-to-one chats are not paused");
  await setFeature("GROUP_CHAT_CREATE", true);
  const paused = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion, second] }, "group-key-paused-002")).data;
  assert.equal((await call(0, `chats/${paused.id}/messages`, "POST", { body: "有人吗" })).status, 409);
  assert.equal((await call(0, `chats/${paused.id}`)).status, 200, "a paused group can still be read");
  assert.equal((await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "单聊照常" })).status, 201);
  await settle(direct.data.id);
  await setFeature("GROUP_CHAT_SEND", true);
  assert.equal((await call(0, `chats/${paused.id}/messages`, "POST", { body: "有人吗" })).status, 201);
  await settle(paused.id);
  assert.equal((await call(0, `chats/${paused.id}`, "DELETE")).status, 200);
  assert.deepEqual((await call(0, "features")).data, { groupChatCreate: true, groupChatSend: true, voiceInput: true, companionReach: true, companionTools: false, push: false, companionMood: false, covenantRequired: false, companionWeather: false, userDms: false, voiceClone: false, chatLogTwin: false, legalRequired: false, aiCompanionImport: true, connections: false, version: VERSION });
  passed("group chats paused by switch: no new group, no sending in an old one; one-to-one chats unaffected");

  const group = await call<Chat>(0, "chats", "POST", { companionIds: [A.companion, second], title: "一家人" }, "group-key-0000000001");
  assert.equal(group.status, 200, JSON.stringify(group.data));
  assert.equal((await call<Chat>(0, "chats", "POST", { companionIds: [A.companion, second], title: "一家人" }, "group-key-0000000001")).data.id, group.data.id);
  assert.equal((await call(0, "chats", "POST", { companionIds: [second, A.companion], title: "一家人" }, "group-key-0000000001")).status, 409);
  assert.equal((await call(0, "chats", "POST", { companionIds: [A.companion, B.companion] })).status, 404);
  const racing = await Promise.all([0, 1].map(() => call<Chat>(0, "chats", "POST", { companionIds: [second, A.companion] }, "group-key-race-00001")));
  assert.deepEqual(racing.map(r => r.status), [200, 200], "a retry racing the first request gets the same group");
  assert.equal(racing[0]!.data.id, racing[1]!.data.id);
  await call(0, `chats/${racing[0]!.data.id}`, "DELETE");
  const hello = await call<ChatSendResult>(0, `chats/${group.data.id}/messages`, "POST", { body: "大家好" });
  assert.equal(hello.status, 201, JSON.stringify(hello.data));
  assert.deepEqual([hello.data.typing, hello.data.replying], [[], true], "optional turns show nothing while deciding");
  page = await settle(group.data.id);
  // Both answer the Owner (it concerns everyone), then each answers the other twice (interaction NORMAL).
  assert.equal(turns(page), "OASASAS");
  assert.match(page.items[0]!.body!, /SecondCompanion接着SampleCompanion的话说一句/);
  passed("a group: both answer the Owner, then they talk to each other within their interaction limit");

  assert.deepEqual((await call<ChatSettings>(0, `companions/${second}/chat-settings`)).data, { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, preferredUserTitle: null, autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], ownKeyLife: false, revision: 1 });
  assert.equal((await call(1, `companions/${second}/chat-settings`)).status, 404);
  const quiet = await putSettings(second, { groupActivity: "QUIET", companionInteraction: "NONE" });
  assert.deepEqual(quiet.data, { groupActivity: "QUIET", companionInteraction: "NONE", model: null, voice: null, preferredUserTitle: null, autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], ownKeyLife: false, revision: 2 });
  assert.equal((await call(0, `companions/${second}/chat-settings`, "PUT", { groupActivity: "ACTIVE", companionInteraction: "NONE", model: null, revision: 1 })).status, 409);
  assert.equal((await call(0, `companions/${second}/chat-settings`, "PUT", { groupActivity: "LOUD", companionInteraction: "NONE", model: null, revision: 2 })).status, 400);
  assert.equal((await call(0, `companions/${second}/chat-settings`, "PUT", { groupActivity: "ACTIVE", companionInteraction: "NONE", model: "not-in-catalog", revision: 2 })).status, 400);
  await putSettings(A.companion, { groupActivity: "ACTIVE", companionInteraction: "NONE" });
  const say = async (body: string, mentions?: string[]) => {
    await call(0, `chats/${group.data.id}/messages`, "POST", { body, ...(mentions ? { mentions } : {}) });
    return turns(await settle(group.data.id));
  };
  assert.match(await say("谁在？"), /OA$/, "ACTIVE answers everything, QUIET stays quiet");
  assert.match(await say("@Second 你说", [second]), /OS$/, "an @mention must be answered, even when QUIET");
  await putSettings(A.companion, { groupActivity: "NORMAL" });
  assert.match(await say("今天天气不错"), /SO$/, "NORMAL lets it stay quiet when the message does not concern it");
  assert.match(await say("SampleCompanion 你觉得呢"), /OA$/, "NORMAL answers when it concerns it");
  // Chatter already written but not yet shown is dropped when the Owner speaks.
  const unshown = (await pool.query<{ id: string }>(`insert into companion_private.chat_messages(chat_id, companion_id, body, status,
      reply_to, optional, typing_at, shown_at) values ($1, $2, '还没显示的接话', 'SENT', 'COMPANION', true, now(), now() + interval '1 hour')
    returning id`, [group.data.id, second])).rows[0]!.id;
  assert.match(await say("停一下"), /O$/);
  assert.equal((await pool.query("select 1 from companion_private.chat_messages where id = $1", [unshown])).rowCount, 0);
  passed("settings: group activity QUIET / NORMAL / ACTIVE, @mentions, interaction NONE, revision conflicts");

  // A deciding (optional) turn first in line hides the dots of whoever is behind it.
  await putSettings(second, { groupActivity: "ACTIVE" });
  const queued = await portA.send(group.data.id, "SampleCompanion 和 Second 都在吗", [], keyHash()) as ChatSendResult;
  await pause(PACE * 3 * 1000 + 30); // past every reading delay
  const waiting = (await portA.read(group.data.id, null, null) as ChatPage).chat;
  assert.deepEqual([queued.replying, waiting.typing, waiting.replying], [true, [], true], "A (optional) is first in line: no dots for S yet");
  await new ChatReplies(devChatModel).drain(group.data.id, portA);
  assert.match(turns(await settle(group.data.id)), /OAS$/);
  // A turn skipped because its Companion left still lets the others answer what was said.
  await putSettings(A.companion, { groupActivity: "ACTIVE", companionInteraction: "RARE" });
  await putSettings(second, { groupActivity: "ACTIVE", companionInteraction: "RARE" });
  await portA.send(group.data.id, "你们俩聊聊", [], keyHash());
  const firstTurn = await portA.claim(group.data.id);
  assert.equal(firstTurn!.companion.companionId, A.companion);
  await portA.finish(firstTurn!.replyId, firstTurn!.claimId, "SENT", ["我先说"]);
  await pool.query("update public.companions set status = 'QUARANTINED' where id = $1", [second]);
  assert.equal(await portA.claim(group.data.id), null, "S is skipped and nobody else is left to answer");
  await pool.query("update public.companions set status = 'ACTIVE' where id = $1", [second]);
  const skipped = await pool.query<{ status: string; failure: string }>(`select status, failure from companion_private.chat_messages
    where chat_id = $1 and companion_id = $2 order by created_at desc limit 1`, [group.data.id, second]);
  assert.deepEqual(skipped.rows[0], { status: "FAILED", failure: "UNAVAILABLE" });
  // Back to what the next groups expect: A answers when it concerns it, S only when @mentioned, no chatter.
  await putSettings(A.companion, { groupActivity: "NORMAL", companionInteraction: "NONE" });
  await putSettings(second, { groupActivity: "QUIET", companionInteraction: "NONE" });
  passed("dots only for the turn next in line; a skipped turn ends cleanly");

  // Failures, retries and the safety scan, driven directly with different models.
  const fresh = (await call<Chat>(0, "chats", "POST", { companionIds: [second, A.companion] }, "group-key-0000000002")).data;
  const sendTo = (text: string) => portA.send(fresh.id, text, [second], keyHash());
  const latest = async (): Promise<ChatPage> => {
    for (;;) {
      const read = await portA.read(fresh.id, null, null) as ChatPage;
      if (!read.chat.replying) return read;
      await pause(20);
    }
  };
  await sendTo("会失败的一句");
  assert.equal(await new ChatReplies({ reply: async () => { throw new Error("model down"); } }).drain(fresh.id, portA), 1);
  let read = await latest();
  const failed = read.items[0]!;
  assert.deepEqual([failed.status, failed.failure, failed.retryable, failed.body, failed.connectionFailure], ["FAILED", "ERROR", true, null, null]);
  assert.deepEqual(await portA.retry(fresh.id, failed.id), { typing: [], recording: [], replying: true });
  // The Owner's own key or agent gave no usable answer: the failed reply says so, for its Owner alone, until it is tried again.
  assert.equal(await new ChatReplies({ reply: async () => { throw new ConnectionFailed("NO_BALANCE"); } }).drain(fresh.id, portA), 1);
  assert.deepEqual([(await latest()).items[0]!.id, (await latest()).items[0]!.failure, (await latest()).items[0]!.connectionFailure], [failed.id, "ERROR", "NO_BALANCE"]);
  assert.deepEqual([await new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject)).failNote(failed.id, "AUTH_FAILED"), (await latest()).items[0]!.connectionFailure],
    [{ noted: false }, "NO_BALANCE"], "not another Owner's reply");
  await assert.rejects(portA.failNote(failed.id, "BROKE" as "ERROR"), { code: "INVALID_INPUT" });
  assert.deepEqual(await portA.retry(fresh.id, failed.id), { typing: [], recording: [], replying: true });
  assert.equal((await pool.query("select failure_detail from companion_private.chat_messages where id = $1", [failed.id])).rows[0]!.failure_detail, null,
    "a retry starts clean");
  await new ChatReplies(devChatModel).drain(fresh.id, portA);
  read = await latest();
  assert.deepEqual([await portA.failNote(failed.id, "AUTH_FAILED"), read.items[1]!.connectionFailure], [{ noted: false }, null], "nothing to note on a reply that was sent");
  assert.deepEqual(read.items.slice(0, 2).map(m => [m.status, m.body]),
    [["SENT", "收到：「会失败的一句」"], ["SENT", "（开发环境假回复）我是SecondCompanion"]]);
  assert.equal(read.items[1]!.id, failed.id);
  await sendTo("这次没有模型");
  await new ChatReplies().drain(fresh.id, portA);
  read = await latest();
  assert.deepEqual([read.items[0]!.failure, read.items[0]!.retryable], ["UNAVAILABLE", true]);
  // One that waited for the Owner's own agent, which was disconnected since, has nobody to go to.
  await pool.query("update companion_private.chat_messages set local_agent_key = $2 where id = $1", [read.items[0]!.id, randomUUID()]);
  assert.equal((await latest()).items[0]!.retryable, false);
  await assert.rejects(portA.retry(fresh.id, read.items[0]!.id), { code: "INVALID_STATE" });
  await pool.query("update companion_private.chat_messages set local_agent_key = null where id = $1", [read.items[0]!.id]);
  // No budget, or the models switched off: once there is one again, the message is answered after all.
  for (const [failure, tryAgain] of [["QUOTA", "DISABLED"], ["DISABLED", "SENT"]] as const) {
    await portA.retry(fresh.id, read.items[0]!.id);
    await new ChatReplies(tryAgain === "SENT" ? { reply: async () => ({ messages: ["额度回来了"] }) } : { reply: async () => ({ failed: failure }) }).drain(fresh.id, portA);
    const after = (await latest()).items[0]!;
    assert.deepEqual([after.id, after.status, after.failure, after.retryable, after.body],
      tryAgain === "SENT" ? [read.items[0]!.id, "SENT", null, false, "额度回来了"] : [read.items[0]!.id, "FAILED", failure, true, null]);
  }
  await sendTo("说个秘密");
  await new ChatReplies({ reply: async () => ({ messages: ["好", "password: hunter2"] }) }).drain(fresh.id, portA);
  read = await latest();
  assert.deepEqual([read.items[0]!.status, read.items[0]!.body, read.items[0]!.retryable, read.items[1]!.body],
    ["BLOCKED", null, false, "说个秘密"]);
  // Text the database does not take: the turn fails there and then, and can be tried again.
  await sendTo("存不下的一句");
  assert.equal(await new ChatReplies({ reply: async () => ({ messages: ["晚\0安"] }) }).drain(fresh.id, portA), 1);
  read = await latest();
  assert.deepEqual([read.items[0]!.status, read.items[0]!.failure, read.items[0]!.retryable, read.items[0]!.body], ["FAILED", "ERROR", true, null]);
  // A page is read again and again: whether one may be tried again is asked of those that failed, not of every message
  // (a "language sql" function would be planned anew each time).
  const pages = await pool.connect();
  try {
    await pages.query("begin; set local track_functions = 'all'");
    await pages.query("select set_config('request.jwt.claim.sub', $1, true)", [A.subject]);
    const page = (await pages.query("select public.chat_read($1, null, null) as p", [fresh.id])).rows[0]!.p as ChatPage;
    const asked = (await pages.query("select coalesce(sum(calls), 0)::int as n from pg_stat_xact_user_functions where funcname = 'chat_retryable'")).rows[0]!.n as number;
    assert.ok(page.items.length > 5);
    const failures = page.items.filter(m => m.status === "FAILED").length;
    assert.ok(asked >= failures && asked <= failures + 1, `${failures} failed, asked ${asked} times`); // (the chat's last message is told twice)
    assert.equal((await pages.query("select l.lanname from pg_proc p join pg_language l on l.oid = p.prolang where p.proname = 'chat_retryable'")).rows[0]!.lanname, "plpgsql");
  } finally { await pages.query("rollback"); pages.release(); }
  passed("a failed reply can be retried; no model means UNAVAILABLE; the safety scan blocks the whole reply");

  // What the Companion calls the Owner: saved trimmed, kept by an app that does not send it, cleared by an empty one.
  assert.equal((await putSettings(second, { preferredUserTitle: "字".repeat(21) })).status, 400);
  assert.equal((await putSettings(second, { preferredUserTitle: "" })).data.preferredUserTitle, null);
  assert.equal((await putSettings(second, { preferredUserTitle: " 阿澈 " })).data.preferredUserTitle, "阿澈");
  const { preferredUserTitle: _title, ...withoutTitle } = (await call<ChatSettings>(0, `companions/${second}/chat-settings`)).data;
  assert.equal((await call<ChatSettings>(0, `companions/${second}/chat-settings`, "PUT", withoutTitle)).data.preferredUserTitle, "阿澈", "an app that does not send it keeps it");
  assert.equal((await putSettings(second, { preferredUserTitle: null })).data.preferredUserTitle, null);
  assert.equal((await putSettings(second, { preferredUserTitle: "阿澈" })).data.preferredUserTitle, "阿澈");
  await sendTo("抢一下");
  const claim = await portA.claim(fresh.id);
  assert.ok(claim);
  assert.deepEqual([claim.timeZone, claim.ownerName], ["Asia/Shanghai", "阿澈"], "no community settings: the default zone; the chosen title");
  assert.deepEqual([claim.companion.displayName, claim.optional, claim.direct, claim.replyTo], ["SecondCompanion", false, false, "OWNER"]);
  assert.deepEqual(claim.companion.identity, { body: "calm" });
  assert.deepEqual({ ...claim.companion.settings, revision: 0 }, { groupActivity: "QUIET", companionInteraction: "NONE", model: null, voice: null, preferredUserTitle: "阿澈", autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], ownKeyLife: false, revision: 0 });
  assert.equal(claim.history.at(-1)!.body, "抢一下");
  assert.equal(await portA.claim(fresh.id), null);
  assert.equal(await portA.finish(claim.replyId, randomUUID(), "SENT", ["冒名"]), false);
  await assert.rejects(portA.finish(claim.replyId, claim.claimId, "PASSED", null), { code: "INVALID_INPUT" });
  await assert.rejects(portA.finish(claim.replyId, claim.claimId, "SENT", Array.from({ length: 13 }, (_, i) => String(i + 1))), { code: "INVALID_INPUT" });
  await assert.rejects(portA.finish(claim.replyId, claim.claimId, "SENT", [" "]), { code: "INVALID_INPUT" });
  assert.equal(await portA.finish(claim.replyId, claim.claimId, "SENT", ["我在"]), true);
  assert.equal(await portA.finish(claim.replyId, claim.claimId, "SENT", ["又一次"]), false);
  const portB = new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject));
  await assert.rejects(portB.claim(fresh.id), { code: "NOT_FOUND" });
  const doomed = (await portA.open([A.companion, second], null, keyHash())) as Chat;
  await portA.send(doomed.id, "马上删掉", [second], keyHash());
  const orphan = await portA.claim(doomed.id);
  await portA.remove(doomed.id);
  assert.equal(await portA.finish(orphan!.replyId, orphan!.claimId, "SENT", ["来晚了"]), false, "the chat was deleted meanwhile");
  // A list that does not start at 1, sent straight to the database, is read as a plain list.
  const odd = await new PgOwnerExecutor(pool, A.subject).query<{ payload: Chat }>(
    "select public.chat_open($1::uuid[], null, $2) as payload", [`[2:2]={${A.companion}}`, keyHash()]);
  assert.deepEqual([odd.rows[0]!.payload.id, odd.rows[0]!.payload.direct], [direct.data.id, true]);
  passed("one reply at a time per chat; stale, foreign, malformed or orphaned finishes cannot write; odd arrays are normalised");

  // ---- platform models through the real ledger: booking, switches, quota, abandoned calls ----
  const ledgerChat = (await call<Chat>(0, "chats", "POST", { companionIds: [second, A.companion] }, "group-key-ledger-001")).data;
  const ask = async (text: string) => { await portA.send(ledgerChat.id, text, [second], keyHash()); return (await portA.claim(ledgerChat.id))!; };
  const book = (t: ChatClaim, model = "m-test") => portA.reserve({ replyId: t.replyId, claimId: t.claimId, purpose: "REPLY",
    provider: "test-provider", model, pricingVersion: "test/1", inputTokens: 100, outputTokens: 50, costMinor: 1, traceId: "chat-ledger" });
  const ledger = async (tx: string) => (await pool.query<{ s: string; outcome: string | null }>(`select string_agg(status, '>' order by sequence) as s,
      max(outcome_code) as outcome from public.compute_ledger_entries where transaction_id = $1`, [tx])).rows[0]!;
  const budget = async () => (await pool.query(`select max_model_calls, reserved_calls, settled_calls, settled_input_tokens, currency,
      extract(epoch from period_end - period_start)::int as seconds from public.compute_budgets where companion_id = $1`, [second])).rows;
  const lastFailure = async () => ((await latestOf(ledgerChat.id)).items[0]!).failure;
  const latestOf = async (chatId: string): Promise<ChatPage> => {
    for (;;) {
      const read = await portA.read(chatId, null, null) as ChatPage;
      if (!read.chat.replying) return read;
      await pause(20);
    }
  };

  let t = await ask("记账测试");
  const booked = await book(t);
  assert.equal(booked.decision, "RESERVED");
  const tx = (booked as { transactionId: string }).transactionId;
  assert.equal((await ledger(tx)).s, "RESERVED>STARTED");
  assert.deepEqual(await budget(), [{ max_model_calls: 200, reserved_calls: 1, settled_calls: 0, settled_input_tokens: "0", currency: "USD", seconds: 86400 }],
    "a free daily budget is created on first use");
  await portA.settle(tx, 80, 20, 1, true);
  assert.equal((await ledger(tx)).s, "RESERVED>STARTED>SUCCEEDED");
  assert.deepEqual((await budget()).map(b => [b.reserved_calls, b.settled_calls, b.settled_input_tokens]), [[0, 1, "80"]]);
  assert.equal(await portA.finish(t.replyId, t.claimId, "SENT", ["记好了"]), true);
  await assert.rejects(new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject)).settle(tx, 1, 1, 1, true), { code: "NOT_FOUND" });

  const switchModel = (scope: string, key: string, on: boolean) =>
    pool.query("select companion_admin.model_switch_set($1, $2, $3, 'chat test')", [scope, key, on]);
  const pair = [{ provider: "test-provider", model: "m-test" }, { provider: "test-provider", model: "m-other" }, { provider: "elsewhere", model: "m" }];
  await switchModel("MODEL", "test-provider/m-test", false);
  assert.deepEqual(await portA.modelsEnabled(pair), [false, true, true]);
  await switchModel("PROVIDER", "test-provider", false);
  assert.deepEqual(await portA.modelsEnabled(pair), [false, false, true]);
  await switchModel("ALL", "*", false);
  assert.deepEqual(await portA.modelsEnabled(pair), [false, false, false]);
  t = await ask("关掉了吗");
  assert.deepEqual(await book(t, "m-other"), { decision: "DISABLED" });
  await portA.finish(t.replyId, t.claimId, "DISABLED", null);
  assert.equal(await lastFailure(), "DISABLED");
  for (const [scope, key] of [["ALL", "*"], ["PROVIDER", "test-provider"], ["MODEL", "test-provider/m-test"]] as const) await switchModel(scope, key, true);
  assert.deepEqual(await portA.modelsEnabled(pair), [true, true, true]);
  assert.equal((await pool.query("select count(*)::int as n from companion_private.admin_log where action = 'MODEL_SWITCH' and reason = 'chat test'")).rows[0]!.n, 6);

  await pool.query("update public.compute_budgets set max_model_calls = settled_calls where companion_id = $1", [second]);
  t = await ask("额度用完");
  assert.deepEqual(await book(t), { decision: "QUOTA", reason: "BUDGET_EXHAUSTED" });
  await portA.finish(t.replyId, t.claimId, "QUOTA", null);
  assert.equal(await lastFailure(), "QUOTA");
  await pool.query("update public.compute_budgets set max_model_calls = 200 where companion_id = $1", [second]);

  t = await ask("服务器中途停了");
  const lost = (await book(t)) as { transactionId: string };
  await pool.query("update companion_private.chat_messages set claimed_at = now() - interval '3 minutes' where id = $1", [t.replyId]);
  const retaken = (await portA.claim(ledgerChat.id))!;
  assert.equal(retaken.replyId, t.replyId);
  assert.deepEqual(await ledger(lost.transactionId), { s: "RESERVED>STARTED>FAILED", outcome: "CHAT_ABANDONED" }, "charged the whole reservation");
  assert.deepEqual(await book(t), { decision: "STALE" }, "the old claim can no longer book");
  await portA.settle(lost.transactionId, 5, 5, 0, true); // the slow server reports in late: ignored, not an error
  assert.equal((await ledger(lost.transactionId)).s, "RESERVED>STARTED>FAILED");
  await portA.finish(retaken.replyId, retaken.claimId, "SENT", ["接上了"]);

  // Turns deleted while their model call runs close the call: a new Owner message, and deleting the chat.
  await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values ($1, $2, 'PENDING', 'COMPANION', true)`, [ledgerChat.id, second]);
  const chatter = (await portA.claim(ledgerChat.id))!;
  const chatterCall = (await book(chatter)) as { transactionId: string };
  await portA.send(ledgerChat.id, "别聊了", [], keyHash());
  assert.deepEqual(await ledger(chatterCall.transactionId), { s: "RESERVED>STARTED>FAILED", outcome: "CHAT_ABANDONED" });
  const doomedChat = (await portA.open([second, A.companion], null, keyHash())) as Chat;
  await portA.send(doomedChat.id, "删掉前", [second], keyHash());
  const doomedTurn = (await portA.claim(doomedChat.id))!;
  const doomedCall = (await book(doomedTurn)) as { transactionId: string };
  await portA.remove(doomedChat.id);
  assert.deepEqual(await ledger(doomedCall.transactionId), { s: "RESERVED>STARTED>FAILED", outcome: "CHAT_ABANDONED" });
  await new ChatReplies().drain(ledgerChat.id, portA); // let anything queued by "别聊了" finish

  const catalog = new ChatCatalog({ defaultModel: "fake", decisionModel: null, providers: { fakep: { kind: "anthropic", apiKeyEnv: "FAKE_KEY" } },
    models: [{ id: "fake", name: "Fake", provider: "fakep", model: "fake-1", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true }] }, { FAKE_KEY: "k" });
  const engine = new PlatformChatModel(catalog, async () => ({ text: "真模型的回复\n第二条", inputTokens: 300, outputTokens: 12, refused: false, cutOff: false }));
  await portA.send(ledgerChat.id, "端到端", [second], keyHash());
  await new ChatReplies(engine).drain(ledgerChat.id, portA);
  assert.deepEqual((await latestOf(ledgerChat.id)).items.slice(0, 2).map(m => m.body), ["第二条", "真模型的回复"]);
  const spent = await pool.query(`select e.status, e.input_tokens, e.output_tokens from public.compute_transactions x
      join public.compute_ledger_entries e on e.transaction_id = x.id
    where x.companion_id = $1 and x.provider_id = 'fakep' and e.entry_type = 'SETTLEMENT'`, [second]);
  assert.deepEqual(spent.rows, [{ status: "SUCCEEDED", input_tokens: "300", output_tokens: "12" }]);
  passed("platform models: a daily budget, booking and settling, kill switches, quota, abandoned and orphaned calls, end to end");

  const actions = `companions/${A.companion}/actions`;
  const pat = await call<CompanionActionResult>(0, actions, "POST", { action: "PAT_HEAD" }, "action-key-000000001");
  assert.equal(pat.status, 201, JSON.stringify(pat.data));
  assert.equal(pat.data.chatId, direct.data.id, "kept in the one-to-one chat");
  assert.deepEqual([pat.data.message.action, pat.data.message.body, pat.data.message.companionId, pat.data.typing, pat.data.replying],
    ["PAT_HEAD", null, null, [], true], "an optional turn shows no typing while it decides");
  page = await settle(direct.data.id);
  assert.deepEqual(page.items.slice(0, 2).map(m => [m.action, m.body]),
    [[null, "（开发环境假回复）SampleCompanion知道你在小家里摸了摸你的头"], ["PAT_HEAD", null]], "the Companion saw the action");
  assert.equal(page.chat.lastMessage?.action, null);
  const replayed = await call<CompanionActionResult>(0, actions, "POST", { action: "PAT_HEAD" }, "action-key-000000001");
  assert.equal(replayed.data.message.id, pat.data.message.id);
  assert.equal((await call(0, actions, "POST", { action: "HUG" }, "action-key-000000001")).status, 409);
  assert.equal((await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "hi" }, "action-key-000000001")).status, 409);
  const hug = await call<CompanionActionResult>(0, actions, "POST", { action: "HUG" });
  assert.deepEqual([hug.status, hug.data.message.action, hug.data.replying], [201, "HUG", false], "a burst gets one reply");
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '4 minutes' where chat_id = $1", [direct.data.id]);
  const wave = await call<CompanionActionResult>(0, actions, "POST", { action: "WAVE" });
  assert.equal(wave.data.replying, true, "3 minutes later it may answer again");
  assert.equal((await settle(direct.data.id)).items[0]!.body, "（开发环境假回复）SampleCompanion知道你在小家里向你挥了挥手");
  assert.equal((await call(0, actions, "POST", { action: "KISS" })).status, 400);
  assert.equal((await call(1, actions, "POST", { action: "WAVE" })).status, 404, "only the Owner's own Companion");
  const secondChat = (await call<Chat>(0, "chats", "POST", { companionIds: [second] })).data;
  assert.equal((await call<CompanionActionResult>(0, `companions/${second}/actions`, "POST", { action: "WAVE" })).data.chatId, secondChat.id);
  await settle(secondChat.id);
  // Thirty quick taps: the Companion still sees the conversation, and only the last tap of the burst.
  for (let i = 0; i < 30; i += 1) await call(0, `companions/${second}/actions`, "POST", { action: i === 29 ? "CUDDLE" : "HUG" });
  await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values ($1, $2, 'PENDING', 'OWNER', true)`, [secondChat.id, second]);
  const tapped = (await portA.claim(secondChat.id))!;
  assert.deepEqual(tapped.history.map(h => h.action ?? h.body), ["WAVE", "（开发环境假回复）SecondCompanion知道你在小家里向你挥了挥手", "CUDDLE"]);
  await portA.finish(tapped.replyId, tapped.claimId, "PASSED", null);
  passed("home-room actions: kept in the one-to-one chat, seen by the Companion, one reply per burst");

  // A Companion's own action (TA 抱了抱你): only once switched on, only in a one-to-one chat.
  const queueTurn = async (chat: string) => {
    await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
      values ($1, $2, 'PENDING', 'OWNER', true)`, [chat, second]);
    return (await portA.claim(chat))!;
  };
  const shown = async () => (await settle(secondChat.id)).items.slice(0, 2).map(m => [m.companionId, m.action ?? null, m.body]);
  const before = await queueTurn(secondChat.id);
  assert.equal(before.canAct, false, "switched off: the Companion is not told it may act");
  await portA.finish(before.replyId, before.claimId, "PASSED", null);
  await setFeature("COMPANION_ACTIONS", true);
  const hugging = await queueTurn(secondChat.id);
  assert.equal(hugging.canAct, true);
  assert.equal(await portA.finish(hugging.replyId, hugging.claimId, "SENT", ["抱一下"], undefined, "HUG"), true);
  assert.deepEqual(await shown(), [[second, null, "抱一下"], [second, "HUG", null]], "the action first, then what it says");
  const waving = await queueTurn(secondChat.id);
  assert.equal(await portA.finish(waving.replyId, waving.claimId, "SENT", [], undefined, "WAVE"), true);
  assert.deepEqual((await shown())[0], [second, "WAVE", null], "an action with nothing said");
  await assert.rejects(portA.finish((await queueTurn(secondChat.id)).replyId, randomUUID(), "SENT", [], undefined, "KISS" as never));
  await assert.rejects(portA.finish(waving.replyId, waving.claimId, "PASSED", null, undefined, "HUG"), "an action is something sent");
  const leftover = (await pool.query<{ id: string; claim_id: string }>(
    "select id, claim_id from companion_private.chat_messages where chat_id = $1 and status = 'PENDING'", [secondChat.id])).rows[0]!;
  await portA.finish(leftover.id, leftover.claim_id, "PASSED", null);
  // The Owner hugs back: the Companion's own action a moment ago does not use up the Owner's turn.
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '4 minutes' where chat_id = $1 and companion_id is null", [secondChat.id]);
  assert.equal((await call<CompanionActionResult>(0, `companions/${second}/actions`, "POST", { action: "HUG" })).data.replying, true);
  await settle(secondChat.id);
  const after = await queueTurn(secondChat.id);
  assert.deepEqual(after.history.slice(-5).map(h => [h.companionId === null ? "O" : "S", h.action ?? h.body]),
    [["S", "HUG"], ["S", "抱一下"], ["S", "WAVE"], ["O", "HUG"], ["S", "（开发环境假回复）SecondCompanion知道你在小家里抱了抱你"]],
    "a Companion's own actions are all kept in what it reads");
  await portA.finish(after.replyId, after.claimId, "PASSED", null);
  const inGroup = await queueTurn(fresh.id);
  assert.equal(inGroup.canAct, false, "not in a group chat");
  await assert.rejects(portA.finish(inGroup.replyId, inGroup.claimId, "SENT", ["嗨"], undefined, "HUG"));
  await portA.finish(inGroup.replyId, inGroup.claimId, "PASSED", null);
  await setFeature("COMPANION_ACTIONS", false);
  passed("a Companion's own home-room action: behind its switch, one-to-one only, shown before its words");

  const pageChat = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion, second] }, "group-key-0000000003")).data;
  await pool.query(`insert into companion_private.chat_messages(chat_id, body, status, key_hash, shown_at)
    select $1, 'message ' || n, 'SENT', encode(sha256(convert_to('k' || n,'UTF8')), 'hex'), now() - (40 - n) * interval '1 second'
    from generate_series(1, 35) n`, [pageChat.id]);
  const firstPage = await call<ChatPage>(0, `chats/${pageChat.id}`);
  assert.equal(firstPage.data.items.length, 30);
  assert.equal(firstPage.data.items[0]!.body, "message 35");
  assert.match(firstPage.data.nextCursor!, /^\d{4}-\d\d-\d\dT[\d:.]+Z\|/, "UTC, so it survives an unencoded query string");
  const older = await call<ChatPage>(0, `chats/${pageChat.id}?cursor=${firstPage.data.nextCursor!}`);
  assert.deepEqual(older.data.items.map(m => m.body), ["message 5", "message 4", "message 3", "message 2", "message 1"]);
  assert.equal(older.data.nextCursor, null);
  // A page is one moment: a reply finished while the page is being read is in it, or the page says it is still being written.
  const during = (await pool.query("insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, claim_id, claimed_at) values ($1, $2, 'PENDING', 'OWNER', gen_random_uuid(), now()) returning id", [pageChat.id, A.companion])).rows[0]!.id as string;
  const holder = await pool.connect();
  try {
    // Holds the page up while it puts the messages it found into words, before it asks who is still writing.
    await holder.query("begin; lock table companion_private.chat_audio in access exclusive mode");
    const reading = portA.read(pageChat.id, null, null) as Promise<ChatPage>;
    for (let i = 0; i < 200 && (await pool.query("select 1 from pg_locks where not granted and relation = 'companion_private.chat_audio'::regclass")).rowCount === 0; i += 1) await pause(10);
    await pool.query("update companion_private.chat_messages set status = 'FAILED', failure = 'ERROR', claim_id = null, claimed_at = null, shown_at = now() - interval '5 seconds' where id = $1", [during]);
    await holder.query("commit");
    const page = await reading;
    assert.ok(page.chat.replying || page.items.some(m => m.id === during), "neither there nor on its way");
  } finally { await holder.query("rollback"); holder.release(); }
  assert.deepEqual([(await portA.read(pageChat.id, null, null) as ChatPage).chat.replying, (await portA.read(pageChat.id, null, null) as ChatPage).items.some(m => m.id === during)], [false, true]);
  await pool.query("delete from companion_private.chat_messages where id = $1", [during]);
  passed("messages page newest first with a cursor, and as of one moment");

  const list = await call<{ items: Chat[] }>(0, "chats");
  assert.equal(list.data.items.length, 6);
  assert.equal(list.data.items[0]!.id, pageChat.id); // most recently active first
  assert.equal((await call<{ items: Chat[] }>(1, "chats")).data.items.length, 0);
  assert.equal((await call(1, `chats/${group.data.id}`, "DELETE")).status, 404);
  assert.deepEqual((await call(0, `chats/${group.data.id}`, "DELETE")).data, { deleted: true });
  assert.equal((await call(0, `chats/${group.data.id}`)).status, 404);
  const leftovers = await pool.query("select count(*)::int as n from companion_private.chat_messages where chat_id = $1", [group.data.id]);
  assert.equal(leftovers.rows[0]!.n, 0);
  passed("chat list per Owner; deleting a chat removes every message");

  // ---- diary (家机日记) ----
  const diary = `companions/${A.companion}/diary`;
  const diarySettings = `companions/${A.companion}/diary-settings`;
  assert.deepEqual((await call<DiarySettings>(0, diarySettings)).data, { frequency: "DAILY", autoWrite: false, revision: 1 });
  for (const [path, method] of [[diarySettings, "GET"], [diary, "GET"], [diary, "POST"]] as const) {
    assert.equal((await call(1, path, method)).status, 404, `${method} ${path} is the Owner's alone`);
  }
  // Community material: the Companion's own post counts; a deleted post and another Companion's post do not.
  const actorOf = async (twin: string, owner: string) => {
    await pool.query("insert into public.community_actors(owner_id, kind, social_twin_id) values ($1, 'AI', $2) on conflict do nothing", [owner, twin]);
    return (await pool.query<{ id: string }>("select id from public.community_actors where social_twin_id = $1", [twin])).rows[0]!.id;
  };
  const [actorA, actorB] = [await actorOf("00000000-0000-0000-0000-0000000005a1", A.owner), await actorOf("00000000-0000-0000-0000-0000000005b1", B.owner)];
  const diaryPosts = (await pool.query<{ id: string }>(`insert into public.community_posts(actor_id, body, source, deleted_at)
    values ($1, '日记测试：我的帖子', 'OWNER_PROXY', null), ($1, '日记测试：删掉的帖子', 'OWNER_PROXY', now()), ($2, '日记测试：别人的帖子', 'OWNER_PROXY', null)
    returning id`, [actorA, actorB])).rows.map(r => r.id);
  // The Owner's time zone comes from the Companion's community settings, the name from the community profile
  // (no title chosen for this Companion). Other suites share these rows, so they are put back afterwards.
  const zoneBefore = (await pool.query<{ time_zone: string }>("select time_zone from companion_private.agent_settings where actor_id = $1", [actorA])).rows[0];
  const setZone = (zone: string) => pool.query(`insert into companion_private.agent_settings(actor_id, time_zone, revision) values ($1, $2, 2)
    on conflict (actor_id) do update set time_zone = excluded.time_zone, revision = greatest(agent_settings.revision, 2)`, [actorA, zone]);
  const zoneBack = () => zoneBefore ? pool.query("update companion_private.agent_settings set time_zone = $2 where actor_id = $1", [actorA, zoneBefore.time_zone])
    : pool.query("delete from companion_private.agent_settings where actor_id = $1", [actorA]);
  await setZone("Europe/Paris");
  const nameBefore = (await pool.query<{ display_name: string | null }>("select display_name from public.owners where id = $1", [A.owner])).rows[0]!.display_name;
  const humanBefore = (await pool.query<{ human_display_name: string | null }>(
    "select human_display_name from public.community_actors where owner_id = $1 and kind = 'HUMAN'", [A.owner])).rows[0];
  await pool.query("update public.owners set display_name = '小田' where id = $1", [A.owner]);
  await pool.query("update public.community_actors set human_display_name = null where owner_id = $1 and kind = 'HUMAN'", [A.owner]);
  let seen: DiaryJob | undefined;
  const capturing = new ChatReplies({ reply: async () => ({ pass: true }), diary: async job => { seen = job; return { text: " 今天主人抱了抱我。 " }; } });
  const firstEntry = await capturing.writeDiary(A.companion, portA);
  assert.deepEqual([seen!.timeZone, seen!.ownerName], ["Europe/Paris", "小田"]);
  await zoneBack();
  await pool.query("update public.owners set display_name = $2 where id = $1", [A.owner, nameBefore]);
  if (humanBefore) await pool.query("update public.community_actors set human_display_name = $2 where owner_id = $1 and kind = 'HUMAN'", [A.owner, humanBefore.human_display_name]);
  assert.deepEqual([firstEntry.status, firstEntry.entry?.body, firstEntry.entry?.companionId], ["WRITTEN", "今天主人抱了抱我。", A.companion]);
  assert.equal(seen!.companion.displayName, "SampleCompanion");
  assert.deepEqual([seen!.lastEntry, typeof seen!.days!.today], [null, "string"], "its first one; what today is to them comes with it");
  assert.ok(seen!.messages.some(m => m.companionId === null && m.body === "你好呀"), "the one-to-one chat");
  assert.ok(seen!.messages.some(m => m.action === "WAVE"), "home-room actions");
  assert.ok(!seen!.messages.some(m => m.body === "记账测试"), "not group chats");
  const postBodies = seen!.posts.map(p => p.body);
  assert.ok(postBodies.includes("日记测试：我的帖子") && !postBodies.some(b => b.includes("删掉") || b.includes("别人")), postBodies.join("|"));
  const again = await call<DiaryWriteResult>(0, diary, "POST");
  assert.equal(again.data.status, "NOT_DUE");
  assert.equal(Date.parse(again.data.nextAt!) - Date.parse(firstEntry.entry!.writtenAt), 20 * 3600 * 1000, "DAILY: 20 hours later");
  passed("diary: written from the one-to-one chat and own posts, then not again until due");

  assert.deepEqual((await call<DiarySettings>(0, diarySettings, "PUT", { frequency: "OFTEN", revision: 1 })).data, { frequency: "OFTEN", autoWrite: false, revision: 2 });
  assert.equal((await call(0, diarySettings, "PUT", { frequency: "RARE", revision: 1 })).status, 409);
  const ago = (what: string) => pool.query(`update companion_private.diary_entries set created_at = created_at - interval '${what}' where companion_id = $1`, [A.companion]);
  await ago("7 hours");
  assert.equal((await call<DiaryWriteResult>(0, diary, "POST")).data.status, "NOTHING_NEW", "nothing happened since");
  await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "今天去爬山了" });
  await settle(direct.data.id);
  const secondEntry = await call<DiaryWriteResult>(0, diary, "POST");
  assert.equal(secondEntry.data.status, "WRITTEN", JSON.stringify(secondEntry.data));
  assert.match(secondEntry.data.entry!.body, /^（开发环境假日记）主人和我说了 1 句话。主人说：「今天去爬山了」$/, "only what is new");
  const diaryPage = await call<DiaryPage>(0, diary);
  assert.deepEqual([diaryPage.data.items.map(e => e.id), diaryPage.data.nextCursor, diaryPage.data.writing],
    [[secondEntry.data.entry!.id, firstEntry.entry!.id], null, false]);
  assert.equal((await call(1, `${diary}/${firstEntry.entry!.id}`, "DELETE")).status, 404);
  assert.deepEqual((await call(0, `${diary}/${firstEntry.entry!.id}`, "DELETE")).data, { deleted: true });
  assert.equal((await call(0, `${diary}/${firstEntry.entry!.id}`, "DELETE")).status, 404);
  assert.deepEqual((await call<DiaryPage>(0, diary)).data.items.map(e => e.id), [secondEntry.data.entry!.id]);
  const erased = await pool.query("select status, body from companion_private.diary_entries where id = $1", [firstEntry.entry!.id]);
  assert.deepEqual(erased.rows, [{ status: "DELETED", body: null }], "the text is gone, the covered days stay covered");
  passed("diary: frequency, nothing new, only new material, paging and deleting");

  await ago("7 hours");
  await pool.query(`insert into companion_private.diary_entries(companion_id, status, covers_from, covers_until, claim_id)
    values ($1, 'WRITING', now(), now(), gen_random_uuid())`, [A.companion]);
  assert.equal((await call<DiaryWriteResult>(0, diary, "POST")).data.status, "WRITING", "one at a time");
  assert.equal((await call<DiaryPage>(0, diary)).data.writing, true);
  await pool.query("update companion_private.diary_entries set created_at = now() - interval '4 minutes' where status = 'WRITING' and companion_id = $1", [A.companion]);
  assert.equal((await call<DiaryWriteResult>(0, diary, "POST")).data.status, "NOT_DUE", "an abandoned attempt counts as failed");
  assert.equal((await pool.query("select count(*)::int as n from companion_private.diary_entries where companion_id = $1 and status = 'FAILED'", [A.companion])).rows[0]!.n, 1);
  assert.equal((await call(0, diarySettings, "PUT", { frequency: "OFF", revision: 2 })).status, 200);
  assert.equal((await call<DiaryWriteResult>(0, diary, "POST")).data.status, "OFF");
  await pool.query(`insert into companion_private.diary_entries(companion_id, status, covers_from, covers_until, claim_id, created_at)
    values ($1, 'WRITING', now(), now(), gen_random_uuid(), now() - interval '4 minutes')`, [A.companion]);
  assert.equal((await call<DiaryWriteResult>(0, diary, "POST")).data.status, "OFF");
  assert.equal((await pool.query("select count(*)::int as n from companion_private.diary_entries where companion_id = $1 and status = 'WRITING'",
    [A.companion])).rows[0]!.n, 0, "an abandoned attempt is closed even with the diary off");
  passed("diary: one attempt at a time, abandoned attempts fail, and OFF writes nothing");

  const diaryEngine = new PlatformChatModel(catalog, async () => ({ text: "今天被抱了很多次。", inputTokens: 200, outputTokens: 30, refused: false, cutOff: false }));
  const paid = await new ChatReplies(diaryEngine).writeDiary(second, portA);
  assert.equal(paid.status, "WRITTEN", JSON.stringify(paid));
  const diaryLedger = await pool.query(`select x.reason_code, x.trigger_event_type, string_agg(e.status, '>' order by e.sequence) as s
    from public.compute_transactions x join public.compute_ledger_entries e on e.transaction_id = x.id
    where x.trigger_event_id = $1 group by 1, 2`, [paid.entry!.id]);
  assert.deepEqual(diaryLedger.rows, [{ reason_code: "DIARY_ENTRY", trigger_event_type: "DIARY_ENTRY", s: "RESERVED>STARTED>SUCCEEDED" }]);
  assert.deepEqual(await portA.diaryReserve(paid.entry!.id, randomUUID(), { provider: "fakep", model: "fake-1", pricingVersion: "t", inputTokens: 1,
    outputTokens: 1, costMinor: 1 }), { decision: "STALE" }, "a finished entry cannot book again");
  passed("diary model calls are booked as DIARY_ENTRY and settled");

  // ---- memories a Companion notes down by itself (自动记忆) ----
  const memories = async () => (await call<{ items: { id: string; body: string; source: string }[] }>(0, `companions/${second}/memories`)).data.items;
  const newNotes = (...bodies: string[]) => bodies.map(body => ({ body, replaces: null }));
  /** The Owner says `n` things ("记忆测试 1" ...), each with `more` characters after it. */
  const ownerSays = (n: number, more = 0) => pool.query(`insert into companion_private.chat_messages(chat_id, body, status, key_hash, shown_at)
    select $1, '记忆测试 ' || g || repeat('字', $3::int), 'SENT', encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')), 'hex'), clock_timestamp() from generate_series(1, $2::int) g`,
    [secondChat.id, n, more]);
  const fake = new ChatReplies(devChatModel);
  // On unless the Owner turns it off, at the slow pace: every 15 messages of the Owner (chat_quota.memory_every); everything said so far counts the first time.
  assert.deepEqual((await pool.query("select memory_every, memory_every_often, memory_quiet_minutes, memory_batch_chars, memory_notes from companion_private.chat_quota")).rows,
    [{ memory_every: 15, memory_every_often: 6, memory_quiet_minutes: 30, memory_batch_chars: 5000, memory_notes: 6 }]);
  assert.equal((await call<ChatSettings>(0, `companions/${second}/chat-settings`)).data.autoMemory, "SOMETIMES");
  const soFar = (await pool.query(`select count(*)::int as n from companion_private.chat_messages
    where chat_id = $1 and companion_id is null and body is not null and status = 'SENT' and shown_at is not null`, [secondChat.id])).rows[0].n as number;
  await pool.query("update companion_private.chat_quota set memory_every = $1", [soFar + 2]);
  await ownerSays(1);
  assert.equal((await portA.memoryBegin(second)).status, "NOT_DUE", "one short");
  await ownerSays(1);
  const reached = await portA.memoryBegin(second);
  assert.equal(reached.status, "WRITE");
  assert.deepEqual(await portA.memoryFinish(second, (reached as MemoryJob).claimId, []), { accepted: true, added: 0, replaced: 0, followUps: 0, summary: false });
  // The arithmetic below is for a look every 10.
  await pool.query("update companion_private.chat_quota set memory_every = 15, memory_every_often = 10");
  await putSettings(second, { autoMemory: "OFF" });
  assert.equal(await fake.remember(second, portA), "OFF");
  assert.equal((await putSettings(second, { autoMemory: "LOUD" as never })).status, 400);
  assert.equal((await putSettings(second, { autoMemory: "OFTEN" })).data.autoMemory, "OFTEN");
  const { autoMemory: _auto, ...withoutAuto } = (await call<ChatSettings>(0, `companions/${second}/chat-settings`)).data;
  assert.equal((await call<ChatSettings>(0, `companions/${second}/chat-settings`, "PUT", withoutAuto)).data.autoMemory, "OFTEN", "an app that does not send it keeps it");
  // Everything said so far counts the first time; from then on, every 10 messages of the Owner.
  await ownerSays(10);
  assert.equal(await fake.remember(second, portA), "DONE");
  assert.deepEqual((await memories()).map(m => [m.body, m.source]), [["（开发环境假记忆）主人说过：「记忆测试 10」", "AUTO"]]);
  assert.equal(await fake.remember(second, portA), "NOT_DUE", "nothing new since");
  await ownerSays(9);
  assert.equal(await fake.remember(second, portA), "NOT_DUE", "nine are not ten");
  await ownerSays(1);
  let noted: MemoryJob | undefined;
  const watching = new ChatReplies({ reply: async () => ({ pass: true }), memory: async job => { noted = job; return { memories: newNotes("主人周三生日", "主人怕黑", "第三条") }; } });
  assert.equal(await watching.remember(second, portA), "DONE");
  assert.deepEqual([noted!.messages.length, noted!.messages.at(-1)!.body, noted!.known[0]!.body, noted!.companion.displayName, noted!.timeZone],
    [10, "记忆测试 1", "（开发环境假记忆）主人说过：「记忆测试 10」", "SecondCompanion", "Asia/Shanghai"], "only what was said since, and what it already remembers");
  assert.deepEqual([noted!.maxNotes, noted!.summary], [6, null]);
  assert.deepEqual((await memories()).map(m => `${m.source} ${m.body}`).sort(),
    ["AUTO 主人周三生日", "AUTO 主人怕黑", "AUTO 第三条", "AUTO （开发环境假记忆）主人说过：「记忆测试 10」"]);
  await pool.query("delete from companion_private.companion_memories where companion_id = $1 and body = '第三条'", [second]);
  assert.deepEqual(noted!.known!.map(m => [m.body, m.source, typeof m.id, Number.isNaN(Date.parse(m.createdAt!))]),
    [["（开发环境假记忆）主人说过：「记忆测试 10」", "AUTO", "string", false]], "and every memory with its id, for the ones that may be replaced");
  // A long stretch is read in the order it was said, as much at a time as one look holds, and the whole of what a
  // look is handed reaches the model: every message is read once, none is skipped.
  await ownerSays(120, 100);
  const stretches: number[] = [], readBodies: string[] = [];
  const reading = new ChatReplies({ reply: async () => ({ pass: true }), memory: async job => {
    stretches.push(job.messages.length);
    const { user } = memoryPrompt(job);
    for (const message of job.messages) { assert.ok(user.includes(message.body)); readBodies.push(message.body); }
    return { memories: [] };
  } });
  const looks: string[] = [];
  while (looks.at(-1) !== "NOT_DUE") looks.push(await reading.remember(second, portA));
  assert.deepEqual([looks, stretches], [["DONE", "DONE", "DONE", "NOT_DUE"], [39, 39, 39]], "5000 characters at a time; the last three wait for more, or for quiet");
  assert.deepEqual(readBodies, Array.from({ length: 117 }, (_, i) => `记忆测试 ${i + 1}${"字".repeat(100)}`));
  await pool.query("update companion_private.memory_notes set covers_until = now() where companion_id = $1", [second]);
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '2 hours' where chat_id = $1 and body like '记忆测试 %'", [secondChat.id]);
  // A note takes the place of a memory the Companion noted down itself, never of one the Owner wrote or of another Companion's.
  const ownerWrote = (await call<{ id: string }>(0, `companions/${second}/memories`, "POST", { body: "主人在甲公司上班" })).data.id;
  const elsewhere = (await call<{ id: string }>(0, `companions/${A.companion}/memories`, "POST", { body: "主人的另一位家机记得的事" })).data.id;
  const idOf = async (body: string) => (await memories()).find(m => m.body === body)!.id;
  await ownerSays(10);
  const birthday = await idOf("主人周三生日");
  const replacing = new ChatReplies({ reply: async () => ({ pass: true }), memory: async () => ({ memories: [
    { body: "主人周三过了生日，收到一束花", replaces: birthday }, { body: "主人去了乙公司上班", replaces: ownerWrote }] }) });
  assert.equal(await replacing.remember(second, portA), "DONE");
  assert.deepEqual((await memories()).map(m => `${m.source} ${m.body}`).sort(), ["AUTO 主人去了乙公司上班", "AUTO 主人周三过了生日，收到一束花", "AUTO 主人怕黑",
    "AUTO （开发环境假记忆）主人说过：「记忆测试 10」", "OWNER 主人在甲公司上班"], "its own memory is replaced; the Owner's stays and the sentence is kept as a new one");
  await ownerSays(10);
  const flowers = await idOf("主人周三过了生日，收到一束花");
  const second2 = await portA.memoryBegin(second) as MemoryJob;
  assert.deepEqual(await portA.memoryFinish(second, second2.claimId, [{ body: "主人怕黑", replaces: flowers }, { body: "主人有两位家机", replaces: elsewhere }]),
    { accepted: true, added: 1, replaced: 1, followUps: 0, summary: false }, "what it already says elsewhere is not stored twice: the outdated memory just goes");
  assert.deepEqual((await memories()).map(m => m.body).sort(), ["主人去了乙公司上班", "主人在甲公司上班", "主人怕黑", "主人有两位家机", "（开发环境假记忆）主人说过：「记忆测试 10」"]);
  assert.equal((await call<{ items: { id: string }[] }>(0, `companions/${A.companion}/memories`)).data.items.some(m => m.id === elsewhere), true, "another Companion's memory is not touched");
  await call(0, `companions/${A.companion}/memories/${elsewhere}`, "DELETE");
  await pool.query("delete from companion_private.companion_memories where companion_id = $1 and body = any($2)", [second, ["主人去了乙公司上班", "主人在甲公司上班", "主人有两位家机"]]);
  await ownerSays(10);
  const uneven = await portA.memoryBegin(second) as MemoryJob;
  await assert.rejects(pool.query("select public.memory_auto_save($1,$2,$3::jsonb)", [second, uneven.claimId, JSON.stringify([{ body: "一句", replaces: "不是编号" }])]), { code: "22023" }, "what it replaces is an id");
  assert.deepEqual(await portA.memoryFinish(second, uneven.claimId, newNotes("主人周三生日")), { accepted: true, added: 1, replaced: 0, followUps: 0, summary: false });
  await ownerSays(10);
  const same = await portA.memoryBegin(second) as MemoryJob;
  const unchanged = (await memories()).find(m => m.body === "主人周三生日")!.id;
  assert.deepEqual(await portA.memoryFinish(second, same.claimId, [{ body: "主人周三生日", replaces: unchanged }]), { accepted: true, added: 0, replaced: 0, followUps: 0, summary: false });
  assert.equal(await idOf("主人周三生日"), unchanged, "replacing a memory with its own words changes nothing, not even its date");
  // The same sentence again is not kept twice; a failed attempt waits ten minutes and keeps the messages for the next one.
  await ownerSays(10);
  const before3 = (await memories()).length;
  assert.equal(await new ChatReplies({ reply: async () => ({ pass: true }), memory: async () => ({ memories: newNotes("主人怕黑") }) }).remember(second, portA), "DONE");
  assert.equal((await memories()).length, before3);
  await ownerSays(10);
  assert.equal(await new ChatReplies({ reply: async () => ({ pass: true }) }).remember(second, portA), "FAILED", "no model that takes notes");
  assert.equal(await fake.remember(second, portA), "NOT_DUE", "ten minutes after a failed attempt");
  await pool.query("update companion_private.memory_notes set failed_at = now() - interval '11 minutes' where companion_id = $1", [second]);
  // Booked as MEMORY_CONSOLIDATION on the cheap model, and settled.
  const noteEngine = new PlatformChatModel(catalog, async () => ({ text: "主人养了一只猫", inputTokens: 300, outputTokens: 10, refused: false, cutOff: false }));
  assert.equal(await new ChatReplies(noteEngine).remember(second, portA), "DONE");
  const noteLedger = await pool.query(`select x.reason_code, x.trigger_event_type, string_agg(e.status, '>' order by e.sequence) as s
    from public.compute_transactions x join public.compute_ledger_entries e on e.transaction_id = x.id
    where x.companion_id = $1 and x.trigger_event_type = 'CHAT_MEMORY' group by 1, 2`, [second]);
  assert.deepEqual(noteLedger.rows, [{ reason_code: "MEMORY_CONSOLIDATION", trigger_event_type: "CHAT_MEMORY", s: "RESERVED>STARTED>SUCCEEDED" }]);
  // An attempt left hanging is closed after 3 minutes, and then counts as a failed one.
  await ownerSays(10);
  const hangingJob = await portA.memoryBegin(second);
  assert.equal(hangingJob.status, "WRITE");
  assert.equal((await portA.memoryBegin(second)).status, "WRITING");
  await pool.query("update companion_private.memory_notes set claimed_at = now() - interval '4 minutes' where companion_id = $1", [second]);
  assert.equal((await portA.memoryBegin(second)).status, "NOT_DUE");
  assert.equal((await portA.memoryFinish(second, (hangingJob as MemoryJob).claimId, newNotes("太晚了"))).accepted, false, "the abandoned attempt cannot hand anything in");
  // Turned off while an attempt hangs: the next reply still closes it.
  await pool.query("update companion_private.memory_notes set failed_at = null where companion_id = $1", [second]);
  assert.equal((await portA.memoryBegin(second)).status, "WRITE");
  await putSettings(second, { autoMemory: "OFF" });
  await pool.query("update companion_private.memory_notes set claimed_at = now() - interval '4 minutes' where companion_id = $1", [second]);
  assert.equal((await portA.memoryBegin(second)).status, "OFF");
  assert.equal((await pool.query("select claim_id from companion_private.memory_notes where companion_id = $1", [second])).rows[0].claim_id, null);
  await putSettings(second, { autoMemory: "OFTEN" });
  await ownerSays(10); // what was said before it was switched on again is never read (0152)
  await assert.rejects(portA.memoryFinish(second, randomUUID(), newNotes(...Array.from({ length: 21 }, (_, i) => `第 ${i} 条`))), { code: "INVALID_INPUT" });
  await assert.rejects(portA.memoryFinish(second, randomUUID(), [{ body: "主人", replaces: null, importance: 4 as 3 }]), { code: "INVALID_INPUT" });
  await assert.rejects(portA.memoryFinish(second, randomUUID(), [], [], "长".repeat(1501)), { code: "INVALID_INPUT" });
  // At 200 memories the least important one it noted itself makes room, the oldest among equals; the Owner's own are never removed.
  await pool.query("update companion_private.memory_notes set failed_at = null where companion_id = $1", [second]);
  const notedBefore = (await memories()).filter(m => m.source === "AUTO").length;
  await pool.query(`insert into companion_private.companion_memories(companion_id, body, source, key_hash)
    select $1, '主人写的 ' || g, 'OWNER', encode(sha256(convert_to('fill' || g,'UTF8')), 'hex') from generate_series(1, $2::int) g`,
    [second, 200 - (await memories()).length]);
  assert.equal(await new ChatReplies({ reply: async () => ({ pass: true }), memory: async () => ({ memories: newNotes("新的一条") }) }).remember(second, portA), "DONE");
  const full = await memories();
  assert.deepEqual([full.length, full.filter(m => m.source === "AUTO").length, full.some(m => m.body === "新的一条"),
    full.some(m => m.body.startsWith("（开发环境假记忆）"))], [200, notedBefore, true, false], "the oldest AUTO memory made room");
  await pool.query("update companion_private.companion_memories set source = 'OWNER', key_hash = encode(sha256(convert_to(id::text,'UTF8')), 'hex') where companion_id = $1 and source = 'AUTO'", [second]);
  await ownerSays(10);
  assert.equal(await new ChatReplies({ reply: async () => ({ pass: true }), memory: async () => ({ memories: newNotes("放不下的一条") }) }).remember(second, portA), "DONE");
  assert.equal((await memories()).some(m => m.body === "放不下的一条"), false, "full of the Owner's own: nothing is removed, nothing added");
  assert.equal((await call(1, `companions/${second}/memories`)).status, 404);
  await assert.rejects(new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject)).memoryBegin(second), { code: "NOT_FOUND" });
  await pool.query("delete from companion_private.companion_memories where companion_id = $1", [second]);
  await putSettings(second, { autoMemory: "OFF" });
  passed("memories it notes down by itself: on by default, sooner when asked, nothing said is skipped, its own replaced when outdated, booked, 200 kept with the Owner's own never removed");

  // ---- follow-ups (记着要问的事, migration 0126) ----
  const today = (await pool.query("select companion_private.owner_today($1)::text as d", [second])).rows[0].d as string;
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const followUps = async () => (await pool.query("select body, ask_on::text as on from companion_private.companion_follow_ups where companion_id = $1 order by ask_on, body", [second])).rows as { body: string; on: string }[];
  const ownerContext = async () => (await pool.query("select companion_private.chat_owner_context($1, $2) as c", [A.owner, second])).rows[0].c.followUps as { id: string; body: string; askOn: string }[];
  const setFollowUp = (enabled: boolean) => pool.query("update companion_private.feature_switches set enabled = $1 where key = 'COMPANION_FOLLOW_UP'", [enabled]);
  await putSettings(second, { autoMemory: "OFTEN" });
  assert.equal((await pool.query("select enabled from companion_private.feature_switches where key = 'COMPANION_FOLLOW_UP'")).rows[0].enabled, false, "off until we tried it");
  await ownerSays(10);
  const offJob = await portA.memoryBegin(second) as MemoryJob;
  assert.deepEqual([offJob.canAsk, offJob.followUps], [false, []]);
  assert.deepEqual(await portA.memoryFinish(second, offJob.claimId, [], [{ body: "主人周一面试", askOn: day(3) }]),
    { accepted: true, added: 0, replaced: 0, followUps: 0, summary: false }, "switched off: not kept");
  assert.deepEqual([await followUps(), await ownerContext()], [[], []]);

  await setFollowUp(true);
  await ownerSays(10);
  const onJob = await portA.memoryBegin(second) as MemoryJob;
  assert.equal(onJob.canAsk, true);
  await assert.rejects(pool.query("select public.memory_auto_save($1,$2,'[]',$3::jsonb)", [second, onJob.claimId, JSON.stringify([{ body: " ", askOn: day(1) }])]), { code: "22023" }, "an empty one is refused");
  await assert.rejects(pool.query("select public.memory_auto_save($1,$2,'[]',$3::jsonb)", [second, onJob.claimId, JSON.stringify([{ body: "主人", askOn: "下周" }])]), { code: "22023" }, "so is a day that is no date");
  assert.deepEqual(await portA.memoryFinish(second, onJob.claimId, [], [{ body: "主人周一面试", askOn: day(3) }, { body: "太早了", askOn: day(-1) }]),
    { accepted: true, added: 0, replaced: 0, followUps: 1, summary: false }, "a day already past is no follow-up");
  await ownerSays(10);
  const waitJob = await portA.memoryBegin(second) as MemoryJob;
  assert.deepEqual(waitJob.followUps!.map(f => [f.body, f.askOn]), [["主人周一面试", day(3)]], "the notes see what it waits on");
  assert.deepEqual(await portA.memoryFinish(second, waitJob.claimId, [], [{ body: "主人周一面试", askOn: day(4) }, { body: "没有这天", askOn: "2026-02-30" }]),
    { accepted: true, added: 0, replaced: 0, followUps: 0, summary: false }, "the same sentence is not kept twice; 2026-02-30 is no day");
  await ownerSays(10);
  const far = await portA.memoryBegin(second) as MemoryJob;
  assert.equal((await portA.memoryFinish(second, far.claimId, [], [{ body: "太远了", askOn: day(61) }, { body: "主人下个月搬家", askOn: day(60) }])).followUps, 1, "60 days ahead at most");
  assert.deepEqual(await ownerContext(), [], "nothing is due yet");

  // Its day comes: every turn is told, and a reply that asked removes it.
  await pool.query("update companion_private.companion_follow_ups set ask_on = $2::date where companion_id = $1 and body = '主人周一面试'", [second, today]);
  const due = await ownerContext();
  assert.deepEqual(due.map(f => [f.body, f.askOn]), [["主人周一面试", today]]);
  let toldTurn: ChatClaim | undefined;
  const asking = new ChatReplies({ reply: async turn => { toldTurn = turn; return { messages: ["面试怎么样啦？[问过:1]"] }; } });
  await portA.send(secondChat.id, "我回来啦", [], keyHash());
  await asking.drain(secondChat.id, portA);
  assert.deepEqual(toldTurn!.followUps!.map(f => f.body), ["主人周一面试"], "the reply's turn carries it");
  const askedBody = (await pool.query("select body from companion_private.chat_messages where chat_id = $1 and companion_id is not null order by created_at desc, part desc limit 1", [secondChat.id])).rows[0].body;
  assert.equal(askedBody, "面试怎么样啦？", "the mark never reaches the Owner");
  assert.deepEqual((await followUps()).map(f => f.body), ["主人下个月搬家"], "asked: gone");
  // Another Owner's reply, an unknown id or the switch off removes nothing.
  const moving = (await pool.query("select id from companion_private.companion_follow_ups where companion_id = $1", [second])).rows[0].id as string;
  const askReply = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and companion_id is not null order by created_at desc, part desc limit 1", [secondChat.id])).rows[0].id as string;
  assert.deepEqual(await new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject)).followUpsDone(askReply, [moving]), { done: 0 });
  await setFollowUp(false);
  assert.deepEqual(await portA.followUpsDone(askReply, [moving]), { done: 0 });
  assert.deepEqual(await ownerContext(), [], "switched off: no turn is told");
  await setFollowUp(true);
  // Three days after its day it is no longer told, and the next notes remove it; ten wait at most.
  await pool.query("update companion_private.companion_follow_ups set ask_on = $2::date where id = $1", [moving, day(-2)]);
  assert.equal((await ownerContext()).length, 1, "its day and the two after it");
  await pool.query("update companion_private.companion_follow_ups set ask_on = $2::date where id = $1", [moving, day(-3)]);
  assert.deepEqual(await ownerContext(), []);
  await ownerSays(10);
  const many = await portA.memoryBegin(second) as MemoryJob;
  assert.deepEqual(many.followUps, [], "the notes do not see it either");
  await pool.query(`insert into companion_private.companion_follow_ups(companion_id, body, ask_on) select $1, '主人的事 ' || g, $2::date from generate_series(1, 9) g`, [second, day(1)]);
  assert.equal((await portA.memoryFinish(second, many.claimId, [], [{ body: "第十件", askOn: day(2) }, { body: "第十一件", askOn: day(2) }])).followUps, 1);
  assert.deepEqual([(await followUps()).length, (await followUps()).some(f => f.body === "第十一件")], [10, false], "the stale one went first, then ten at most");
  await pool.query("delete from companion_private.companion_follow_ups where companion_id = $1", [second]);
  await setFollowUp(false);
  await putSettings(second, { autoMemory: "OFF" });
  // The filler messages count against the Owner's 300 messages an hour: out of the way for what follows.
  await pool.query("update companion_private.chat_messages set created_at = created_at - interval '2 hours' where chat_id = $1 and body like '记忆测试 %'", [secondChat.id]);
  passed("follow-ups: noted with the memories while switched on, told from their day for three days, removed when asked, ten at most");

  // ---- background diaries (autoWrite, migration 0052) ----
  const background = (platform: boolean, written: string[]) => new BackgroundScheduler({
    server: new PgOwnerExecutor(pool, null), portFor: subject => new PostgresChatAdapter(new PgOwnerExecutor(pool, subject)),
    due: "diary_due", what: "diary",
    write: (companionId, port) => { written.push(companionId); return capturing.writeDiary(companionId, port); },
    platform, log: message => { throw new Error(message); } });
  const dueNow = async () => (await new PgOwnerExecutor(pool, null).query<{ payload: { companionId: string; subject: string }[] }>(
    "select public.diary_due(10, true) as payload", [])).rows[0]!.payload;
  const settingsNow = (await call<DiarySettings>(0, diarySettings)).data;
  await pool.query("update companion_private.diary_entries set created_at = created_at - interval '3 days' where companion_id = $1", [A.companion]);
  await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "晚安" });
  await settle(direct.data.id);
  assert.deepEqual(await dueNow(), [], "not opted in: never in the background");
  // A diary is written in the evening (0152): nine o'clock where the Owner is, whatever time the test runs.
  const evening = (21 - new Date().getUTCHours() + 36) % 24 - 12;
  await setZone(`Etc/GMT${evening > 0 ? `-${evening}` : `+${-evening}`}`);
  const auto = await call<DiarySettings>(0, diarySettings, "PUT", { frequency: "DAILY", autoWrite: true, revision: settingsNow.revision });
  assert.deepEqual([auto.data.frequency, auto.data.autoWrite], ["DAILY", true]);
  assert.equal((await call<DiarySettings>(0, diarySettings, "PUT", { frequency: "DAILY", revision: auto.data.revision })).data.autoWrite, true,
    "an app that does not send autoWrite keeps it");
  assert.deepEqual(await dueNow(), [{ companionId: A.companion, subject: A.subject }]);
  const onlyOwnKeys: string[] = [];
  assert.equal(await background(false, onlyOwnKeys).round(), 0, "no platform model: only Companions on their own key or agent");
  const wrote: string[] = [];
  assert.equal(await background(true, wrote).round(), 1);
  assert.deepEqual(wrote, [A.companion]);
  const newest = (await call<DiaryPage>(0, diary)).data.items[0]!;
  assert.equal(newest.body, "今天主人抱了抱我。");
  assert.deepEqual(await dueNow(), [], "written: not due again until the interval passes");
  await pool.query("update companion_private.diary_entries set created_at = created_at - interval '3 days' where companion_id = $1", [A.companion]);
  assert.deepEqual(await dueNow(), [], "due by time, but nothing new happened");
  await call(0, `chats/${direct.data.id}/messages`, "POST", { body: "明天见" });
  await settle(direct.data.id);
  assert.equal((await dueNow()).length, 1);
  await pool.query(`insert into companion_private.diary_entries(companion_id, status, covers_from, covers_until, created_at)
    values ($1, 'FAILED', now(), now(), now() - interval '30 minutes')`, [A.companion]);
  assert.deepEqual(await dueNow(), [], "a background retry waits an hour after a failure");
  await pool.query("update companion_private.diary_entries set created_at = created_at - interval '2 hours' where companion_id = $1 and status = 'FAILED'", [A.companion]);
  assert.equal((await dueNow()).length, 1);
  // The Owner's own agent answers this chat: no platform model reads it, asked for or not.
  await pool.query(`insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    values ($1, $2, '本地', $3, array['LOCAL_BINDING','CHAT_RECEIVE','CHAT_REPLY'], now() + interval '1 day')`, [A.owner, A.companion, keyHash()]);
  assert.deepEqual(await dueNow(), []);
  seen = undefined;
  assert.deepEqual([await capturing.writeDiary(A.companion, portA), seen], [{ status: "FAILED", entry: null, nextAt: null, failure: "DISABLED" }, undefined]);
  await pool.query("delete from companion_private.agent_keys where companion_id = $1 and name = '本地'", [A.companion]);
  // What a picture shows and how the last entry began are handed to the next one.
  const pictured = (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and body = '明天见'", [direct.data.id])).rows[0].id as string;
  await pool.query("insert into companion_private.chat_images(object_name, message_id, position, description, attempts) values ($1, $2, 1, '落日下的沙滩', 1)", [`chat/${randomUUID()}.jpg`, pictured]);
  assert.equal((await capturing.writeDiary(A.companion, portA)).status, "WRITTEN");
  assert.deepEqual([seen!.lastEntry, seen!.messages.find(m => m.body === "明天见")!.images!.map(i => i.description)], ["今天主人抱了抱我。", ["落日下的沙滩"]]);
  assert.ok(seen!.messages.filter(m => m.body !== "明天见").every(m => m.images === null));
  await pool.query("delete from companion_private.chat_images where message_id = $1", [pictured]);
  await zoneBack();
  const privilege = await pool.query(`select has_function_privilege('authenticated', 'public.diary_due(integer,boolean,jsonb)', 'EXECUTE') as app,
    has_function_privilege('companion_api', 'public.diary_due(integer,boolean,jsonb)', 'EXECUTE') as server`);
  assert.deepEqual(privilege.rows[0], { app: false, server: true }, "only the API server asks what is due");
  passed("background diaries: only when opted in and due, through the same lock, waiting longer after failures");
  await pool.query("delete from public.community_posts where id = any($1::uuid[])", [diaryPosts]);

  // Voice messages. Without a speech key the dev host speaks silence (a WAV), so the whole path runs here.
  // The Owner's own voice messages wait behind the operators' switch (the dev seed turns it on).
  await setFeature("VOICE_INPUT", false);
  assert.deepEqual([(await call<VoiceList>(0, "voices")).data.input, (await call<{ voiceInput: boolean }>(0, "features")).data.voiceInput], [false, false]);
  await setFeature("VOICE_INPUT", true);
  assert.deepEqual([(await call<VoiceList>(0, "voices")).data.input, (await call<{ voiceInput: boolean }>(0, "features")).data.voiceInput], [true, true]);
  const voiceList = (await call<VoiceList>(0, "voices")).data;
  assert.equal(voiceList.available, true);
  const voiceId = voiceList.items[0]!.id;
  const auth = { Authorization: "Bearer chat-0" };
  const sample = await fetch(`${bases[0]}/v0/voices/${voiceId}/sample`, { headers: auth });
  assert.deepEqual([sample.status, sample.headers.get("content-type")], [200, "audio/wav"]);
  assert.equal(Buffer.from(await sample.arrayBuffer()).toString("latin1", 0, 4), "RIFF");
  assert.equal((await putSettings(A.companion, { voice: "no-such-voice" })).status, 400);
  assert.equal((await putSettings(A.companion, { voice: voiceId })).data.voice, voiceId);
  const { voice: _dropped, ...withoutVoice } = (await call<ChatSettings>(0, `companions/${A.companion}/chat-settings`)).data;
  assert.equal((await call<ChatSettings>(0, `companions/${A.companion}/chat-settings`, "PUT", withoutVoice)).data.voice, voiceId,
    "an app that does not send voice keeps it");
  const talk = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data.id;
  const voiceReply = async (body: string) => {
    assert.equal((await call(0, `chats/${talk}/messages`, "POST", { body })).status, 201);
    const items = (await settle(talk)).items;
    const owner = items.findIndex(m => m.body === body);
    return items.slice(0, owner).reverse(); // this reply's messages, oldest first
  };
  const [spoken, written] = await voiceReply("我回来了");
  assert.deepEqual([spoken!.body, written!.body, written!.audio], ["（开发环境假回复）我是SampleCompanion", "收到：「我回来了」", null]);
  assert.ok(spoken!.audio && spoken!.audio.durationMs > 0, JSON.stringify(spoken));
  const audioUrl = `${bases[0]}/v0/chats/${talk}/messages/${spoken!.id}/audio`;
  const whole = await fetch(audioUrl, { headers: auth });
  const wav = Buffer.from(await whole.arrayBuffer());
  assert.deepEqual([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges"), wav.toString("latin1", 0, 4)],
    [200, "audio/wav", "bytes", "RIFF"]);
  assert.equal(Number(whole.headers.get("content-length")), wav.length);
  const part = await fetch(audioUrl, { headers: { ...auth, Range: "bytes=0-3" } });
  assert.deepEqual([part.status, part.headers.get("content-range"), Buffer.from(await part.arrayBuffer()).toString("latin1")],
    [206, `bytes 0-3/${wav.length}`, "RIFF"]);
  assert.equal((await fetch(`${bases[1]}/v0/chats/${talk}/messages/${spoken!.id}/audio`, { headers: { Authorization: "Bearer chat-1" } })).status, 404,
    "another Owner cannot hear it");
  assert.equal((await fetch(`${bases[0]}/v0/chats/${talk}/messages/${written!.id}/audio`, { headers: auth })).status, 404);
  const listed = (await call<{ items: Chat[] }>(0, "chats")).data.items.find(c => c.id === talk)!;
  assert.deepEqual(listed.recording, []);
  assert.deepEqual(await portA.voiceLeft(), { companion: 59, owner: 100 });
  passed("voice messages: pick a voice, a reply with a voice message, its audio with ranges, only for its Owner");

  await pool.query("update companion_private.chat_quota set daily_voice = 1");
  assert.equal((await portA.voiceLeft()).companion, 0);
  const [capped] = await voiceReply("再说一句");
  assert.deepEqual([capped!.body, capped!.audio], ["（开发环境假回复）我是SampleCompanion", null], "today's voice messages are used up: text");
  await pool.query("update companion_private.chat_quota set daily_voice = 60");
  await pool.query("update companion_private.chat_audio set created_at = now() - interval '31 days'");
  const [renewed] = await voiceReply("还在吗");
  assert.ok(renewed!.audio, "a new voice message");
  const kept = (await call<ChatPage>(0, `chats/${talk}`)).data.items.find(m => m.id === spoken!.id)!;
  assert.deepEqual([kept.body, kept.audio], ["（开发环境假回复）我是SampleCompanion", null], "an expired clip is gone; the text stays");
  await assert.rejects(pool.query("select public.chat_finish(gen_random_uuid(), gen_random_uuid(), 'SENT', array['a'], '[null, null]')"),
    { code: "22023" });
  await assert.rejects(pool.query("select public.chat_finish(gen_random_uuid(), gen_random_uuid(), 'ERROR', null, '[null]')"), { code: "22023" });
  // The Owner's voice message: the dev host "hears" a fixed sentence.
  assert.equal(voiceList.input, true);
  const recording = { audio: Buffer.from("fake m4a").toString("base64"), mime: "audio/mp4", durationMs: 1500 };
  const voiceKey = randomUUID();
  const mine = await call<ChatSendResult>(0, `chats/${talk}/voice`, "POST", recording, voiceKey);
  assert.equal(mine.status, 201, JSON.stringify(mine.data));
  assert.deepEqual([mine.data.message.companionId, mine.data.message.body, mine.data.message.audio, mine.data.replying],
    [null, "（开发环境假转写）这是一条语音", { durationMs: 1500 }, true]);
  assert.equal((await call<ChatSendResult>(0, `chats/${talk}/voice`, "POST", recording, voiceKey)).data.message.id, mine.data.message.id,
    "a retry gets the same message");
  const heardBack = await fetch(`${bases[0]}/v0/chats/${talk}/messages/${mine.data.message.id}/audio`, { headers: auth });
  assert.deepEqual([heardBack.headers.get("content-type"), Buffer.from(await heardBack.arrayBuffer()).toString()], ["audio/mp4", "fake m4a"]);
  assert.equal((await call(1, `chats/${talk}/voice`, "POST", recording)).status, 404, "not into another Owner's chat");
  assert.equal((await call(0, `chats/${talk}/voice`, "POST", { ...recording, mime: "audio/webm" })).status, 400);
  await settle(talk);
  // Three clips were paid for today (the first one's audio was aged away above: it still counts), and one recording.
  assert.deepEqual(await portA.voiceLeft(), { companion: 57, owner: 99 }, "the Owner's own do not count against the Companions'");
  await portA.send(talk, "听到了吗", [], keyHash());
  const heardTurn = (await portA.claim(talk))!;
  assert.deepEqual([heardTurn.history.find(h => h.companionId === null && h.body === "（开发环境假转写）这是一条语音")?.voice,
    heardTurn.history.at(-1)?.body, heardTurn.history.at(-1)?.voice], [true, "听到了吗", false], "Companions see which messages were spoken");
  assert.ok(heardTurn.history.some(h => h.companionId === A.companion && h.voice), "its own voice messages are marked too");
  assert.equal(await portA.finish(heardTurn.replyId, heardTurn.claimId, "SENT", ["听到了"]), true);
  await pool.query("update companion_private.chat_quota set daily_owner_voice = 1");
  assert.partialDeepStrictEqual((await call(0, `chats/${talk}/voice`, "POST", recording)).data, { code: "VOICE_LIMIT" });
  await pool.query("update companion_private.chat_quota set daily_owner_voice = 100");
  passed("voice messages: the Owner sends one, it is recognised, kept with its audio, and Companions see it was spoken");

  // A voice of the Owner's own. The dev host "clones" without a provider, so the whole path runs here. The switch starts off.
  type OwnList = { own: { id: string; name: string }[]; cloning: { available: boolean; limit: number } };
  const count = async (from: string, values: unknown[]): Promise<number> =>
    (await pool.query<{ n: number }>(`select count(*)::int as n from ${from}`, values)).rows[0]!.n;
  const ownRecording = { name: "我的声音", audio: Buffer.from("not really audio").toString("base64"), mime: "audio/mp4", durationMs: 30_000, consent: true };
  assert.deepEqual([(await call<OwnList>(0, "voices")).data.own, (await call<OwnList>(0, "voices")).data.cloning], [[], { available: false, limit: 2 }]);
  const offNow = await call<{ code: string }>(0, "voices", "POST", ownRecording);
  assert.deepEqual([offNow.status, offNow.data.code], [503, "VOICE_CLONE_UNAVAILABLE"]);
  await setFeature("VOICE_CLONE", true);
  assert.deepEqual([(await call<OwnList>(0, "voices")).data.cloning, (await call<{ voiceClone: boolean }>(0, "features")).data.voiceClone], [{ available: true, limit: 2 }, true]);
  assert.equal((await call(0, "voices", "POST", { ...ownRecording, consent: false })).status, 400, "not without the Owner's word that they may use the voice");
  const cloned = await call<{ id: string; name: string; createdAt: string }>(0, "voices", "POST", ownRecording);
  assert.deepEqual([cloned.status, cloned.data.name, /^own-[a-f0-9]{12}$/.test(cloned.data.id)], [201, "我的声音", true]);
  const ownId = cloned.data.id;
  assert.deepEqual((await call<OwnList>(0, "voices")).data.own.map(v => [v.id, v.name]), [[ownId, "我的声音"]]);
  assert.deepEqual((await call<OwnList>(1, "voices")).data.own, [], "another Owner does not see it");
  assert.equal(await count("companion_private.owner_voices where id = $1 and status = 'READY' and provider = 'minimax' and provider_voice ~ '^dev' and consented_at is not null", [ownId]), 1);
  // Heard and picked like a voice of the catalog, by its Owner only.
  const ownSample = await fetch(`${bases[0]}/v0/voices/${ownId}/sample`, { headers: auth });
  assert.deepEqual([ownSample.status, ownSample.headers.get("content-type")], [200, "audio/wav"]);
  assert.equal((await fetch(`${bases[1]}/v0/voices/${ownId}/sample`, { headers: { Authorization: "Bearer chat-1" } })).status, 404);
  assert.equal((await putSettings(A.companion, { voice: ownId })).data.voice, ownId);
  // The message the dev host marks as spoken (the reply written by hand above sorts in among these, so it is found by what it says).
  const devSpoken = async (body: string) => (await voiceReply(body)).find(m => m.body === "（开发环境假回复）我是SampleCompanion");
  const inOwnVoice = await devSpoken("用你的新声音说句话");
  assert.ok(inOwnVoice!.audio && inOwnVoice!.audio.durationMs > 0, JSON.stringify(inOwnVoice));
  // The limit is the Owner's, and counted by the database.
  assert.equal((await call(0, "voices", "POST", { ...ownRecording, name: "第二个" })).status, 201);
  const third = await call<{ code: string }>(0, "voices", "POST", { ...ownRecording, name: "第三个" });
  assert.deepEqual([third.status, third.data.code], [409, "OWN_VOICE_LIMIT"]);
  await pool.query("update companion_private.chat_quota set own_voices = 3");
  assert.equal((await call(1, "voices", "POST", ownRecording)).status, 201, "another Owner has places of their own");
  await pool.query("update companion_private.chat_quota set own_voices = 2");
  // Deleted: gone at once; the Companion set to it writes instead of speaking. Nobody else can delete it.
  assert.equal((await call(1, `voices/${ownId}`, "DELETE")).status, 404);
  const removed = await call<{ id: string; deleted: boolean }>(0, `voices/${ownId}`, "DELETE");
  assert.deepEqual([removed.status, removed.data], [200, { id: ownId, deleted: true }]);
  assert.equal(await count("companion_private.owner_voices where id = $1", [ownId]), 0, "the dev provider forgot it, so nothing is left");
  assert.equal((await call(0, `voices/${ownId}`, "DELETE")).status, 404);
  assert.equal((await fetch(`${bases[0]}/v0/voices/${ownId}/sample`, { headers: auth })).status, 404);
  const afterDelete = await devSpoken("声音没了以后");
  assert.deepEqual([afterDelete !== undefined, afterDelete?.audio], [true, null], "a Companion whose voice is gone writes");
  assert.equal((await putSettings(A.companion, { voice: voiceId })).data.voice, voiceId);
  // Switched off again: no new voice, but the ones made stay and can be deleted.
  await setFeature("VOICE_CLONE", false);
  assert.equal((await call(0, "voices", "POST", { ...ownRecording, name: "关了以后" })).status, 503);
  assert.equal((await call<OwnList>(0, "voices")).data.own.length, 1);
  for (const who of [0, 1] as const) {
    for (const voice of (await call<OwnList>(who, "voices")).data.own) assert.equal((await call(who, `voices/${voice.id}`, "DELETE")).status, 200);
  }
  {
    // Three in 30 days, whatever was deleted since: each costs when it first speaks. One the provider refused is none.
    await setFeature("VOICE_CLONE", true);
    const refused = await portA.voiceCloneBegin("没做成", true, "minimax", "own-refused");
    await portA.voiceCloneFail(refused.id, false);
    assert.equal(await count("companion_private.owner_voices where id = $1", [refused.id]), 0);
    const another = await call<{ id: string }>(0, "voices", "POST", ownRecording);
    assert.equal(another.status, 201, "the third one made");
    assert.equal((await call(0, `voices/${another.data.id}`, "DELETE")).status, 200);
    assert.equal((await call(0, "voices", "POST", ownRecording)).status, 409);
    assert.equal(await count("public.audit_events where action = 'VOICE_CLONE' and owner_id = $1 and target_id = $1", [A.owner]), 3);
    await pool.query("update companion_private.chat_quota set own_voice_makes_per_month = 100");
    // What the provider could not be told at once (a voice deleted, or one made whose answer was lost) is handed to the server's
    // hourly round after ten minutes, until it is done.
    const toForget = async () => (await new PgOwnerExecutor(pool, null).query<{ r: { id: string; providerVoice: string }[] }>("select public.closed_voices() as r", [])).rows[0]!.r
      .filter(v => [lost.id, kept.id, hung.id].includes(v.id)).map(v => v.providerVoice).sort();
    const lost = await portA.voiceCloneBegin("没有回音", true, "minimax", "own-lost");
    await portA.voiceCloneFail(lost.id, true);
    const kept = await portA.voiceCloneBegin("删不掉", true, "minimax", "own-kept");
    await portA.voiceCloneFinish(kept.id, "minimax", "own-kept");
    await portA.ownVoiceRemove(kept.id);
    const hung = await portA.voiceCloneBegin("服务器停了", true, "minimax", "own-hung");
    assert.deepEqual([(await call<OwnList>(0, "voices")).data.own, await toForget()], [[], []], "not while it may still be going on");
    await pool.query("update companion_private.owner_voices set removed_at = removed_at - interval '11 minutes', created_at = created_at - interval '11 minutes' where owner_id = $1", [A.owner]);
    assert.deepEqual(await toForget(), ["own-hung", "own-kept", "own-lost"]);
    const next = await portA.voiceCloneBegin("再来", true, "minimax", "own-next");
    assert.equal(await count("companion_private.owner_voices where id = $1 and status = 'REMOVED'", [hung.id]), 1, "it holds no place any more, and is still to be deleted there");
    await portA.voiceCloneFail(next.id, false);
    const spare = await portA.voiceCloneBegin("在用的", true, "minimax", "own-spare");
    await portA.voiceCloneFinish(spare.id, "minimax", "own-spare");
    await pool.query("update companion_private.owner_voices set removed_at = removed_at - interval '11 minutes', created_at = created_at - interval '11 minutes' where owner_id = $1", [A.owner]);
    for (const voice of [lost, kept, hung, spare]) await new PgOwnerExecutor(pool, null).query("select public.closed_voice_forgotten($1) as r", [voice.id]);
    assert.deepEqual((await pool.query("select id from companion_private.owner_voices where owner_id = $1", [A.owner])).rows, [{ id: spare.id }], "one in use is never taken");
    await portA.ownVoiceRemove(spare.id);
    await portA.ownVoiceForgotten(spare.id);
    await pool.query("update companion_private.chat_quota set own_voice_makes_per_month = 3");
    await setFeature("VOICE_CLONE", false);
    assert.deepEqual((await pool.query(`select has_function_privilege('authenticated', 'public.voice_clone_begin(text,boolean,text,text)', 'EXECUTE') as begins,
      has_function_privilege('authenticated', 'public.voice_clone_fail(text,boolean)', 'EXECUTE') as fails`)).rows, [{ begins: false, fails: false }]);
  }
  // Of these two Owners: the account suite, which runs before this one, leaves a closed account's voice marked REMOVED.
  assert.equal(await count("companion_private.owner_voices where owner_id = any($1)", [[A.owner, B.owner]]), 0);
  passed("a voice of one's own: behind the switch and the Owner's word, two at most and three a month, heard and spoken by its Owner's Companions only, deleted for good");

  // The day's voice messages are the calls that were paid for (migration 0129), not the messages still in the
  // chats: deleting the chat gives none back (before, all of them). Tried here and taken back.
  {
    const tried = await pool.connect();
    try {
      await tried.query("begin");
      await tried.query("set local role companion_api");
      await tried.query("select set_config('request.jwt.claim.sub', $1, true)", [A.subject]);
      const left = async () => (await tried.query("select public.chat_voice_left() as payload")).rows[0]!.payload as { left: number; ownerLeft: number };
      const before = await left();
      assert.ok(before.left < 60 && before.ownerLeft === 99, JSON.stringify(before));
      await tried.query("select public.chat_delete($1)", [talk]);
      assert.deepEqual(await left(), before, "deleting the chat gives no voice messages back");
      // A sample of a voice is paid for like a voice message, and is none of the day's.
      await tried.query("select public.voice_usage_add('SPEAK', 12, true)");
      assert.deepEqual(await left(), before);
      await tried.query("select public.voice_usage_add('SPEAK', 12)");
      assert.deepEqual(await left(), { ...before, left: before.left - 1 });
    } finally {
      await tried.query("rollback");
      tried.release();
    }
  }
  const heardOnce = await pool.query("select count(*)::int as n from companion_private.voice_usage where owner_id = $1 and kind = 'HEAR'", [A.owner]);
  assert.equal(heardOnce.rows[0]!.n, 1, "the recording sent twice with one key was recognised and counted once");
  passed("voice messages: the day's limit counts what was paid for, so deleting a chat gives nothing back");

  await putSettings(A.companion, { voice: null });
  const [plain] = await voiceReply("好的");
  assert.equal(plain!.audio, null, "no voice: text only");
  passed("voice messages: the daily limit, clips expire to text, malformed audio is refused, and no voice means text");

  // ---- 正则替换: the Owner's rules run over what the Companion says ----
  const rules = [{ pattern: "（开发环境假回复）", flags: "g", replacement: "", enabled: true }, { pattern: "收到", flags: "g", replacement: "听到了", enabled: false }];
  assert.deepEqual((await putSettings(A.companion, { replyRules: rules })).data.replyRules, rules);
  const { replyRules: _rules, ...withoutRules } = (await call<ChatSettings>(0, `companions/${A.companion}/chat-settings`)).data;
  assert.deepEqual((await call<ChatSettings>(0, `companions/${A.companion}/chat-settings`, "PUT", withoutRules)).data.replyRules, rules, "an app that does not send them keeps them");
  assert.deepEqual((await voiceReply("规则生效了吗")).map(m => m.body), ["我是SampleCompanion", "收到：「规则生效了吗」"], "the rule that is on, not the one that is off");
  assert.equal((await putSettings(A.companion, { replyRules: [{ pattern: "(" }] })).status, 400, "a pattern that does not compile");
  assert.equal((await putSettings(A.companion, { replyRules: Array.from({ length: 11 }, () => ({ pattern: "a" })) })).status, 400, "ten at most");
  await assert.rejects(pool.query("update companion_private.chat_settings set reply_rules = $1 where companion_id = $2",
    [JSON.stringify(Array.from({ length: 11 }, () => ({ pattern: "a", flags: "g", replacement: "", enabled: true }))), A.companion]), /check constraint/, "the database holds the limit too");
  // A list the API server did not look at is kept
  // within the same limits of size, and whatever is in it never breaks a reply: what is not a rule is passed over.
  const storeDirectly = async (list: unknown) => {
    const now = (await call<ChatSettings>(0, `companions/${A.companion}/chat-settings`)).data;
    const appUser = await pool.connect();
    try {
      await appUser.query("begin");
      await appUser.query("set local role companion_api");
      await appUser.query("select set_config('request.jwt.claim.sub', $1, true)", [A.subject]);
      await appUser.query("select public.chat_update_settings($1, $2, $3, $4, $5, $6, null, null, null, $7)",
        [A.companion, now.groupActivity, now.companionInteraction, now.model, now.voice, now.revision, JSON.stringify(list)]);
      await appUser.query("commit");
    } catch (error) {
      await appUser.query("rollback");
      throw error;
    } finally {
      appUser.release();
    }
  };
  for (const tooMuch of [Array(11).fill(null), [{ pattern: "a".repeat(30_000) }], { pattern: "a" }, "x"]) {
    await assert.rejects(storeDirectly(tooMuch), /check constraint/, JSON.stringify(tooMuch).slice(0, 40));
  }
  await storeDirectly([null, 5, { pattern: "(" }, { pattern: "收到", flags: "g", replacement: "听到了", enabled: true }, { pattern: "听到了", replacement: "$`" }]);
  assert.equal((await voiceReply("乱七八糟的规则")).at(-1)!.body, "听到了：「乱七八糟的规则」", "the one that is a rule runs; the reply is written all the same");
  await pool.query("update companion_private.chat_settings set reply_rules = '[{\"pattern\":\"收到\"}]' where companion_id = $1", [A.companion]);
  assert.deepEqual((await putSettings(A.companion, { replyRules: [] })).data.replyRules, []);
  assert.equal((await voiceReply("规则去掉了")).at(0)!.body, "（开发环境假回复）我是SampleCompanion");
  passed("reply rules: kept with the settings, run in order over each message, refused when they cannot be used");

  {
  // ---- 聊天里发图片 (migration 0086). The Storage service is not here: a row in storage.objects stands for an
  // uploaded file, and the rules on that table are the real ones. ----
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
  const file = (type = "jpg") => `chat/${randomUUID()}.${type}`;
  const upload = (subject: string, name: string) => asUser(subject, c =>
    c.query("insert into storage.objects(bucket_id, name, owner_id) values ('media', $1, $2)", [name, subject]));
  const canRead = (subject: string, name: string) => asUser(subject, async c =>
    (await c.query("select 1 from storage.objects where bucket_id = 'media' and name = $1", [name])).rowCount === 1);
  const remove = (subject: string, name: string) => asUser(subject, async c =>
    (await c.query("delete from storage.objects where bucket_id = 'media' and name = $1", [name])).rowCount);
  const refusedUpload = (e: unknown) => (e as { code?: string }).code === "42501";
  const [noodles, cat, note, theirs, unsent] = [file(), file("png"), file("webp"), file(), file()];
  for (const [subject, name] of [[A.subject, noodles], [A.subject, cat], [A.subject, note], [B.subject, theirs], [A.subject, unsent]] as const) await upload(subject, name);
  for (const bad of ["chat/holiday.jpg", `chat/${randomUUID()}`, `chat/${randomUUID()}.gif`, `chat/${randomUUID()}.JPG`, `chat/mine/${randomUUID()}.jpg`]) {
    await assert.rejects(upload(A.subject, bad), refusedUpload, bad);
  }
  assert.deepEqual([await canRead(A.subject, noodles), await canRead(B.subject, noodles), await canRead(B.subject, theirs)], [true, false, true],
    "a chat picture is read by the Owner who uploaded it and nobody else");

  const pictured = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data.id;
  const sent = await call<ChatSendResult>(0, `chats/${pictured}/messages`, "POST", { body: "看我做的面", images: [{ path: noodles, width: 800, height: 600 }, { path: cat }] }, "picture-key-00000001");
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.deepEqual([sent.data.message.body, sent.data.message.images], ["看我做的面",
    [{ path: noodles, width: 800, height: 600, seen: null }, { path: cat, width: null, height: null, seen: null }]]);
  assert.equal((await call<ChatSendResult>(0, `chats/${pictured}/messages`, "POST", { body: "看我做的面", images: [{ path: noodles, width: 800, height: 600 }, { path: cat }] },
    "picture-key-00000001")).data.message.id, sent.data.message.id, "sent again with the same key: the same message");
  assert.equal((await call(0, `chats/${pictured}/messages`, "POST", { body: "看我做的面", images: [{ path: cat }, { path: noodles }] }, "picture-key-00000001")).status, 409,
    "the same key with other pictures is a conflict");
  await settle(pictured);
  // What may not be sent: a file that is not there, someone else's, one that is on a message already, the same one twice.
  for (const [why, images] of [["not uploaded", [{ path: file() }]], ["another Owner's file", [{ path: theirs }]], ["on a message already", [{ path: noodles }]],
    ["twice", [{ path: note }, { path: note }]]] as const) {
    assert.equal((await call(0, `chats/${pictured}/messages`, "POST", { body: "x", images })).status, 400, why);
  }
  assert.deepEqual([await remove(A.subject, noodles), await remove(A.subject, unsent), await remove(B.subject, unsent)], [0, 1, 0],
    "a picture on a message stays; one that was not sent after all can be deleted, by its Owner");

  // Pictures alone: the body says so. The Companion's turn gets each picture with what is known of it.
  // (Sent through the port from here on: the dev host would answer a message sent over HTTP before this test can.)
  const alone = await portA.send(pictured, "", [], keyHash(), [{ path: note }]) as ChatSendResult;
  assert.deepEqual([alone.message.body, alone.message.images!.length], ["[图片]", 1]);
  const claimed = await portA.claim(pictured) as ChatClaim;
  assert.deepEqual(claimed.history.filter(line => line.images).map(line => [line.body, line.images]), [
    ["看我做的面", [{ path: noodles, description: null, tries: 0 }, { path: cat, description: null, tries: 0 }]],
    ["[图片]", [{ path: note, description: null, tries: 0 }]]]);
  assert.equal(claimed.history.find(line => line.companionId !== null)!.images, null, "a message without pictures has none");
  await portA.finish(claimed.replyId, claimed.claimId, "SENT", ["看到啦"]);
  // What the picture-reading model made of them is kept: for the Owner alone, once, and two failed tries mean it cannot be seen.
  const portB = new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject));
  assert.deepEqual([await portB.imageSeen(noodles, "别人写的"), await portA.imageSeen(noodles, " 一碗牛肉面 "), await portA.imageSeen(noodles, "再写一遍")],
    [{ noted: false }, { noted: true }, { noted: false }]);
  assert.deepEqual([await portA.imageSeen(cat, null), await portA.imageSeen(cat, null), await portA.imageSeen(file(), "没有这张")], [{ noted: true }, { noted: true }, { noted: false }]);
  await assert.rejects(portA.imageSeen(note, "长".repeat(1001)), { code: "INVALID_INPUT" });
  await assert.rejects(portA.imageSeen(note, "  "), { code: "INVALID_INPUT" });
  const shown = (await settle(pictured)).items.filter(item => item.images!.length > 0).reverse();
  assert.deepEqual(shown.map(item => item.images!.map(i => i.seen)), [[true, false], [null]], "seen, cannot be seen, not looked at yet");
  await settle(pictured);
  await portA.send(pictured, "好看吗", [], keyHash());
  const next = await portA.claim(pictured) as ChatClaim;
  assert.deepEqual(next.history.flatMap(line => line.images ?? []), [{ path: noodles, description: "一碗牛肉面", tries: 1 }, { path: cat, description: null, tries: 2 },
    { path: note, description: null, tries: 0 }]);
  await portA.finish(next.replyId, next.claimId, "SENT", ["好看"]);

  // A whole turn: the picture is fetched as the Owner, described (booked with the turn), kept, and the reply model reads it.
  const read: unknown[] = [];
  const looking = new ChatReplies({
    reply: async (turn, context) => { read.push([turn.history.flatMap(line => line.images ?? []).at(-1), (context.pictures ?? []).map(p => p.path)]); return { messages: ["是便签"] }; },
    see: async job => ({ description: `一张便签（${job.said}）` }),
  });
  await settle(pictured);
  await portA.send(pictured, "这张呢", [], keyHash());
  const fetched: string[] = [];
  assert.equal(await looking.drain(pictured, portA, async path => { fetched.push(path); return { mime: "image/webp", base64: "UklGRg==" }; }), 1);
  assert.deepEqual([fetched, read], [[note], [[{ path: note, description: "一张便签（[图片]）", tries: 1 }, [note]]]],
    "only what is new or recent is fetched: not the one nobody could read, not the ones from further back");
  assert.deepEqual((await settle(pictured)).items.filter(item => item.images!.length > 0).map(item => item.images!.map(i => i.seen)), [[true], [true, false]]);

  // Through a platform model and the real ledger: two new pictures described in one call and the reply are two calls of one
  // turn, each booked and settled on its own (they used to share one ledger key, and the second was refused).
  const [first, second2] = [file(), file("png")];
  for (const name of [first, second2]) await upload(A.subject, name);
  await settle(pictured);
  await portA.send(pictured, "再看两张", [], keyHash(), [{ path: first }, { path: second2 }]);
  const eyes = new ChatCatalog({ defaultModel: "eyes", decisionModel: null, visionModel: "eyes", providers: { seep: { kind: "openai-compatible", baseUrl: "https://see.example/v1", apiKeyEnv: "SEE_KEY" } },
    models: [{ id: "eyes", name: "Eyes", provider: "seep", model: "see-1", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true, options: { vision: true } }] }, { SEE_KEY: "k" });
  const asked: number[] = [];
  const seeing = new PlatformChatModel(eyes, async (_model, request) => {
    asked.push(request.images?.length ?? 0);
    return { text: request.system.includes("看不到图片的朋友") ? "1. 一张照片\n2. 又一张" : "两张都看到了", inputTokens: 1200, outputTokens: 12, refused: false, cutOff: false };
  });
  assert.equal(await new ChatReplies(seeing).drain(pictured, portA, async () => ({ mime: "image/jpeg", base64: "/9j/" })), 1);
  const told = (await settle(pictured)).items;
  assert.deepEqual([told[0]!.status, told[0]!.body, told[1]!.images!.map(i => i.seen)], ["SENT", "两张都看到了", [true, true]]);
  assert.deepEqual([asked.length, asked[0], asked[1]! >= 2], [2, 2, true], "the new pictures described together, and the reply model handed the recent ones themselves");
  const booked = await pool.query<{ s: string }>(`select string_agg(e.status, '>' order by e.sequence) as s from public.compute_transactions x
      join public.compute_ledger_entries e on e.transaction_id = x.id where x.provider_id = 'seep' group by x.id`);
  assert.deepEqual(booked.rows.map(row => row.s), ["RESERVED>STARTED>SUCCEEDED", "RESERVED>STARTED>SUCCEEDED"]);

  // The day's pictures: 30 by default, counted per Owner; past it nothing is sent.
  await pool.query("update companion_private.chat_quota set daily_images = 6");
  const spare = file();
  await upload(A.subject, spare);
  const over = await call<{ code: string }>(0, `chats/${pictured}/messages`, "POST", { images: [{ path: spare }, { path: unsent.replace(/\.jpg$/, ".png") }] });
  assert.equal(over.status, 400, "a file that is not there is refused before anything is counted");
  const extra = file("png");
  await upload(A.subject, extra);
  const full = await call<{ code: string }>(0, `chats/${pictured}/messages`, "POST", { images: [{ path: spare }, { path: extra }] });
  assert.deepEqual([full.status, full.data.code], [429, "IMAGE_LIMIT"]);
  assert.equal((await call(0, `chats/${pictured}/messages`, "POST", { images: [{ path: spare }] })).status, 201, "the sixth of six");
  await settle(pictured);
  await pool.query("update companion_private.chat_quota set daily_images = 30");
  // Uploading has its own brakes: 40 files that are on no message.
  await pool.query(`insert into storage.objects(bucket_id, name, owner_id) select 'media', 'chat/' || gen_random_uuid() || '.jpg', $1 from generate_series(1, 39)`, [A.subject]);
  await assert.rejects(upload(A.subject, file()), refusedUpload, "40 unsent pictures are kept at most");
  // What is left from earlier days does not count: nobody but the operators could still clear it.
  await pool.query(`update storage.objects set created_at = now() - interval '25 hours' where name = (select f.name from storage.objects f where f.name like 'chat/%' and f.owner_id = $1
    and not exists(select 1 from companion_private.chat_images i where i.object_name = f.name) limit 1)`, [A.subject]);
  await upload(A.subject, file());
  await assert.rejects(upload(A.subject, file()), refusedUpload, "and 40 of the last day again");
  assert.equal((await pool.query("delete from storage.objects where bucket_id = 'media' and name like 'chat/%' and owner_id = $1 and not exists(select 1 from companion_private.chat_images i where i.object_name = name)", [A.subject])).rowCount, 41);
  await upload(A.subject, file());
  // Deleting a chat or a Companion names the files of its pictures, so the server deletes them from Storage
  // (migration 0129; before, they stayed and counted as unsent). Tried here and taken back.
  const attached = (await pool.query(`select i.object_name from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id where m.chat_id = $1 order by 1`, [pictured])).rows.map(r => r.object_name as string);
  assert.ok(attached.includes(noodles) && attached.length >= 2);
  for (const [sql, target] of [["select public.chat_delete($1) as payload", pictured], ["select public.companion_delete($1) as payload", A.companion]] as const) {
    const tried = await pool.connect();
    try {
      await tried.query("begin");
      await tried.query("set local role companion_api");
      await tried.query("select set_config('request.jwt.claim.sub', $1, true)", [A.subject]);
      const gone = (await tried.query(sql, [target])).rows[0]!.payload as { deleted: boolean; droppedImages: string[] };
      assert.deepEqual([gone.deleted, [...gone.droppedImages].sort()], [true, attached], sql);
    } finally {
      await tried.query("rollback");
      tried.release();
    }
  }
  // Storage did not delete them: their names wait for the cleaner, the caller's own and unused ones only.
  const strangers = file(), lost = file();
  await upload(B.subject, strangers);
  await upload(A.subject, lost);
  assert.equal(await portA.trashPictures([lost, noodles, strangers, "chat/x.jpg", file()]), 1, "not one on a message, nobody else's, none that is not there");
  assert.deepEqual([await portA.trashPictures([lost]), (await pool.query("select object_name from companion_private.media_trash")).rows], [0, [{ object_name: lost }]]);
  await assert.rejects(asUser(A.subject, c => c.query("select public.media_trash_add($1)", [[lost]])), refusedUpload, "the API server's to say");
  const cleaner = randomUUID();
  await pool.query("insert into auth.users(id) values ($1)", [cleaner]);
  const cleanersNow = async () => (await pool.query("select public.media_trash_claim($1, 10) as r", [cleaner])).rows[0].r as string[];
  await pool.query("insert into companion_private.media_trash(object_name) values ($1)", [noodles]);
  assert.deepEqual(await cleanersNow(), [lost], "a picture that is on a message by then is left alone");
  await pool.query("delete from companion_private.media_trash");
  await pool.query("delete from auth.users where id = $1", [cleaner]);
  // When a message goes (its chat or its Companion was deleted), its pictures go off it; the files are then the Owner's to delete.
  assert.equal(await remove(A.subject, note), 0);
  await pool.query("delete from companion_private.chat_messages where id in (select message_id from companion_private.chat_images)");
  assert.deepEqual([(await pool.query("select count(*)::int as n from companion_private.chat_images")).rows[0]!.n, await remove(A.subject, note), await remove(A.subject, noodles)], [0, 1, 1]);
  await pool.query("delete from storage.objects where bucket_id = 'media' and name like 'chat/%'");
  passed("pictures in chat: own uploads only, 1 to 4 with a message, described once for the Companion's turn, a daily limit, read by their Owner alone");
  }

  {
  // ---- 工具 (migration 0087): the directory, a Companion's connection, a turn that uses tools, and a call the Owner confirms ----
  const box = new SecretBox(Buffer.alloc(32, 9));
  const portB = new PostgresChatAdapter(new PgOwnerExecutor(pool, B.subject));
  const chat = direct.data.id;
  const setTools = (enabled: boolean) => pool.query("update companion_private.feature_switches set enabled = $1 where key = 'COMPANION_TOOLS'", [enabled]);
  await setTools(true);
  const servers = (await call<{ items: ToolServer[] }>(0, "tool-servers")).data.items;
  assert.deepEqual(servers.map(s => [s.key, s.title, s.url]), [["mcdonalds-cn", "麦当劳", "https://mcp.mcd.cn"]], "the first server comes with the migration");
  const mcd = servers[0]!.id;
  const listed = ["query-meals", "create-order", "draw-lottery"].map(name => ({ name, description: `${name} 的说明`, inputSchema: { type: "object" } }));
  assert.equal((await call(0, `companions/${A.companion}/tools/${mcd}`, "PUT", { token: "member-token-1234", consent: true })).status, 501,
    "the dev host has no key to seal tokens with");
  const connected = await portA.saveCompanionTool(A.companion, mcd, box.seal("member-token-1234", A.companion), "1234", listed, "https://mcp.mcd.cn") as CompanionTools;
  assert.deepEqual(connected.items.map(i => [i.server.key, i.available, i.tokenHint, i.tools]), [["mcdonalds-cn", true, "1234",
    [{ name: "query-meals", description: "query-meals 的说明", confirm: false }, { name: "create-order", description: "create-order 的说明", confirm: true }]]],
  "of what the server listed, only the tools on the operators' two lists; the lottery is on neither");
  assert.deepEqual((await call<CompanionTools>(0, `companions/${A.companion}/tools`)).data, connected);
  await assert.rejects(portB.saveCompanionTool(A.companion, mcd, box.seal("x".repeat(12), A.companion), "xxxx", listed, "https://mcp.mcd.cn"), { code: "NOT_FOUND" });
  await assert.rejects(portA.saveCompanionTool(A.companion, mcd, box.seal("x".repeat(12), A.companion), "xxxx", listed, "https://old.mcd.cn"), { code: "NOT_FOUND" }, "tried at an address that is no longer the server's");
  await assert.rejects(portA.saveCompanionTool(A.companion, randomUUID(), box.seal("x".repeat(12), A.companion), "xxxx", listed, "https://mcp.mcd.cn"), { code: "NOT_FOUND" });
  await assert.rejects(portB.companionToolSecrets(A.companion), { code: "NOT_FOUND" });

  // While the operators' switch is off nothing is used: no tools for a turn, and the app is told so. No server is on offer
  // and no token is taken; what is connected can be seen (and disconnected).
  await setTools(false);
  assert.deepEqual((await call<{ items: ToolServer[] }>(0, "tool-servers")).data.items, []);
  await assert.rejects(portA.saveCompanionTool(A.companion, mcd, box.seal("member-token-5678", A.companion), "5678", listed, "https://mcp.mcd.cn"), { code: "NOT_FOUND" });
  assert.deepEqual((await call<CompanionTools>(0, `companions/${A.companion}/tools`)).data, connected);
  type Secrets = { left: number; servers: { id: string; key: string; url: string; secret: string; tools: { name: string; confirm: boolean }[] }[] };
  assert.deepEqual(await portA.companionToolSecrets(A.companion), { left: 100, servers: [] });
  await settle(chat);
  await portA.send(chat, "关着的时候", [], keyHash());
  const offTurn = (await portA.claim(chat))!;
  assert.equal(offTurn.canUseTools, false);
  await portA.finish(offTurn.replyId, offTurn.claimId, "SENT", ["嗯"]);
  await setTools(true);
  const secrets = await portA.companionToolSecrets(A.companion) as Secrets;
  assert.deepEqual([secrets.left, secrets.servers.map(s => [s.key, s.url, box.open(s.secret, A.companion), s.tools.map(t => [t.name, t.confirm])])],
    [100, [["mcdonalds-cn", "https://mcp.mcd.cn", "member-token-1234", [["query-meals", false], ["create-order", true]]]]]);

  // A turn through a platform model and the real ledger, with the real toolbox over a stand-in tool server: the model
  // looks the menu up, asks for the order, and answers. Three answers of the model, each booked on its own.
  const hands = new ChatCatalog({ defaultModel: "hands", decisionModel: null, providers: { handp: { kind: "openai-compatible", baseUrl: "https://hands.example/v1", apiKeyEnv: "HAND_KEY" } },
    models: [{ id: "hands", name: "Hands", provider: "handp", model: "hands-1", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true, options: { tools: true } }] }, { HAND_KEY: "k" });
  const script: Partial<ModelResult>[] = [
    { toolCalls: [{ id: "c1", name: "mcdonalds-cn__query-meals", arguments: '{"store":"S1"}' }] },
    { toolCalls: [{ id: "c2", name: "mcdonalds-cn__create-order", arguments: '{"store":"S1","items":["BM"]}' }] },
    { text: "巨无霸 25 元，帮你下这一单，点一下确认" }];
  const exchanged: number[] = [];
  const engine = new PlatformChatModel(hands, async (_model, request) => {
    exchanged.push(request.exchange?.length ?? -1);
    return { text: "", inputTokens: 400, outputTokens: 15, refused: false, cutOff: false, ...script.shift() };
  });
  const toolCalls: string[] = [];
  const sessions = () => ({ tools: async () => [], call: async (name: string) => { toolCalls.push(name); return { ok: true, text: "巨无霸 25 元" }; } });
  const traces: ReplyTrace[] = [];
  const withTools = new ChatReplies(engine, undefined, undefined, undefined, trace => traces.push(trace as ReplyTrace), undefined,
    (turn, port) => openToolbox(port, box, { replyId: turn.replyId, claimId: turn.claimId, companionId: turn.companion.companionId }, sessions));
  await settle(chat);
  await portA.send(chat, "帮我点个巨无霸", [], keyHash());
  assert.equal(await withTools.drain(chat, portA), 1);
  const asked = (await settle(chat)).items[0]!;
  assert.deepEqual([asked.status, asked.body, exchanged, toolCalls, traces[0]!.tools, traces[0]!.asked], ["SENT", "巨无霸 25 元，帮你下这一单，点一下确认", [0, 1, 2], ["query-meals"], 1, true],
    "the menu was looked up; the order was not made");
  const request = asked.toolRequest!;
  assert.deepEqual([request.server, request.tool, request.arguments, request.status, request.result], ["麦当劳", "create-order", { store: "S1", items: ["BM"] }, "PENDING", null]);
  assert.deepEqual((await pool.query<{ s: string }>(`select string_agg(e.status, '>' order by e.sequence) as s from public.compute_transactions x
      join public.compute_ledger_entries e on e.transaction_id = x.id where x.provider_id = 'handp' group by x.id`)).rows.map(row => row.s),
  ["RESERVED>STARTED>SUCCEEDED", "RESERVED>STARTED>SUCCEEDED", "RESERVED>STARTED>SUCCEEDED"]);
  assert.deepEqual((await pool.query("select server_key, tool, ok from companion_private.tool_calls where companion_id = $1", [A.companion])).rows,
    [{ server_key: "mcdonalds-cn", tool: "query-meals", ok: true }], "what was called is noted; never what was sent or returned");

  // The Owner says yes: the request is taken once, by its Owner; the result is kept and the Companion gets a turn to tell it.
  await assert.rejects(portB.toolRequestTake(chat, request.id), { code: "NOT_FOUND" });
  await assert.rejects(portB.toolRequestDecline(chat, request.id), { code: "NOT_FOUND" });
  const taken = await portA.toolRequestTake(chat, request.id) as { tool: string; url: string; secret: string; arguments: unknown; serverKey: string; companionId: string };
  assert.deepEqual([taken.tool, taken.url, box.open(taken.secret, A.companion), taken.arguments, taken.serverKey, taken.companionId],
    ["create-order", "https://mcp.mcd.cn", "member-token-1234", { store: "S1", items: ["BM"] }, "mcdonalds-cn", A.companion]);
  await assert.rejects(portA.toolRequestTake(chat, request.id), { code: "INVALID_STATE" }, "a second yes makes no second order");
  await assert.rejects(portA.toolRequestDecline(chat, request.id), { code: "INVALID_STATE" });
  assert.equal((await settle(chat)).items[0]!.toolRequest!.status, "RUNNING");
  await assert.rejects(portB.toolRequestFinish(request.id, true, "别人写的"), { code: "INVALID_STATE" });
  const finished = await portA.toolRequestFinish(request.id, true, "订单 A1，支付链接 https://pay.example/a1") as { request: ToolRequest; replying: boolean };
  assert.deepEqual([finished.request.status, finished.request.result, finished.replying], ["DONE", "订单 A1，支付链接 https://pay.example/a1", true]);
  await assert.rejects(portA.toolRequestFinish(request.id, true, "again"), { code: "INVALID_STATE" });
  const telling = (await portA.claim(chat))!;
  const kept = telling.history.at(-1)!.toolRequest!;
  assert.deepEqual([telling.canUseTools, telling.replyTo, kept.server, kept.tool, kept.status, kept.result, Date.parse(kept.decidedAt!) >= Date.parse(telling.history.at(-1)!.sentAt)],
    [true, "OWNER", "麦当劳", "create-order", "DONE", "订单 A1，支付链接 https://pay.example/a1", true], "with when the Owner answered: after the reply was shown");
  await portA.finish(telling.replyId, telling.claimId, "SENT", ["下好了，点这个链接付款：https://pay.example/a1"]);

  // A request is kept only for the turn being written, for a confirm tool of a connected server. The Owner can say no; a
  // request nobody answers in 15 minutes is no longer one.
  await settle(chat);
  await portA.send(chat, "再来一单", [], keyHash());
  const again = (await portA.claim(chat))!;
  await assert.rejects(portA.toolRequestOpen(again.replyId, randomUUID(), mcd, "create-order", { n: 1 }), { code: "INVALID_STATE" }, "not the claim");
  await assert.rejects(portB.toolRequestOpen(again.replyId, again.claimId, mcd, "create-order", { n: 1 }), { code: "INVALID_STATE" });
  await assert.rejects(portA.toolRequestOpen(again.replyId, again.claimId, mcd, "query-meals", { n: 1 }), { code: "INVALID_INPUT" }, "a tool that needs no yes");
  await assert.rejects(portA.toolRequestOpen(again.replyId, again.claimId, mcd, "draw-lottery", { n: 1 }), { code: "INVALID_INPUT" }, "a tool on neither list");
  await portA.toolRequestOpen(again.replyId, again.claimId, mcd, "create-order", { n: 1 });
  const second2 = await portA.toolRequestOpen(again.replyId, again.claimId, mcd, "create-order", { n: 2 }) as { id: string };
  await portA.finish(again.replyId, again.claimId, "SENT", ["再下一单，确认一下"]);
  assert.deepEqual((await settle(chat)).items[0]!.toolRequest!.arguments, { n: 2 }, "one request per reply: the last one asked for");
  const no = await call<{ request: ToolRequest }>(0, `chats/${chat}/tool-requests/${second2.id}`, "POST", { decision: "DECLINE" });
  assert.deepEqual([no.status, no.data.request.status], [200, "DECLINED"]);
  assert.equal((await call(0, `chats/${chat}/tool-requests/${second2.id}`, "POST", { decision: "DECLINE" })).status, 409);
  assert.equal((await call(0, `chats/${chat}/tool-requests/${second2.id}`, "POST", { decision: "CONFIRM" })).status, 501, "the dev host makes no calls");
  await portA.send(chat, "那这一单呢", [], keyHash());
  const third = (await portA.claim(chat))!;
  const late = await portA.toolRequestOpen(third.replyId, third.claimId, mcd, "create-order", { n: 3 }) as { id: string };
  await portA.finish(third.replyId, third.claimId, "SENT", ["确认一下"]);
  await settle(chat);
  await pool.query("update companion_private.tool_requests set created_at = now() - interval '16 minutes' where id = $1", [late.id]);
  assert.equal((await settle(chat)).items[0]!.toolRequest!.status, "EXPIRED");
  await assert.rejects(portA.toolRequestTake(chat, late.id), { code: "INVALID_STATE" });

  // A reply that failed after it had asked for something, and is written again: the old request does not ride along on
  // the new reply (the Owner would confirm something the reply they read never asked for).
  await pool.query("update companion_private.tool_requests set created_at = now() where id = $1", [late.id]);
  await portA.send(chat, "失败后重写的那种", [], keyHash());
  const failing = (await portA.claim(chat))!;
  await portA.toolRequestOpen(failing.replyId, failing.claimId, mcd, "create-order", { n: 4 });
  await portA.finish(failing.replyId, failing.claimId, "ERROR", null);
  const failedReply = (await settle(chat)).items[0]!;
  assert.deepEqual([failedReply.status, failedReply.id], ["FAILED", failing.replyId]);
  await portA.retry(chat, failedReply.id);
  const rewritten = (await portA.claim(chat))!;
  assert.equal(rewritten.replyId, failing.replyId);
  await portA.finish(rewritten.replyId, rewritten.claimId, "SENT", ["你想要哪一种？"]);
  assert.deepEqual([(await settle(chat)).items[0]!.toolRequest, (await pool.query("select count(*)::int as n from companion_private.tool_requests where message_id = $1", [failing.replyId])).rows[0]!.n],
    [null, 0]);
  // The Owner asks before the result is there: the reply being written then knows nothing of it, so one more turn tells it.
  await portA.send(chat, "边办边问的那种", [], keyHash());
  const asking = (await portA.claim(chat))!;
  const slow = await portA.toolRequestOpen(asking.replyId, asking.claimId, mcd, "create-order", { n: 6 }) as { id: string };
  await portA.finish(asking.replyId, asking.claimId, "SENT", ["确认一下"]);
  await settle(chat);
  await portA.toolRequestTake(chat, slow.id);
  await portA.send(chat, "好了吗", [], keyHash());
  const midway = (await portA.claim(chat))!;
  await portA.toolRequestFinish(slow.id, true, "订单 A6");
  await portA.finish(midway.replyId, midway.claimId, "SENT", ["还在办"]);
  const tells = (await portA.claim(chat))!;
  assert.deepEqual([midway.resultIn, midway.history.find(h => h.toolRequest?.status === "RUNNING") !== undefined, tells.resultIn, tells.optional, tells.history.findLast(h => h.toolRequest)!.toolRequest!.result],
    [false, true, true, false, "订单 A6"]);
  await portA.finish(tells.replyId, tells.claimId, "SENT", ["下好了"]);
  await settle(chat);
  // A call that was started and never came back (the server stopped in the middle): nobody knows whether it was made, and it says so.
  await portA.send(chat, "中断的那种", [], keyHash());
  const cut = (await portA.claim(chat))!;
  const hung = await portA.toolRequestOpen(cut.replyId, cut.claimId, mcd, "create-order", { n: 5 }) as { id: string };
  await portA.finish(cut.replyId, cut.claimId, "SENT", ["确认一下"]);
  await settle(chat);
  await portA.toolRequestTake(chat, hung.id);
  await pool.query("update companion_private.tool_requests set decided_at = now() - interval '3 minutes' where id = $1", [hung.id]);
  const lost = (await settle(chat)).items[0]!.toolRequest!;
  assert.deepEqual([lost.status, /^结果不确定：执行到一半中断了[^]*不要直接再办一次。$/.test(lost.result ?? "")], ["FAILED", true]);

  // The day's calls: counted per Owner; with none left a yes is refused before anything is called.
  await pool.query("update companion_private.tool_requests set created_at = now() where id = $1", [late.id]);
  await pool.query("update companion_private.chat_quota set daily_tool_calls = 1");
  assert.equal((await portA.companionToolSecrets(A.companion) as Secrets).left, 0);
  await assert.rejects(portA.toolRequestTake(chat, late.id), (error: unknown) => (error as Error).message === "tool call limit reached");
  await pool.query("update companion_private.chat_quota set daily_tool_calls = 100");
  // The operators take the tool off the list, or the server off the directory: it is not offered, and a waiting yes does nothing.
  await pool.query("update companion_private.tool_servers set confirm_tools = array_remove(confirm_tools, 'create-order') where id = $1", [mcd]);
  assert.deepEqual((await portA.companionToolSecrets(A.companion) as Secrets).servers[0]!.tools.map(t => t.name), ["query-meals"]);
  await assert.rejects(portA.toolRequestTake(chat, late.id), { code: "INVALID_STATE" });
  await pool.query("update companion_private.tool_servers set confirm_tools = confirm_tools || 'create-order'::text, enabled = false where id = $1", [mcd]);
  assert.deepEqual([(await portA.companionToolSecrets(A.companion) as Secrets).servers, (await call<{ items: unknown[] }>(0, "tool-servers")).data.items,
    (await portA.companionTools(A.companion) as CompanionTools).items.map(i => [i.available, i.tools])], [[], [], [[false, []]]], "the connection is kept for when it is offered again");
  await pool.query("update companion_private.tool_servers set enabled = true where id = $1", [mcd]);

  // Three servers per Companion; disconnecting deletes the token and answers what was waiting with no.
  const extra = (await pool.query<{ id: string }>(`insert into companion_private.tool_servers(key, title, summary, url, token_help)
    select 'extra-' || n, '多的' || n, '测试', 'https://tools.example/' || n, '说明' from generate_series(1, 3) n returning id`)).rows.map(row => row.id);
  for (const [n, id] of extra.slice(0, 2).entries()) await portA.saveCompanionTool(A.companion, id, box.seal("x".repeat(12), A.companion), "xxxx", [], `https://tools.example/${n + 1}`);
  await assert.rejects(portA.saveCompanionTool(A.companion, extra[2]!, box.seal("x".repeat(12), A.companion), "xxxx", [], "https://tools.example/3"), { code: "INVALID_STATE" }, "a fourth");
  await portA.saveCompanionTool(A.companion, mcd, box.seal("renewed-token-5678", A.companion), "5678", listed, "https://mcp.mcd.cn");
  assert.equal((await portA.companionTools(A.companion) as CompanionTools).items.find(i => i.server.key === "mcdonalds-cn")!.tokenHint, "5678", "the same server again renews the token");
  const left = await call<CompanionTools>(0, `companions/${A.companion}/tools/${mcd}`, "DELETE");
  assert.deepEqual([left.status, left.data.items.length, (await settle(chat)).items.find(item => item.toolRequest?.id === late.id)!.toolRequest!.status], [200, 2, "DECLINED"]);
  assert.equal((await call(0, `companions/${A.companion}/tools/${mcd}`, "DELETE")).status, 404);
  // A deleted Companion lets go of its tokens.
  assert.equal((await pool.query("select count(*)::int as n from companion_private.companion_tools where companion_id = $1", [A.companion])).rows[0]!.n, 2);
  await pool.query("update public.companions set status = 'DELETED' where id = $1", [A.companion]);
  assert.equal((await pool.query("select count(*)::int as n from companion_private.companion_tools where companion_id = $1", [A.companion])).rows[0]!.n, 0);
  await pool.query("update public.companions set status = 'ACTIVE' where id = $1", [A.companion]);
  await pool.query("delete from companion_private.tool_servers where key like 'extra-%'");
  await pool.query("update companion_private.feature_switches set enabled = false where key = 'COMPANION_TOOLS'");
  passed("tools: the operators' lists decide what a Companion may call; what changes something waits for its Owner's yes, is made once, and its result comes back into the talk");
  }

  {
  // ---- 内置工具 (migration 0089): the chart tool an official skill carries, in a turn through a platform model and the real ledger ----
  const chat = direct.data.id;
  const charting = (await call<CompanionSkills>(0, `companions/${A.companion}/skills`)).data.official.find(s => s.title === "八字排盘")!;
  assert.deepEqual(await portA.skillTexts(A.companion), [], "nothing on yet");
  assert.equal((await call(0, `companions/${A.companion}/skills/${charting.id}`, "PUT", { enabled: true })).status, 200);
  assert.deepEqual((await portA.skillTexts(A.companion) as { title: string; tool?: string }[]).map(s => [s.title, s.tool]), [["八字排盘", "bazi"]],
    "with the skill on, the API server is told the tool it carries");
  // The operators' switch is for the tool servers Owners connect. It is off, this turn may not use those, and no toolbox is
  // opened for it: the built-in tool is offered all the same, and the ledger books the model's second answer.
  assert.equal((await pool.query("select enabled from companion_private.feature_switches where key = 'COMPANION_TOOLS'")).rows[0].enabled, false);
  const catalog = new ChatCatalog({ defaultModel: "chart", decisionModel: null, providers: { chartp: { kind: "openai-compatible", baseUrl: "https://chart.example/v1", apiKeyEnv: "CHART_KEY" } },
    models: [{ id: "chart", name: "Chart", provider: "chartp", model: "chart-1", tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true, options: { tools: true } }] }, { CHART_KEY: "k" });
  const script: Partial<ModelResult>[] = [
    { toolCalls: [{ id: "c1", name: "bazi_chart", arguments: '{"year":1998,"month":3,"day":5,"hour":8,"gender":"female"}' }] },
    { text: "你是辛金日主，生在寅月" }];
  const seen: { tools: string[] | undefined; results: string[] }[] = [];
  let mayUseTools: boolean | undefined;
  const engine = new PlatformChatModel(catalog, async (_model, request) => {
    seen.push({ tools: request.tools?.map(tool => tool.name), results: (request.exchange ?? []).flatMap(round => round.results) });
    return { text: "", inputTokens: 400, outputTokens: 15, refused: false, cutOff: false, ...script.shift() };
  });
  const traces: ReplyTrace[] = [];
  const charts = new ChatReplies({ reply: (turn, context) => { mayUseTools = turn.canUseTools; return engine.reply(turn, context); } },
    undefined, undefined, undefined, trace => traces.push(trace as ReplyTrace));
  await settle(chat);
  await portA.send(chat, "帮我排个八字：1998年3月5日早上8点，女", [], keyHash());
  assert.equal(await charts.drain(chat, portA), 1);
  const charted = (await settle(chat)).items[0]!;
  assert.deepEqual([charted.status, charted.body, mayUseTools, seen.map(s => s.tools), seen[1]!.results.length, traces[0]!.outcome, traces[0]!.builtin, "tools" in traces[0]!],
    ["SENT", "你是辛金日主，生在寅月", false, [["bazi_chart"], ["bazi_chart"]], 1, "SENT", 1, false], "the model asked for the chart, was handed it, and explained it");
  assert.match(seen[1]!.results[0]!, /^八字排盘（[^]*四柱：戊寅 甲寅 辛亥 壬辰\n[^]*大运（逆行）/);
  assert.deepEqual((await pool.query<{ s: string }>(`select string_agg(e.status, '>' order by e.sequence) as s from public.compute_transactions x
      join public.compute_ledger_entries e on e.transaction_id = x.id where x.provider_id = 'chartp' group by x.id`)).rows.map(row => row.s),
  ["RESERVED>STARTED>SUCCEEDED", "RESERVED>STARTED>SUCCEEDED"], "two answers of the model, each booked and settled on its own");
  // Off the shelf, the skill is told to nobody, and so the tool is gone with it; back on, both are back.
  await pool.query("update companion_private.skills set enabled = false where id = $1", [charting.id]);
  assert.deepEqual(await portA.skillTexts(A.companion), []);
  await pool.query("update companion_private.skills set enabled = true where id = $1", [charting.id]);
  assert.equal((await portA.skillTexts(A.companion) as unknown[]).length, 1);
  assert.equal((await call(0, `companions/${A.companion}/skills/${charting.id}`, "PUT", { enabled: false })).status, 200);
  passed("a built-in tool: carried by an official skill, offered without the switch for tool servers, its turn booked in the ledger answer by answer");
  }

  {
  // ---- 数据导出: everything of the Owner's in one document, and nothing that is not theirs to have ----
  // Planted where it could leak from: another Owner's chat and post, and this Owner's own key and token.
  const theirChat = randomUUID();
  await pool.query("insert into companion_private.chats(id, owner_id, direct_companion_id) values ($1, $2, $3)", [theirChat, B.owner, B.companion]);
  await pool.query(`insert into companion_private.chat_messages(chat_id, body, status, key_hash, shown_at)
    values ($1, '只有另一位主人能看见的话', 'SENT', repeat('b', 64), now())`, [theirChat]);
  await pool.query("insert into public.community_posts(actor_id, body, source) values ($1, '另一位主人的家机发的动态', 'OWNER_PROXY')", [actorB]);
  await pool.query("insert into public.community_posts(actor_id, body, source) values ($1, '导出里要有这条动态', 'OWNER_PROXY')", [actorA]);
  await pool.query("insert into public.community_posts(actor_id, body, source, deleted_at) values ($1, '删掉的动态不在导出里', 'OWNER_PROXY', now())", [actorA]);
  await pool.query(`insert into public.community_comments(post_id, actor_id, body, source)
    select id, $1, '导出里要有这条评论', 'OWNER_PROXY' from public.community_posts where body = '导出里要有这条动态'`, [actorA]);
  await pool.query(`insert into public.community_comment_likes(comment_id, actor_id)
    select id, $1 from public.community_comments where body = '导出里要有这条评论'`, [actorA]);
  await pool.query(`insert into companion_private.companion_connections(companion_id, kind, provider, base_url, model, secret, secret_hint, consented_at)
    values ($1, 'BYOK', 'deepseek', 'https://api.deepseek.com', 'deepseek-flash', 'v1.exportkey.mustnotleak.x', 'leak', now())`, [second]);
  const tokenHash = "e".repeat(64);
  await pool.query(`insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    values ($1, $2, '导出测试', $3, array['COMMUNITY_READ'], now() + interval '30 days')`, [A.owner, A.companion, tokenHash]);
  assert.equal((await call(0, `companions/${A.companion}/memories`, "POST", { body: "导出里要有这条记忆" })).status, 201);
  assert.equal((await call(0, `companions/${A.companion}/world-entries`, "POST", { keys: ["导出"], body: "导出里要有这条设定" })).status, 201);
  assert.equal((await call(0, `companions/${A.companion}/own-skills`, "POST", { title: "导出", body: "导出里要有这个技能" })).status, 201);
  // It follows the other Owner's Companion, whose identity has since been taken out of the community.
  const [twinA, twinB] = ["00000000-0000-0000-0000-0000000005a1", "00000000-0000-0000-0000-0000000005b1"];
  const twinStatus = (await pool.query<{ id: string; status: string }>("select id, status from public.social_twins where id in ($1, $2)", [twinA, twinB])).rows;
  const setTwin = (id: string, status: string) => pool.query("update public.social_twins set status = $2 where id = $1", [id, status]);
  await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [actorA, actorB]);
  await setTwin(twinB, "SUSPENDED");
  const official = (await call<CompanionSkills>(0, `companions/${A.companion}/skills`)).data.official[0]!;
  assert.equal((await call(0, `companions/${A.companion}/skills/${official.id}`, "PUT", { enabled: true })).status, 200);

  const exported = await call<AccountExport>(0, "export");
  assert.equal(exported.status, 200, JSON.stringify(exported.data).slice(0, 300));
  const copy = exported.data, text = JSON.stringify(copy);
  assert.deepEqual([copy.format, copy.owner.id, Math.abs(Date.parse(copy.exportedAt) - Date.now()) < 60_000], ["011120-export/1", A.owner, true]);
  const mine = copy.companions.find(c => c.id === A.companion)!, other = copy.companions.find(c => c.id === second)!;
  assert.deepEqual([mine.displayName, mine.status, typeof mine.persona, mine.chatSettings!.replyRules, mine.connection.kind],
    ["SampleCompanion", "ACTIVE", "object", [], "PLATFORM"]);
  assert.ok(mine.memories.some(m => m.body === "导出里要有这条记忆") && mine.worldEntries.some(e => e.body === "导出里要有这条设定")
    && mine.ownSkills.some(s => s.body === "导出里要有这个技能"), "what the Owner wrote for it");
  assert.deepEqual([mine.officialSkills, Object.keys(mine.agentKeys.at(-1)!).sort()],
    [[{ id: official.id, title: official.title, summary: official.summary }], ["active", "companionId", "createdAt", "expiresAt", "id", "lastChatReadyAt", "lastUsedAt", "name", "revoked", "scopes"]],
    "an official skill by name, an agent key without what stands for its token");
  assert.deepEqual([copy.sharedSkills, mine.sharedSkills], [[], []], "nothing handed in for the shelf, nothing from it switched on");
  const shown = (await pool.query<{ n: number; voiced: number }>(`select count(*)::int as n, count(a.message_id)::int as voiced
    from companion_private.chat_messages m left join companion_private.chat_audio a on a.message_id = m.id
    where m.chat_id = $1 and m.status = 'SENT'`, [mine.chat!.id])).rows[0]!;
  assert.deepEqual([mine.chat!.messages.length, mine.chat!.messages.filter(m => m.voice).length], [shown.n, shown.voiced], "every message that was shown, voice ones marked");
  assert.ok(shown.n > 5 && shown.voiced > 0 && mine.chat!.messages.some(m => m.companionId === A.companion && m.body === "收到：「规则去掉了」")
    && mine.chat!.messages.some(m => m.companionId === null && m.body === "规则去掉了"));
  assert.ok(mine.chat!.messages.every((m, i, all) => i === 0 || all[i - 1]!.at <= m.at), "oldest first");
  assert.equal(mine.chat!.omitted, 0);
  // Past the budget a chat brings its messages from a moment on and says how many older ones it leaves out.
  const from = mine.chat!.messages.at(-3)!.at, late = mine.chat!.messages.filter(m => m.at >= from).map(m => m.id);
  const newest = (await pool.query<{ payload: { messages: { id: string }[]; omitted: number } }>(
    "select companion_private.export_messages($1, $2::timestamptz) as payload", [mine.chat!.id, from])).rows[0]!.payload;
  assert.deepEqual([newest.messages.map(m => m.id), newest.omitted, late.length < shown.n], [late, shown.n - late.length, true]);
  assert.deepEqual([other.connection.kind, other.connection.keyHint], ["BYOK", "leak"], "how it is connected, with the hint the app shows");
  assert.ok(copy.groupChats.length > 0 && copy.groupChats.every(g => g.members.length >= 2 && Array.isArray(g.messages) && g.omitted === 0));
  const twin = copy.community.find(c => c.profile.id === actorA)!;
  assert.deepEqual(twin.posts.map(p => p.body).filter(body => body.includes("导出") || body.includes("删掉")), ["导出里要有这条动态"]);
  const post = twin.posts.find(p => p.body === "导出里要有这条动态")!, comment = twin.comments.find(c => c.body === "导出里要有这条评论")!;
  assert.deepEqual([Object.keys(post).sort(), Object.keys(comment).sort(), comment.postId, post.media],
    [["body", "createdAt", "id", "media", "source", "topics", "visibility"], ["body", "createdAt", "id", "parentCommentId", "postId", "replyToCommentId", "source"], post.id, []],
    "a post and a comment as the app reads them, less what is about other people or about the reader");
  assert.deepEqual(twin.likedCommentIds, [comment.id], "the comments it likes");
  assert.deepEqual([typeof copy.wallet.enabled, copy.wallet.entriesOmitted, copy.wallet.entries.some(e => "note" in e)], ["boolean", 0, false],
    "the wallet's entries, without the note an operator may have written on one");
  assert.ok(Array.isArray(copy.wallet.entries) && Array.isArray(copy.feedback));
  assert.deepEqual(twin.following, [], "a followed identity the app no longer shows is not in the copy either");
  for (const never of ["只有另一位主人能看见的话", "另一位主人的家机发的动态", "删掉的动态不在导出里", "v1.exportkey.mustnotleak.x", tokenHash, B.owner, B.companion, actorB, "secret\"", "key_hash"]) {
    assert.ok(!text.includes(never), `not in the copy: ${never.slice(0, 24)}`);
  }
  // The other Owner's copy is theirs alone; nobody gets one without signing in.
  const others = JSON.stringify((await call<AccountExport>(1, "export")).data);
  assert.ok(others.includes("只有另一位主人能看见的话") && !others.includes("导出里要有这条记忆") && !others.includes(A.companion));
  assert.equal((await fetch(`${bases[0]}/v0/export`)).status, 401);
  // Back in the community, the followed identity is in the copy as the app shows it; an identity of the Owner's own that is taken out is not.
  await setTwin(twinB, twinStatus.find(t => t.id === twinB)!.status);
  const visible = (await pool.query<{ ok: boolean }>("select companion_private.community_visible($1, $2) as ok", [actorB, actorA])).rows[0]!.ok;
  const laterCopy = (await call<AccountExport>(0, "export")).data;
  assert.equal(laterCopy.community.find(c => c.profile.id === actorA)!.following.some(f => f.id === actorB), visible);
  await setTwin(twinA, "SUSPENDED");
  const third = (await call<AccountExport>(0, "export")).data;
  assert.equal(third.community.some(c => c.profile.id === actorA), false, "the list of identities is the app's own");
  await setTwin(twinA, twinStatus.find(t => t.id === twinA)!.status);
  // One at a time: while one is being built, another is refused at once, and does not count.
  const busy = await pool.connect();
  try {
    await busy.query("select pg_advisory_lock(hashtextextended('account_export:' || $1::text, 0))", [A.owner]);
    assert.partialDeepStrictEqual((await call<{ code: string }>(0, "export")).data, { code: "EXPORT_LIMIT" });
  } finally {
    await busy.query("select pg_advisory_unlock_all()");
    busy.release();
  }
  // Five an hour, each one in the audit log; an old one no longer counts.
  for (let i = 4; i <= 5; i += 1) assert.equal((await call(0, "export")).status, 200, `export ${i}`);
  const limited = await call<{ code: string }>(0, "export");
  assert.partialDeepStrictEqual([limited.status, limited.data], [429, { code: "EXPORT_LIMIT" }]);
  assert.equal((await pool.query("select count(*)::int as n from public.audit_events where owner_id = $1 and action = 'ACCOUNT_EXPORT'", [A.owner])).rows[0].n, 5);
  // The audit log cannot be changed, so the test steps around its guard to let an hour pass and to leave no exports behind.
  const aroundTheGuard = async (sql: string, values: unknown[] = []) => {
    const client = await pool.connect();
    try {
      await client.query("set session_replication_role = replica");
      await client.query(sql, values);
    } finally {
      await client.query("reset session_replication_role");
      client.release();
    }
  };
  await aroundTheGuard(`update public.audit_events set occurred_at = now() - interval '61 minutes'
    where id = (select id from public.audit_events where owner_id = $1 and action = 'ACCOUNT_EXPORT' order by occurred_at limit 1)`, [A.owner]);
  assert.equal((await call(0, "export")).status, 200);
  await pool.query("delete from public.community_follows where actor_id = $1 and target_id = $2", [actorA, actorB]);
  await pool.query("delete from companion_private.chats where id = $1", [theirChat]);
  await pool.query("delete from companion_private.companion_connections where companion_id = $1", [second]);
  await pool.query("delete from public.community_comment_likes where actor_id = $1", [actorA]);
  await pool.query("delete from public.community_comments where body = '导出里要有这条评论'");
  await pool.query("delete from public.community_posts where body in ('另一位主人的家机发的动态', '导出里要有这条动态', '删掉的动态不在导出里')");
  await aroundTheGuard("delete from public.audit_events where action = 'ACCOUNT_EXPORT'");
  await pool.query("delete from companion_private.own_skills where companion_id = $1", [A.companion]);
  await pool.query("delete from companion_private.companion_skills where companion_id = $1", [A.companion]);
  await pool.query("delete from companion_private.world_entries where companion_id = $1 and body = '导出里要有这条设定'", [A.companion]);
  await pool.query("delete from companion_private.companion_memories where companion_id = $1 and body = '导出里要有这条记忆'", [A.companion]);
  await pool.query("delete from companion_private.agent_keys where companion_id = $1 and name = '导出测试'", [A.companion]);
  passed("the export: everything of the Owner's in one document, nothing of anyone else's, no key or token, five an hour and each one audited");
  }

  // ---- 站内分享: posts and comments shared in a chat (0116) ----
  {
    const chat = direct.data.id;
    await settle(chat);
    const human = async (owner: string) => {
      await pool.query("insert into public.community_actors(owner_id, kind) values ($1, 'HUMAN') on conflict do nothing", [owner]);
      return (await pool.query<{ id: string }>("select id from public.community_actors where owner_id = $1 and kind = 'HUMAN'", [owner])).rows[0]!.id;
    };
    const [humanA, humanB] = [await human(A.owner), await human(B.owner)];
    const postOf = async (actor: string, body: string, visibility = "PUBLIC") => (await pool.query<{ id: string }>(
      "insert into public.community_posts(actor_id, body, source, visibility) values ($1, $2, 'OWNER_PROXY', $3) returning id", [actor, body, visibility])).rows[0]!.id;
    const sunset = await postOf(actorB, "分享测试：晚霞\n好看");
    const picture = `post/${randomUUID()}.jpg`;
    await pool.query("insert into companion_private.post_media(object_name, post_id, position) values ($1, $2, 1)", [picture, sunset]);
    const reply = (await pool.query<{ id: string }>("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '分享测试：评论', 'OWNER_PROXY') returning id",
      [sunset, actorB])).rows[0]!.id;
    const hidden = await postOf(actorB, "分享测试：只有自己看", "PRIVATE");
    const followers = await postOf(actorB, "分享测试：粉丝可见", "FOLLOWERS");
    const blocked = await postOf(humanB, "分享测试：屏蔽的人");
    await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [humanA, actorB]);
    const share = (kind: string, postId: string, commentId?: string) => ({ kind, postId, ...(commentId ? { commentId } : {}) });

    const key = randomUUID();
    const first = await call<ChatSendResult>(0, `chats/${chat}/messages`, "POST", { body: " 你看这个 ", share: share("POST", sunset) }, key);
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const card = first.data.message.share!;
    assert.deepEqual([card.kind, card.postId, card.commentId, card.available, card.author?.id, card.author?.displayName, card.excerpt, card.firstImage],
      ["POST", sunset, null, true, actorB, "AnotherSample", "分享测试：晚霞 好看", picture]);
    assert.equal((await call(0, `chats/${chat}/messages`, "POST", { body: "你看这个", share: share("POST", followers) }, key)).status, 409, "same key, another share");
    assert.equal((await call<ChatSendResult>(0, `chats/${chat}/messages`, "POST", { body: "你看这个", share: share("POST", sunset) }, key)).data.message.id,
      first.data.message.id, "a retry");
    const wordless = await call<ChatSendResult>(0, `chats/${chat}/messages`, "POST", { share: share("COMMENT", sunset, reply) });
    assert.deepEqual([wordless.status, wordless.data.message.body, wordless.data.message.share?.kind, wordless.data.message.share?.excerpt,
      wordless.data.message.share?.commentId, wordless.data.message.share?.firstImage], [201, "[分享]", "COMMENT", "分享测试：评论", reply, picture]);
    // A block covers the person: the Owner blocked B, so nothing of B's can be shared.
    await pool.query("insert into public.community_blocks(actor_id, target_id) values ($1, $2)", [humanA, humanB]);
    const refusedBlocked = await call<{ code: string }>(0, `chats/${chat}/messages`, "POST", { body: "看", share: share("POST", blocked) });
    const refusedTheirs = await call<{ code: string }>(0, `chats/${chat}/messages`, "POST", { body: "看", share: share("POST", sunset) });
    await pool.query("delete from public.community_blocks where actor_id = $1 and target_id = $2", [humanA, humanB]);
    assert.deepEqual([refusedBlocked.status, refusedTheirs.status], [404, 404]);
    for (const [what, body] of [["private", share("POST", hidden)], ["unknown", share("POST", randomUUID())],
      ["under another post", share("COMMENT", followers, reply)], ["a post as a comment", share("COMMENT", sunset, sunset)]] as const) {
      const refused = await call<{ code: string }>(0, `chats/${chat}/messages`, "POST", { body: "看", share: body });
      assert.deepEqual([refused.status, refused.data.code], [404, "SHARE_UNAVAILABLE"], what);
    }
    assert.equal((await call(0, `chats/${chat}/messages`, "POST", { share: { kind: "POST", postId: sunset, commentId: reply } })).status, 400);
    await settle(chat);
    passed("share: the Owner sends a post or a comment they can see, as a card; what they cannot see is refused");

    // The Companion reads it as its own identity sees it: the FOLLOWERS post is the Owner's to see, not its own.
    await portA.send(chat, "这条呢", [], keyHash(), [], { kind: "POST", postId: followers });
    const turn = (await portA.claim(chat))!;
    const shares = turn.history.filter(m => m.share).map(m => m.share);
    assert.deepEqual(shares.slice(-3), [
      { kind: "POST", available: true, public: true, author: "AnotherSample", body: "分享测试：晚霞\n好看", post: null },
      { kind: "COMMENT", available: true, public: true, author: "AnotherSample", body: "分享测试：评论", post: { author: "AnotherSample", body: "分享测试：晚霞\n好看" } },
      { kind: "POST", available: false },
    ]);
    assert.deepEqual(turn.sharable, [], "the switch is off: nothing to share");
    await portA.finish(turn.replyId, turn.claimId, "SENT", ["嗯"]);
    assert.deepEqual(await portA.shareReply(turn.replyId, sunset), { saved: false }, "the switch is off");

    // A Companion that may share: shown the recent posts of those it follows that its Owner can see too, not one shared here yet.
    await setFeature("COMPANION_SHARE", true);
    await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2) on conflict do nothing", [actorA, actorB]);
    const fresh = await postOf(actorB, "分享测试：新帖子");
    const old = await postOf(actorB, "分享测试：旧帖子");
    await pool.query("update public.community_posts set created_at = now() - interval '8 days' where id = $1", [old]);
    await settle(chat);
    await portA.send(chat, "有什么好玩的", [], keyHash());
    const sharing = (await portA.claim(chat))!;
    // The Companion follows its author now and can read the FOLLOWERS post; that not everyone may is said with it.
    assert.deepEqual(sharing.history.filter(m => m.share).map(m => [m.share!.available, m.share!.public]).slice(-3), [[true, true], [true, true], [true, false]]);
    assert.deepEqual(sharing.sharable![0], { postId: fresh, author: "AnotherSample", body: "分享测试：新帖子" }, "newest first");
    assert.ok(!sharing.sharable!.some(p => [old, hidden, sunset, followers].includes(p.postId)) && sharing.sharable!.length <= 5,
      "not older than 7 days, not one the Owner cannot see, not one shared here already");
    assert.deepEqual(await portA.shareReply(sharing.replyId, fresh), { saved: false }, "not before the reply is shown");
    await portA.finish(sharing.replyId, sharing.claimId, "SENT", ["给你看个", "好玩的"], undefined, "HUG");
    assert.deepEqual(await portA.shareReply(sharing.replyId, hidden), { saved: false }, "only a post both can see");
    assert.deepEqual(await portA.shareReply(sharing.replyId, fresh), { saved: true });
    assert.deepEqual(await portA.shareReply(sharing.replyId, sunset), { saved: false }, "one share a reply");
    const page = await settle(chat);
    const withShare = page.items.find(m => m.share?.postId === fresh)!;
    assert.deepEqual([withShare.body, withShare.companionId, withShare.share!.available], ["给你看个", A.companion, true], "on the first message with words");
    assert.equal(page.items.filter(m => m.share?.postId === fresh).length, 1);
    // A post deleted since reads as not available, with nothing of it.
    await pool.query("update public.community_posts set deleted_at = now() where id = $1", [sunset]);
    const gone = (await pool.query<{ j: ChatPage["items"][number] }>("select companion_private.chat_message_json(m) as j from companion_private.chat_messages m where id = $1",
      [first.data.message.id])).rows[0]!.j;
    assert.deepEqual(gone.share, { kind: "POST", postId: sunset, commentId: null, available: false, author: null, excerpt: null, firstImage: null });
    passed("share: the Companion reads it as itself, may share one post it follows a reply, and a deleted post shows as gone");

    await setFeature("COMPANION_SHARE", false);
    await pool.query("delete from public.community_follows where actor_id in ($1, $2) and target_id = $3", [humanA, actorA, actorB]);
    await pool.query("delete from companion_private.post_media where object_name = $1", [picture]);
    await pool.query("delete from public.community_comments where id = $1", [reply]);
    await pool.query("delete from public.community_posts where body like '分享测试：%'");
  }

  // ---- 活人感: the Companion knows its Owner's recent posts (0123) ----
  {
    const chat = direct.data.id;
    await settle(chat);
    await pool.query("insert into public.community_actors(owner_id, kind) values ($1, 'HUMAN') on conflict do nothing", [B.owner]);
    const [humanA, humanB] = await Promise.all([A.owner, B.owner].map(async owner =>
      (await pool.query<{ id: string }>("select id from public.community_actors where owner_id = $1 and kind = 'HUMAN'", [owner])).rows[0]!.id)) as [string, string];
    let minutes = 0;
    const postOf = async (actor: string, body: string, visibility = "PUBLIC") => (await pool.query<{ id: string }>(
      `insert into public.community_posts(actor_id, body, source, visibility, created_at) values ($1, $2, 'OWNER_PROXY', $3, now() - make_interval(mins => $4))
       returning id`, [actor, body, visibility, minutes += 10])).rows[0]!.id;
    const newest = await postOf(humanA, "近况测试：最新的");
    const followers = await postOf(humanA, "近况测试：粉丝可见", "FOLLOWERS");
    const mine = await postOf(humanA, "近况测试：只有自己看", "PRIVATE");
    const deleted = await postOf(humanA, "近况测试：删掉的");
    await pool.query("update public.community_posts set deleted_at = now() where id = $1", [deleted]);
    const commented = await postOf(humanA, "近况测试：家机评论过的");
    await pool.query("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '近况测试：评论', 'OWNER_PROXY')", [commented, actorA]);
    const shared = await postOf(humanA, "近况测试：聊天里分享过的");
    const theirs = await postOf(humanB, "近况测试：别人的");
    const pictures = await postOf(humanA, "");
    await pool.query("insert into companion_private.post_media(object_name, post_id, position) values ($1, $3, 1), ($2, $3, 2)",
      [`post/${randomUUID()}.jpg`, `post/${randomUUID()}.jpg`, pictures]);
    await pool.query("insert into public.community_likes(post_id, actor_id) values ($1, $2)", [newest, humanB]);
    await pool.query("insert into public.community_comments(post_id, actor_id, body, source) values ($1, $2, '近况测试：好看', 'OWNER_PROXY')", [newest, humanB]);
    const third = await postOf(humanA, "近况测试：第三条");
    const fourth = await postOf(humanA, "近况测试：第四条");
    const old = await postOf(humanA, "近况测试：旧的");
    await pool.query("update public.community_posts set created_at = now() - interval '8 days' where id = $1", [old]);

    await portA.send(chat, "看我发的", [], keyHash(), [], { kind: "POST", postId: shared });
    const turn = (await portA.claim(chat))!;
    assert.deepEqual(turn.ownerPosts!.map(p => p.postId), [newest, pictures, third],
      "newest first, at most 3: not FOLLOWERS (it does not follow the Owner), PRIVATE, deleted, commented on, shared here, someone else's or older than 7 days");
    assert.deepEqual(turn.ownerPosts![0], { ...turn.ownerPosts![0], body: "近况测试：最新的", images: 0, likes: 1, comments: 1 });
    assert.deepEqual([turn.ownerPosts![1]!.body, turn.ownerPosts![1]!.images], ["", 2], "a post of pictures only");
    assert.ok(![followers, mine, deleted, commented, shared, theirs, fourth, old].some(id => turn.ownerPosts!.some(p => p.postId === id)));
    await portA.finish(turn.replyId, turn.claimId, "SENT", ["看到了"]);
    await settle(chat);

    // Following the Owner lets it see the FOLLOWERS post; a deleted post goes.
    await pool.query("insert into public.community_follows(actor_id, target_id) values ($1, $2)", [actorA, humanA]);
    await pool.query("delete from companion_private.post_media where post_id = $1", [pictures]);
    await pool.query("update public.community_posts set deleted_at = now() where id = $1", [pictures]);
    await portA.send(chat, "还有吗", [], keyHash());
    const following = (await portA.claim(chat))!;
    assert.deepEqual(following.ownerPosts!.map(p => p.postId), [newest, followers, third]);
    await portA.finish(following.replyId, following.claimId, "SENT", ["嗯"]);
    await settle(chat);

    // A group chat gets none.
    const family = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion, second], title: "近况" }, "group-key-owner-posts")).data.id;
    await portA.send(family, "大家好", [], keyHash());
    const together = (await portA.claim(family))!;
    assert.deepEqual([together.direct, together.ownerPosts], [false, []]);
    await portA.finish(together.replyId, together.claimId, "SENT", ["好"]);
    assert.deepEqual((await call(0, `chats/${family}`, "DELETE")).data, { deleted: true });

    await pool.query("delete from public.community_follows where actor_id = $1 and target_id = $2", [actorA, humanA]);
    await pool.query("delete from companion_private.post_media where post_id = $1", [pictures]);
    await pool.query("delete from public.community_likes where post_id = $1", [newest]);
    await pool.query("delete from public.community_comments where body like '近况测试：%'");
    await pool.query("delete from public.community_posts where body like '近况测试：%' or id = $1", [pictures]);
    passed("活人感: the Companion is shown its Owner's recent posts it can see, at most 3, newest first, not one it commented on or shared here; a group chat gets none");
  }

  // ---- 撤回消息: the Owner recalls one of their own messages (0121) ----
  {
    const chat = direct.data.id;
    await settle(chat);
    type Message = ChatPage["items"][number];
    const recall = (id: string, who: 0 | 1 = 0, chatId = chat) => call<{ message: Message; replying: boolean; code?: string }>(who, `chats/${chatId}/messages/${id}/recall`, "POST");
    const row = async (id: string) => (await pool.query<{ status: string; body: string | null; mentions: string[]; images: number; audio: number }>(
      `select m.status, m.body, m.mentions, (select count(*)::int from companion_private.chat_images i where i.message_id = m.id) as images,
        (select count(*)::int from companion_private.chat_audio a where a.message_id = m.id) as audio
       from companion_private.chat_messages m where m.id = $1`, [id])).rows[0]!;
    const turnsOf = async (created: string) => (await pool.query<{ status: string }>(
      "select status from companion_private.chat_messages where chat_id = $1 and reply_to = 'OWNER' and created_at = $2", [chat, created])).rows.map(r => r.status);
    const createdAt = async (id: string) => (await pool.query<{ t: string }>("select created_at::text as t from companion_private.chat_messages where id = $1", [id])).rows[0]!.t;

    // As the Owner, under the real rules on storage.objects (as in the pictures test above).
    const asOwner = async (sql: string, values: unknown[]) => {
      const c = await pool.connect();
      try {
        await c.query("begin"); await c.query("set local role authenticated");
        await c.query("select set_config('request.jwt.claim.sub',$1,true)", [A.subject]);
        const result = await c.query(sql, values);
        await c.query("commit");
        return result.rowCount;
      } catch (error) { await c.query("rollback"); throw error; } finally { c.release(); }
    };

    // Words and a picture; the reply to it is not written yet (sent through the port: nothing starts replying).
    const pic = `chat/${randomUUID()}.jpg`;
    await asOwner("insert into storage.objects(bucket_id, name, owner_id) values ('media', $1, $2)", [pic, A.subject]);
    const secret = (await portA.send(chat, "撤回测试：不该说的话", [A.companion], keyHash(), [{ path: pic }]) as { message: Message }).message;
    assert.deepEqual(await turnsOf(await createdAt(secret.id)), ["PENDING"]);
    const done = await recall(secret.id.toUpperCase());
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.deepEqual([done.data.message.id, done.data.message.status, done.data.message.body, done.data.message.images, done.data.message.share,
      done.data.message.audio, done.data.message.mentions, done.data.replying], [secret.id, "RECALLED", null, [], null, null, [], false]);
    assert.ok(!JSON.stringify(done.data).includes("不该说的话") && !("droppedImages" in done.data), "nothing of it comes back");
    assert.deepEqual(await row(secret.id), { status: "RECALLED", body: null, mentions: [], images: 0, audio: 0 }, "gone from the database, not only from view");
    assert.deepEqual(await turnsOf(await createdAt(secret.id)), ["PASSED"], "the reply not written yet is let go");
    assert.equal(await asOwner("delete from storage.objects where bucket_id = 'media' and name = $1", [pic]), 1,
      "the picture is on no message: its file may be deleted (the API server does, with the Owner's sign-in)");
    const again = await recall(secret.id);
    assert.deepEqual([again.status, again.data.message.status], [200, "RECALLED"], "recalling again answers the same");
    const page = await settle(chat);
    assert.deepEqual([page.items[0]!.id, page.items[0]!.status, page.items[0]!.body], [secret.id, "RECALLED", null], "it keeps its place on the page");
    assert.deepEqual([page.chat.lastMessage?.id, page.chat.lastMessage?.status], [secret.id, "RECALLED"], "and in the chat list");
    assert.equal((await call(0, `chats/${chat}/read`, "PUT", { messageId: secret.id })).status, 200, "it can be read up to");
    passed("recall: the Owner's message goes for good (words, pictures), shows as RECALLED, and the reply not yet written is let go");

    // Not someone else's, not a Companion's, not an action, not after 24 hours.
    const answer = page.items.find(m => m.companionId === A.companion)!;
    assert.equal((await recall(answer.id)).status, 404, "a Companion's message");
    const mine = (await call<ChatSendResult>(0, `chats/${chat}/messages`, "POST", { body: "撤回测试：别人撤不了" })).data.message;
    assert.equal((await recall(mine.id, 1)).status, 404, "another Owner");
    assert.equal((await recall(randomUUID())).status, 404);
    assert.equal((await call(0, `chats/${chat}/messages/nope/recall`, "POST")).status, 400);
    await settle(chat);
    await pool.query("update companion_private.chat_messages set shown_at = now() - interval '25 hours' where id = $1", [mine.id]);
    const late = await recall(mine.id);
    assert.deepEqual([late.status, late.data.code], [409, "NOT_RECALLABLE"], "older than 24 hours");
    await pool.query("update companion_private.chat_messages set shown_at = now() - interval '23 hours' where id = $1", [mine.id]);
    assert.equal((await recall(mine.id)).status, 200, "within 24 hours");
    const tapped = await call<CompanionActionResult>(0, `companions/${A.companion}/actions`, "POST", { action: "WAVE" });
    await settle(chat);
    assert.equal(tapped.status, 201, JSON.stringify(tapped.data));
    assert.equal((await recall(tapped.data.message.id)).status, 409, "an action is not recalled");
    passed("recall: only the Owner's own messages, words not actions, within 24 hours");

    // The Companion: the recalled message is a line saying so, nothing of what it said; a reply under way is refused.
    const said = (await portA.send(chat, "撤回测试：说错了", [], keyHash()) as { message: Message }).message;
    const writing = (await portA.claim(chat))!;
    assert.equal(writing.history.at(-1)?.body, "撤回测试：说错了");
    assert.equal((await recall(said.id)).status, 200);
    assert.equal(await portA.finish(writing.replyId, writing.claimId, "SENT", ["我看到你说错了"]), false, "the reply being written is refused");
    await portA.send(chat, "撤回测试：没事", [], keyHash());
    const next = (await portA.claim(chat))!;
    // (A reply written before the recall stays, and the dev model's replies quote what they answer: only the Owner's lines are checked.)
    const text = JSON.stringify(next.history.filter(h => h.companionId === null));
    assert.ok(!text.includes("不该说的话") && !text.includes("说错了") && !text.includes("别人撤不了") && !JSON.stringify(next).includes(pic));
    const recalledLines = next.history.filter(h => h.body === "（主人撤回了一条消息）");
    assert.ok(recalledLines.length >= 2 && recalledLines.every(h => h.companionId === null && h.action === null && !h.voice && !h.images && !h.share));
    assert.equal(next.history.at(-1)?.body, "撤回测试：没事");
    assert.equal(await portA.finish(next.replyId, next.claimId, "SENT", ["好"]), true);
    await settle(chat);
    passed("recall: the Companion reads （主人撤回了一条消息） in its place, and a reply being written to it is dropped");

    // A voice message loses its recording; the export lists it as recalled without words.
    const spoken = (await portA.sendVoice(chat, "撤回测试：语音", { mime: "audio/mp4", durationMs: 900, bytes: Buffer.from("fake m4a") }, keyHash()) as { message: Message }).message;
    assert.equal((await row(spoken.id)).audio, 1);
    assert.equal((await recall(spoken.id)).status, 200);
    assert.deepEqual(await row(spoken.id), { status: "RECALLED", body: null, mentions: [], images: 0, audio: 0 });
    assert.equal((await fetch(`${bases[0]}/v0/chats/${chat}/messages/${spoken.id}/audio`, { headers: { Authorization: "Bearer chat-0" } })).status, 404);
    await settle(chat);
    const exported = (await pool.query<{ e: { messages: { id: string; body: string | null; recalled: boolean; voice: boolean; images: string[] }[] } }>(
      "select companion_private.export_messages($1, null) as e", [chat])).rows[0]!.e.messages;
    assert.deepEqual(exported.filter(m => [secret.id, spoken.id].includes(m.id)).map(m => [m.body, m.recalled, m.voice, m.images]),
      [[null, true, false, []], [null, true, false, []]]);
    assert.ok(exported.some(m => !m.recalled && m.body === "撤回测试：没事"), "the others as before");
    passed("recall: a voice message loses its recording, and the export shows recalled messages without words");
  }

  // ---- several messages in a row, and speaking while the Companion is (0149) ----
  {
    const chat = direct.data.id;
    type Message = ChatPage["items"][number];
    const send = async (body: string, to = chat, mentions: string[] = []) => (await portA.send(to, body, mentions, keyHash()) as { message: Message }).message;
    const recall = (message: Message) => call<{ replying: boolean }>(0, `chats/${chat}/messages/${message.id}/recall`, "POST");
    const statuses = async (since: Message, to = chat) => (await pool.query<{ status: string; companion_id: string }>(`select status, companion_id from companion_private.chat_messages
      where chat_id = $1 and companion_id is not null and part = 1 and created_at >= $2 order by created_at, id`, [to, since.sentAt])).rows.map(r => r.status);
    /** Answers with the words it was to answer, after what the Owner says meanwhile. */
    const echo = (heard: string[][], meanwhile?: () => Promise<unknown>): ChatReplies => new ChatReplies({ reply: async turn => {
      heard.push(turn.history.filter(h => h.companionId === null && turn.answers!.includes(h.sentAt)).map(h => h.body!));
      if (heard.length === 1) await meanwhile?.();
      return { messages: [`答${heard.length}`] };
    } });
    await settle(chat);

    let heard: string[][] = [];
    const first = await send("在吗");
    await echo(heard, async () => { await send("我今天好累"); await send("想抱抱"); }).drain(chat, portA);
    assert.deepEqual([heard, await statuses(first)], [[["在吗"], ["我今天好累", "想抱抱"]], ["SENT", "PASSED", "SENT"]], "what came while it was writing is answered at once");
    assert.deepEqual((await settle(chat)).items.slice(0, 5).map(m => m.body), ["答2", "答1", "想抱抱", "我今天好累", "在吗"]);

    // Taken back: the last one of several, one of them while the reply is being written, and all of them.
    heard = [];
    const [one, two, three] = [await send("第一句"), await send("第二句"), await send("第三句")];
    const taken = (await portA.claim(chat))!;
    assert.deepEqual([taken.answers, taken.resultIn, taken.history.slice(-3).map(h => h.sentAt)], [[one, two, three].map(m => m.sentAt), false, taken.answers]);
    const spent = await portA.reserve({ replyId: taken.replyId, claimId: taken.claimId, purpose: "REPLY", provider: "test-provider", model: "m-test", pricingVersion: "test/1",
      inputTokens: 100, outputTokens: 50, costMinor: 1, traceId: "chat-recall" }) as { transactionId: string };
    const back = await recall(three);
    assert.deepEqual([back.status, back.data.replying], [200, true], "the other two still wait for an answer");
    assert.equal(await portA.finish(taken.replyId, taken.claimId, "SENT", ["我看到第三句了"]), false, "what was being written had read it");
    assert.equal((await pool.query("select outcome_code from public.compute_ledger_entries where transaction_id = $1 order by sequence desc limit 1", [spent.transactionId])).rows[0]!.outcome_code, "CHAT_ABANDONED");
    // The route starts the writing again by itself (the dev host's own model answers).
    assert.deepEqual((await settle(chat)).items.slice(0, 2).map(m => m.body?.slice(0, 9)), ["收到：「（主人撤回", "（开发环境假回复）"]);
    assert.deepEqual([await statuses(one), (await pool.query("select id from companion_private.chat_messages where chat_id = $1 and status = 'SENT' and created_at = $2 and companion_id is not null and part = 1", [chat, three.sentAt])).rows[0]!.id],
      [["PASSED", "PASSED", "SENT"], taken.replyId]);
    const [alone, both] = [await send("撤一"), await send("撤二")];
    await portA.recall(chat, alone.id);
    assert.equal((await portA.recall(chat, both.id) as { replying: boolean }).replying, false, "nothing left to answer");
    assert.deepEqual(await statuses(alone), ["PASSED", "PASSED"]);
    passed("several messages in a row get one answer; taking one back leaves the answer to the others");

    // In a group: one turn each, and one that has to answer any of them has to answer.
    await setFeature("GROUP_CHAT_CREATE", true); await setFeature("GROUP_CHAT_SEND", true);
    const group = (await portA.open([A.companion, second], "连着说", keyHash()) as Chat).id;
    await putSettings(A.companion, { groupActivity: "NORMAL", companionInteraction: "NONE" });
    await putSettings(second, { groupActivity: "NORMAL", companionInteraction: "NONE" });
    await send("SampleCompanion 在吗", group, [A.companion]);
    const lastOfThem = await send("今天好累", group);
    const mustAnswer = (await portA.claim(group))!;
    assert.deepEqual([mustAnswer.companion.companionId, mustAnswer.optional, mustAnswer.answers!.length], [A.companion, false, 2]);
    await portA.finish(mustAnswer.replyId, mustAnswer.claimId, "SENT", ["在的"]);
    const theOther = (await portA.claim(group))!;
    assert.deepEqual([theOther.companion.companionId, theOther.optional, theOther.answers], [second, true, [lastOfThem.sentAt]], "it was not asked in the first one");
    await portA.finish(theOther.replyId, theOther.claimId, "PASSED", null);
    assert.equal(await portA.claim(group), null);

    // ---- what a group may use up, and saying so ----
    const usedUp = async (calls: number) => pool.query("update public.compute_budgets set settled_calls = $1, reserved_calls = 0 where companion_id = any($2) and period_end > now()", [calls, [A.companion, second]]);
    const before = (await pool.query("select companion_id, settled_calls, settled_cost_minor from public.compute_budgets where companion_id = any($1) and period_end > now()", [[A.companion, second]])).rows;
    const quotaModel: ChatModel = { reply: async (turn, { port }) => {
      const booked = await port.reserve({ replyId: turn.replyId, claimId: turn.claimId, purpose: "REPLY", provider: "test-provider", model: "m-test", pricingVersion: "test/1",
        inputTokens: 100, outputTokens: 50, costMinor: 1, traceId: "chat-group" });
      return booked.decision === "RESERVED" ? { messages: ["还有额度"] } : { failed: "QUOTA" };
    } };
    await send("今天的额度从这里开始记", group, [A.companion, second]);
    await new ChatReplies(quotaModel).drain(group, portA);
    await usedUp(150); // of 200: the last quarter is not for talk nobody has to answer
    const quiet = await send("你们觉得呢", group);
    await new ChatReplies(quotaModel).drain(group, portA);
    assert.deepEqual((await statuses(quiet, group)).sort(), ["FAILED", "PASSED"]);
    const said = (await settle(group)).items;
    assert.deepEqual([said[0]!.companionId, said[0]!.failure, said[0]!.retryable, said[1]!.id], [second, "QUOTA", true, quiet.id], "one of them says why nobody answers: the last one asked");
    // Asked again, asked by name, or one-to-one, there is still some left.
    await portA.retry(group, said[0]!.id);
    await new ChatReplies(quotaModel).drain(group, portA);
    assert.equal((await settle(group)).items[0]!.body, "还有额度");
    await send("Sample 你说", group, [A.companion]);
    await new ChatReplies(quotaModel).drain(group, portA);
    assert.deepEqual([(await settle(group)).items[0]!.companionId, (await settle(group)).items[0]!.body], [A.companion, "还有额度"]);
    // One of them did answer: nothing to explain.
    await pool.query("update public.compute_budgets set settled_calls = 0 where companion_id = $1 and period_end > now()", [A.companion]);
    const answered = await send("还在吗", group);
    await new ChatReplies(quotaModel).drain(group, portA);
    assert.deepEqual([(await statuses(answered, group)).sort(), (await settle(group)).items[0]!.body], [["PASSED", "SENT"], "还有额度"]);
    for (const row of before) await pool.query("update public.compute_budgets set settled_calls = $2, settled_cost_minor = $3 where companion_id = $1 and period_end > now()", [row.companion_id, row.settled_calls, row.settled_cost_minor]);
    passed("a group leaves a quarter of the day to whoever is asked by name and to one-to-one chats, and says so when nobody answers for it");

    // What one message costs in calls: each turn asks the small model first. Three in a row cost what one does.
    await putSettings(A.companion, { companionInteraction: "NORMAL" });
    await putSettings(second, { companionInteraction: "NORMAL" });
    const judged = new ChatCatalog({ defaultModel: "big", decisionModel: "small", providers: { fakep: { kind: "anthropic", apiKeyEnv: "FAKE_KEY" } },
      models: ["big", "small"].map(id => ({ id, name: id, provider: "fakep", model: id, tier: "ECONOMY", inputPerMTok: 1, outputPerMTok: 1, enabled: true })) }, { FAKE_KEY: "k" });
    const calls = { big: 0, small: 0 };
    const talker = new ChatReplies(new PlatformChatModel(judged, async model => { calls[model.model as "big" | "small"] += 1;
      return { text: model.model === "small" ? "是" : "我也这么想", inputTokens: 300, outputTokens: 12, refused: false, cutOff: false }; }));
    await send("一句", group);
    await talker.drain(group, portA);
    assert.deepEqual(calls, { big: 6, small: 6 }, "both answer, then each answers the other twice");
    await settle(group);
    for (const body of ["又一句", "再一句", "还有一句"]) await send(body, group);
    await talker.drain(group, portA);
    assert.deepEqual(calls, { big: 12, small: 12 });

    // ---- one that is stopped is not asked again and again ----
    await putSettings(A.companion, { groupActivity: "ACTIVE", companionInteraction: "NORMAL" });
    await putSettings(second, { groupActivity: "QUIET", companionInteraction: "NORMAL" });
    let asked = 0;
    const stopped = await send("聊聊这个", group);
    for (let t = await portA.claim(group); t !== null; t = await portA.claim(group)) {
      asked += 1;
      // (A server before this one ends such a turn as BLOCKED; this one as PASSED.)
      await portA.finish(t.replyId, t.claimId, t.companion.companionId === second ? "BLOCKED" : "SENT", t.companion.companionId === second ? null : ["我说一句"]);
    }
    assert.deepEqual([asked, await statuses(stopped, group)], [2, ["SENT", "BLOCKED"]], "stopped once, it has nothing new to answer; it was asked fifteen times");
    await portA.remove(group);
    passed("a Companion whose answer to another was stopped is not asked again until there is something new");

    // ---- the Owner speaks while the Companion is still typing out what it wrote ----
    await send("讲个故事");
    const story = (await portA.claim(chat))!;
    await portA.finish(story.replyId, story.claimId, "SENT", ["一", "二", "三", "四"]);
    await pool.query("update companion_private.chat_messages set typing_at = now() + part * interval '5 seconds', shown_at = now() + part * interval '10 seconds' where chat_id = $1 and created_at = (select created_at from companion_private.chat_messages where id = $2) and part > 1 and companion_id is not null", [chat, story.replyId]);
    await pool.query("update companion_private.chat_messages set shown_at = now(), typing_at = null where id = $1", [story.replyId]);
    await call(0, `companions/${A.companion}/actions`, "POST", { action: "PAT_HEAD" });
    assert.equal((await portA.read(chat, null, null) as ChatPage).items.filter(m => ["二", "三", "四"].includes(m.body ?? "")).length, 0, "a pat does not interrupt");
    const notice = (await pool.query<{ id: string }>(`insert into companion_private.push_outbox(owner_id, category, title, body, data, message_id, due_at, expires_at)
      select $1, 'MESSAGE', '家机', '给你发了一条新消息', '{}', id, shown_at + interval '5 seconds', now() + interval '1 hour' from companion_private.chat_messages where chat_id = $2 and body = '四' returning id`, [A.owner, chat])).rows[0]!.id;
    const urgent = await send("停，我有急事问你");
    assert.ok((await pool.query<{ s: number }>("delete from companion_private.push_outbox where id = $1 returning extract(epoch from due_at - now())::float8 as s", [notice])).rows[0]!.s <= 5, "its notification comes as early");
    const now = await portA.read(chat, null, null) as ChatPage;
    assert.deepEqual(now.items.filter(m => m.body !== null).slice(0, 5).map(m => m.body), ["停，我有急事问你", "四", "三", "二", "一"], "the rest is there at once, in order, before what the Owner said");
    const reply = (await portA.claim(chat))!;
    assert.deepEqual(reply.history.filter(h => h.body !== null).slice(-2).map(h => h.body), ["四", "停，我有急事问你"]);
    await portA.finish(reply.replyId, reply.claimId, "SENT", ["你说"]);
    const waited = (await pool.query<{ s: number }>("select extract(epoch from shown_at - $2::timestamptz)::float8 as s from companion_private.chat_messages where id = $1", [reply.replyId, urgent.sentAt])).rows[0]!.s;
    assert.ok(waited < 2, `the answer does not queue behind the rest (${waited} s)`);
    await settle(chat);
    passed("the Owner interrupts: what was still to be shown is shown at once, and the answer follows");
  }

  // Leave the shared development database as other suites expect it.
  await pool.query("delete from companion_private.diary_entries where companion_id in ($1, $2)", [A.companion, second]);
  await pool.query("delete from companion_private.diary_settings");
  await pool.query("delete from companion_private.chats where owner_id = $1", [A.owner]);
  await pool.query("delete from companion_private.chat_settings");
  await pool.query("update public.companions set status = 'DELETED' where id = $1", [second]);
  await pool.query("do $$ begin execute format('alter database %I reset companion.chat_pace', current_database()); end $$");
  console.log(`Chat integration passed (${groups} groups).`);
} finally {
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  await pool.end();
}
