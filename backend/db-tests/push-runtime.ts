import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import { PushSender, type PushJob } from "../src/push/sender.ts";
import type { Chat, ChatPage, PlatformFeatures } from "../../contracts/chat.ts";

// Notifications for the Owners' phones: devices, the outbox and sending (migration 0098), and what became of them (0148).
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
// Reading and typing delays run at 2% of real time here; set before the test's connections open.
const setup = createPgPool(connectionString);
await setup.query("do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '0.02'); end $$");
await setup.end();

const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", subject: "00000000-0000-0000-0000-0000000000b1" };
const servers = [A, B].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `push-${i}` }));
const portA = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const server = new PgOwnerExecutor(pool, null);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Push integration ${groups}: ${name}`); };
const switchesBefore = (await pool.query("select key, enabled from companion_private.feature_switches where key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMPANION_REACH')")).rows as { key: string; enabled: boolean }[];
const setFeature = (key: string, enabled: boolean) => pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, enabled]);

try {
  const bases = await Promise.all(servers.map(s => new Promise<string>(resolve =>
    s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))));
  /** A request as Owner A (0) or B (1). An answer with nothing in it (204) has `data` undefined. */
  async function call<T>(who: 0 | 1, path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer push-${who}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, data: (text === "" ? undefined : JSON.parse(text)) as T };
  }
  /** Reads the chat until no reply is on the way, like the app polling. */
  async function settle(chatId: string): Promise<ChatPage> {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const page = await call<ChatPage>(0, `chats/${chatId}`);
      assert.equal(page.status, 200, JSON.stringify(page.data));
      if (!page.data.chat.replying) return page.data;
      await pause(20);
    }
    throw new Error("replies never finished");
  }
  /** The Owner says something and the Companion (the dev host's fake model) answers. */
  const ownerSays = async (chatId: string, body: string) => {
    assert.equal((await call(0, `chats/${chatId}/messages`, "POST", { body })).status, 201);
    return settle(chatId);
  };
  const phones = async (owner: string) => (await pool.query(`select installation_id as id, platform, token, messages, community_interactions as community,
    companion_activity as companion from companion_private.push_devices where owner_id = $1 order by installation_id`, [owner])).rows as
    { id: string; platform: string; token: string; messages: boolean; community: boolean; companion: boolean }[];
  const outbox = async () => (await pool.query(`select id, owner_id, category, title, body, data, message_id, attempts,
    extract(epoch from due_at - (select shown_at from companion_private.chat_messages m where m.id = q.message_id))::float as wait,
    extract(epoch from expires_at - due_at)::float as life
    from companion_private.push_outbox q order by created_at, id`)).rows as
    { id: string; owner_id: string; category: string; title: string; body: string; data: Record<string, string>; message_id: string; attempts: number; wait: number; life: number }[];
  const claim = async (limit = 10) => (await server.query<{ payload: PushJob[] }>("select public.push_claim($1) as payload", [limit])).rows[0]!.payload;
  const done = async (sent: string[], dead: string[]) =>
    (await server.query<{ payload: unknown }>("select public.push_done($1::uuid[],$2::text[]) as payload", [sent, dead])).rows[0]!.payload;
  /** Everything queued is due now. */
  const dueNow = () => pool.query("update companion_private.push_outbox set due_at = now() - interval '1 second'");
  const empty = () => pool.query("delete from companion_private.push_outbox");
  const token = (name: string) => `ExponentPushToken[${name}]`;
  const register = (who: 0 | 1, phone: string, body: unknown) => call<{ code?: string } | undefined>(who, `push-devices/${phone}`, "PUT", body);
  const name = (await pool.query(`select i.display_name from public.companions c join public.companion_identities i on i.id = c.current_identity_version_id
    where c.id = $1`, [A.companion])).rows[0].display_name as string;

  // ---- the switch starts off; a phone registers, changes its mind, signs out ----
  assert.equal((await pool.query("select enabled from companion_private.feature_switches where key = 'PUSH'")).rows[0].enabled, false, "off until a phone can really be reached");
  assert.equal((await call<PlatformFeatures>(0, "features")).data.push, false);
  assert.deepEqual([(await register(0, "phone-a-0001", { platform: "ios", token: token("a1") })).status, await phones(A.owner)],
    [204, [{ id: "phone-a-0001", platform: "ios", token: token("a1"), messages: true, community: true, companion: true }]], "everything is on at first");
  assert.equal((await register(0, "phone-a-0001", { platform: "android", token: token("a1-new"), preferences: { messages: false, communityInteractions: false } })).status, 204);
  assert.deepEqual(await phones(A.owner), [{ id: "phone-a-0001", platform: "android", token: token("a1-new"), messages: false, community: false, companion: true }],
    "the same phone again: a new token and other preferences");
  assert.equal((await register(0, "phone-a-0001", { platform: "android", token: token("a1-new"), preferences: { messages: true } })).status, 204);
  assert.deepEqual((await phones(A.owner)).map(p => [p.messages, p.community, p.companion]), [[true, false, true]], "a preference left out keeps its value");
  assert.partialDeepStrictEqual([(await register(0, "phone-a-0001", { platform: "ios", token: "not-a-token" })).data, (await register(0, "phone-a-0001", { platform: "web", token: token("x") })).data,
    (await register(0, "bad id", { platform: "ios", token: token("x") })).data], [{ code: "INVALID_PUSH_TOKEN" }, { code: "INVALID_PUSH_DEVICE" }, { code: "INVALID_PUSH_DEVICE" }]);
  assert.equal((await call(1, "push-devices/phone-a-0002", "DELETE")).status, 204, "a phone nobody registered is nothing");
  assert.equal((await phones(A.owner)).length, 1);
  // A signed out without a network; the App says so later, when B is signed in on this phone.
  assert.equal((await call(1, "push-devices/phone-a-0001", "DELETE")).status, 204);
  assert.deepEqual(await phones(A.owner), [], "the phone lets go of whoever registered it");
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1") });
  assert.equal((await call(0, "push-devices/phone-a-0001", "DELETE")).status, 204);
  assert.equal((await call(0, "push-devices/phone-a-0001", "DELETE")).status, 204, "and again");
  assert.deepEqual(await phones(A.owner), []);
  passed("a phone registers, updates its token and preferences, and signs out");

  // ---- a phone belongs to one account at a time; ten phones per Owner ----
  await register(0, "phone-shared-1", { platform: "ios", token: token("shared") });
  await register(0, "phone-a-0002", { platform: "ios", token: token("a2") });
  await register(1, "phone-shared-1", { platform: "ios", token: token("shared-rotated") }); // B signed in on the same installation,
  await register(1, "phone-b-0002", { platform: "ios", token: token("a2") });                // and on A's other phone (same token, the app was reinstalled).
  assert.deepEqual([await phones(A.owner), (await phones(B.owner)).map(p => [p.id, p.token])],
    [[], [["phone-b-0002", token("a2")], ["phone-shared-1", token("shared-rotated")]]], "whoever is signed in now has the phone; the one before gets nothing there");
  await register(1, "phone-b-0003", { platform: "ios", token: token("shared-rotated") });
  assert.deepEqual((await phones(B.owner)).map(p => p.id), ["phone-b-0002", "phone-b-0003"], "one's own token under a new installation replaces the old one");
  await pool.query("delete from companion_private.push_devices");
  for (let n = 1; n <= 11; n += 1) {
    await register(0, `phone-many-${String(n).padStart(2, "0")}`, { platform: "android", token: token(`many-${n}`) });
    await pool.query("update companion_private.push_devices set updated_at = now() - make_interval(mins => $2) where installation_id = $1", [`phone-many-${String(n).padStart(2, "0")}`, 20 - n]);
  }
  assert.deepEqual((await phones(A.owner)).map(p => p.id), Array.from({ length: 10 }, (_, n) => `phone-many-${String(n + 2).padStart(2, "0")}`), "the eleventh pushes out the one unused longest");
  await pool.query("delete from companion_private.push_devices");
  passed("a token or an installation moves to the account that registers it; an Owner keeps ten phones");

  // ---- queueing: only while the switch is on, only for an Owner with a phone that wants messages ----
  const chat = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data;
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1") });
  await register(1, "phone-b-0001", { platform: "android", token: token("b1") });
  let page = await ownerSays(chat.id, "在吗");
  assert.deepEqual(await outbox(), [], "the switch is off: nothing is queued");
  await setFeature("PUSH", true);
  assert.equal((await call<PlatformFeatures>(0, "features")).data.push, true);
  page = await ownerSays(chat.id, "今天怎么样");
  let queued = await outbox();
  assert.equal(queued.length, 1, "one notification for the turn");
  const turnOf = queued[0]!.message_id;
  assert.ok(page.items.some(m => m.id === turnOf && m.companionId === A.companion), "about a message of the Companion's turn");
  assert.deepEqual([queued[0]!.owner_id, queued[0]!.category, queued[0]!.title, queued[0]!.body, queued[0]!.data, queued[0]!.attempts],
    [A.owner, "MESSAGE", name, "给你发了一条新消息", { kind: "REPLY", chatId: chat.id, companionId: A.companion, messageId: turnOf }, 0],
    "the Companion's name and no word of what it said");
  assert.deepEqual([Math.round(queued[0]!.wait), Math.round(queued[0]!.life)], [5, 3595], "a few seconds after the message appears, given up an hour after it");
  assert.deepEqual(await claim(), [], "not due yet");
  await dueNow();
  assert.deepEqual(await claim(), [{ id: queued[0]!.id, title: name, body: "给你发了一条新消息", data: queued[0]!.data,
    devices: [{ provider: "EXPO", token: token("a1"), platform: "ios" }] }], "only the Owner's own phones");
  assert.deepEqual(await claim(), [], "handed out: the server's for two minutes");
  assert.deepEqual(await done([queued[0]!.id], []), { sent: 1, forgotten: 0 });
  assert.deepEqual(await outbox(), []);
  passed("a reply queues one notification, due a few seconds after it appears, for the Owner's phones only");

  // ---- what is never sent: read meanwhile, no phone that wants it, too late, tried three times, the switch off ----
  page = await ownerSays(chat.id, "读了就不用推");
  assert.equal((await outbox()).length, 1);
  assert.equal((await call(0, `chats/${chat.id}/read`, "PUT", { messageId: page.items[0]!.id })).status, 200);
  await dueNow();
  assert.deepEqual([await claim(), await outbox()], [[], []], "the app was open and the Owner read it");
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), preferences: { messages: false } });
  await ownerSays(chat.id, "这台手机不要消息通知");
  assert.deepEqual(await outbox(), [], "no phone wants messages: nothing is queued");
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), preferences: { messages: true } });
  await ownerSays(chat.id, "排上之后手机改了主意");
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), preferences: { messages: false } });
  await dueNow();
  queued = await outbox();
  assert.deepEqual(await claim(), [{ id: queued[0]!.id, title: name, body: "给你发了一条新消息", data: queued[0]!.data, devices: [] }], "nobody to send it to: the server just reports it done");
  await done([queued[0]!.id], []);
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), preferences: { messages: true } });
  await ownerSays(chat.id, "太晚了就算了");
  await pool.query("update companion_private.push_outbox set due_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'");
  assert.deepEqual([await claim(), await outbox()], [[], []], "an hour late is too late");
  await ownerSays(chat.id, "试三次");
  await dueNow();
  for (const attempt of [1, 2, 3]) {
    assert.equal((await claim()).length, 1, `attempt ${attempt}`);
    assert.equal((await outbox())[0]!.attempts, attempt);
    assert.deepEqual(await claim(), [], "not again within two minutes");
    await pool.query("update companion_private.push_outbox set claimed_at = now() - interval '3 minutes'");
  }
  assert.deepEqual([await claim(), await outbox()], [[], []], "three times and never reported back: given up");
  await ownerSays(chat.id, "开关关了");
  await dueNow();
  await setFeature("PUSH", false);
  assert.deepEqual([await claim(), await outbox()], [[], []], "the switch off throws away what was waiting");
  await setFeature("PUSH", true);
  passed("nothing is sent that was read, is unwanted, is too late, failed three times, or waited while the switch went off");

  // ---- a message of its own, a reminder, and no group chats ----
  const ownTurn = async (chatId: string, kind: "SELF" | "REMINDER") => {
    const id = (await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
      values ($1, $2, 'PENDING', $3, true) returning id`, [chatId, A.companion, kind])).rows[0].id as string;
    await pool.query("update companion_private.chat_messages set status = 'SENT', body = '在吗', shown_at = now() where id = $1", [id]);
    return id;
  };
  const greeting = await ownTurn(chat.id, "SELF");
  assert.deepEqual((await outbox()).map(q => [q.body, q.data.kind, q.message_id]), [["给你发了一条新消息", "GREETING", greeting]]);
  await empty();
  await setFeature("COMPANION_REACH", true);
  page = await ownerSays(chat.id, "过会儿提醒我喝水");
  const promised = page.items.find(m => m.reminder != null)!;
  await empty();
  await pool.query("update companion_private.chat_reminders set due_at = now() - interval '1 minute' where id = $1", [promised.reminder!.id]);
  const replies = new ChatReplies(devChatModel);
  assert.equal(await new BackgroundScheduler({ server, portFor: () => portA, due: "chat_reminder_due", what: "reminder", platform: true,
    write: (id, port) => replies.reachOut(id, port) }).round(), 1);
  page = await settle(chat.id);
  assert.equal(page.items[0]!.reach, "REMINDER");
  assert.deepEqual((await outbox()).map(q => [q.title, q.body, q.data.kind]), [[name, `提醒你：${promised.reminder!.note}`, "REMINDER"]], "a reminder says what it is about");
  await empty();
  await setFeature("GROUP_CHAT_CREATE", true);
  await setFeature("GROUP_CHAT_SEND", true);
  const group = (await pool.query("insert into companion_private.chats(owner_id, title) values ($1, '一家人') returning id", [A.owner])).rows[0].id as string;
  await ownTurn(group, "SELF");
  assert.deepEqual(await outbox(), [], "group chats are not notified yet");
  await pool.query("delete from companion_private.chats where id = $1", [group]);
  // A reply is never lost for its notification: with the outbox unusable the reply is still written.
  await pool.query("alter table companion_private.push_outbox add constraint push_outbox_broken check (false) not valid");
  page = await ownerSays(chat.id, "推送坏了也要能回话");
  await pool.query("alter table companion_private.push_outbox drop constraint push_outbox_broken");
  assert.ok(page.items[0]!.companionId === A.companion && page.items[0]!.status === "SENT");
  assert.deepEqual(await outbox(), []);
  passed("its own messages and reminders are notified, group chats are not, and a broken outbox costs no reply");

  // ---- a chat muted on one phone: nothing there but reminders; the Owner's other phone still rings ----
  const mutedOn = async (phone: string) => (await pool.query("select muted_chats from companion_private.push_devices where installation_id = $1", [phone])).rows[0].muted_chats as string[];
  await register(0, "phone-a-0003", { platform: "android", token: token("a3") });
  assert.equal((await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), mutedChats: [chat.id.toUpperCase()] })).status, 204);
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1") });
  assert.deepEqual([await mutedOn("phone-a-0001"), await mutedOn("phone-a-0003")], [[chat.id], []], "an app that does not send the list keeps what is stored");
  const heard = async () => { await dueNow(); const jobs = await claim(); await empty(); return jobs.map(job => [(job.data as { kind: string }).kind, job.devices.map(d => d.token)]); };
  await ownerSays(chat.id, "这个会话设了免打扰");
  assert.deepEqual(await heard(), [["REPLY", [token("a3")]]]);
  await ownTurn(chat.id, "REMINDER");
  assert.deepEqual(await heard(), [["REMINDER", [token("a1"), token("a3")]]], "what was asked for comes all the same");
  const conversation = randomUUID();
  const dm = () => pool.query(`insert into companion_private.push_outbox(owner_id, category, title, body, data, due_at, expires_at)
    values ($1, 'MESSAGE', '小光', '给你发了一条私信', $2, now(), now() + interval '1 hour')`, [A.owner, { kind: "DM", conversationId: conversation, messageId: randomUUID() }]);
  await dm();
  assert.deepEqual(await heard(), [["DM", [token("a1"), token("a3")]]]);
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), mutedChats: [conversation] });
  await dm();
  assert.deepEqual(await heard(), [["DM", [token("a3")]]], "a private conversation too");
  await ownerSays(chat.id, "又打开了");
  assert.deepEqual(await heard(), [["REPLY", [token("a1"), token("a3")]]], "the list replaces the one before");
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), mutedChats: [] });
  assert.partialDeepStrictEqual([await mutedOn("phone-a-0001"), (await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), mutedChats: ["x"] })).data], [[], { code: "INVALID_PUSH_DEVICE" }]);
  passed("a chat or private conversation muted on a phone is not notified there, except for reminders");

  // ---- a sign-in ended somewhere else (the password was changed): that phone, perhaps lost, is sent nothing more ----
  const signIn = (await pool.query("insert into auth.sessions(user_id) values ($1) returning id", [A.subject])).rows[0].id as string;
  await pool.query("update companion_private.push_devices set session_id = $1 where installation_id = 'phone-a-0003'", [signIn]);
  await dm();
  assert.deepEqual(await heard(), [["DM", [token("a1"), token("a3")]]], "while it stands");
  await pool.query("delete from auth.sessions where id = $1", [signIn]);
  await dm();
  assert.deepEqual(await heard(), [["DM", [token("a1")]]], "the phone that named no sign-in is still told");
  await call(0, "push-devices/phone-a-0003", "DELETE");
  passed("a phone whose sign-in was ended elsewhere gets no more notifications");

  // ---- 官方对话: the team answers, the system writes ----
  const thread = (await pool.query("insert into companion_private.feedback(owner_id) values ($1) on conflict (owner_id) do update set updated_at = now() returning id", [A.owner])).rows[0].id as string;
  const writes = (author: "OWNER" | "TEAM" | "NOTICE") => pool.query(`insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values ($1, $2, case when $2 <> 'OWNER' then 'x' end, '不该出现在锁屏上的话')`, [thread, author]);
  for (const author of ["OWNER", "TEAM", "NOTICE"] as const) await writes(author);
  assert.deepEqual((await outbox()).map(q => [q.owner_id, q.category, q.title, q.body, q.data, q.life]).sort((x, y) => String(x[3]).localeCompare(String(y[3]), "zh")),
    [["客服回复了你", 86395], ["有一条系统通知", 86395]].sort((x, y) => String(x[0]).localeCompare(String(y[0]), "zh")).map(([says, life]) => [A.owner, "MESSAGE", "官方对话", says, { kind: "SUPPORT" }, life]),
    "one each, never the words, for a day; the Owner's own message none");
  assert.deepEqual((await heard()).map(job => job[1]), [[token("a1")], [token("a1")]]);
  await writes("TEAM");
  assert.equal((await call(0, "support/read", "PUT", {})).status, 200);
  assert.deepEqual([await heard(), await outbox()], [[], []], "read in the app before it was sent");
  await pool.query("alter table companion_private.push_outbox add constraint push_outbox_broken check (false) not valid");
  await writes("TEAM");
  await pool.query("alter table companion_private.push_outbox drop constraint push_outbox_broken");
  await setFeature("PUSH", false);
  await writes("TEAM");
  assert.deepEqual([(await pool.query("select count(*)::int as n from companion_private.feedback_messages where feedback_id = $1 and author = 'TEAM'", [thread])).rows[0].n, await outbox()], [4, []],
    "an answer is never lost for its notification; none is queued while the switch is off");
  await setFeature("PUSH", true);
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), preferences: { messages: false } });
  await writes("TEAM");
  assert.deepEqual(await outbox(), [], "no phone wants messages");
  await register(0, "phone-a-0001", { platform: "ios", token: token("a1"), preferences: { messages: true } });
  await pool.query("delete from companion_private.feedback where id = $1", [thread]);
  passed("an answer from the team or a system notice is notified without its words, unless it was read by then");

  // ---- the sender: Expo takes them, and a phone Expo no longer knows is forgotten ----
  await register(0, "phone-a-0002", { platform: "android", token: token("a2-gone") });
  await ownerSays(chat.id, "发出去");
  await dueNow();
  const sentTo: Record<string, unknown>[] = []; const logs: string[] = [];
  const expo = (async (_url: string, init: { body: string }) => {
    const messages = JSON.parse(init.body) as Record<string, unknown>[];
    sentTo.push(...messages);
    return { status: 200, json: async () => ({ data: messages.map(m => String(m.to).includes("gone")
      ? { status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } } : { status: "ok", id: randomUUID() }) }) };
  }) as unknown as typeof fetch;
  const sender = new PushSender({ server, fetch: expo, log: message => logs.push(message) });
  assert.equal(await sender.round(), 1);
  assert.deepEqual(sentTo.map(m => [m.to, m.title, m.body, (m.data as { kind: string }).kind]),
    [[token("a1"), name, "给你发了一条新消息", "REPLY"], [token("a2-gone"), name, "给你发了一条新消息", "REPLY"]]);
  assert.deepEqual([await outbox(), (await phones(A.owner)).map(p => p.id), logs], [[], ["phone-a-0001"], []], "sent, and the dead phone is gone");
  assert.equal(await sender.round(), 0);
  passed("the sender hands due notifications to Expo, reports them done and forgets dead phones");

  // ---- what became of them: Expo's receipts, a while later (migration 0148) ----
  const tickets = async () => (await pool.query("select id, owner_id as owner, installation_id as phone, token, platform from companion_private.push_tickets order by id")).rows as { id: string; owner: string; phone: string; token: string; platform: string }[];
  // Over all days: what is moved back below counts for the day before when this runs just after midnight (UTC).
  const counts = async () => (await pool.query("select platform, stage, result, sum(n)::int as n from companion_private.push_results group by platform, stage, result order by platform, stage, result")).rows.map(r => `${r.platform} ${r.stage} ${r.result} ${r.n}`);
  const due = async (limit = 300) => (await server.query<{ payload: string[] }>("select public.push_receipts_due($1) as payload", [limit])).rows[0]!.payload;
  const later = (what: string) => pool.query(`update companion_private.push_tickets set sent_at = sent_at - $1::interval, check_at = check_at - $1::interval`, [what]);
  assert.deepEqual((await tickets()).map(t => [t.owner, t.phone, t.token, t.platform]), [[A.owner, "phone-a-0001", token("a1"), "ios"]], "one Expo took; the dead one has no ticket");
  assert.deepEqual(await counts(), ["android SEND DeviceNotRegistered 1", "ios SEND OK 1"]);
  assert.deepEqual([await due(), await sender.receipts()], [[], 0], "not in the first quarter of an hour");
  await later("16 minutes");
  const [ticket] = await tickets();
  assert.deepEqual(await due(0), []);
  assert.deepEqual([await due(), await due()], [[ticket!.id], []], "handed out once, then not for half an hour");

  // Three more phones: one gone, one gone but registered again since, one that Google takes messages for. And one Expo never tells about.
  await pool.query("delete from companion_private.push_tickets; delete from companion_private.push_results");
  const names = ["back", "fine", "gone", "mute"];
  for (const [i, one] of names.entries()) await register(0, `phone-r-000${i}`, { platform: "android", token: token(one) });
  await pool.query("update companion_private.push_devices set updated_at = now() - interval '1 day' where installation_id like 'phone-r-%'");
  await empty();
  const said = (one: string) => `ticket-${one}-1`;
  assert.deepEqual((await server.query<{ payload: unknown }>("select public.push_done('{}', '{}', $1::jsonb) as payload",
    [JSON.stringify([...names.map(one => ({ token: token(one), id: said(one) })), { token: token("fine") }, { token: token("nobody"), id: "ticket-nobody-1" }, { token: token("mute"), error: "MessageTooBig" }])])).rows[0]!.payload,
    { sent: 0, forgotten: 0 });
  assert.deepEqual((await tickets()).map(t => t.id), names.map(said), "a phone nobody has, or a message without a number, leaves none");
  assert.deepEqual(await counts(), ["android SEND MessageTooBig 1", "android SEND OK 5"]);
  await later("20 minutes");
  await register(0, "phone-r-0000", { platform: "android", token: token("back") });
  const asked: string[][] = [];
  const later_ = new PushSender({ server, log: message => logs.push(message), fetch: (async (_url: string, init: { body: string }) => {
    asked.push((JSON.parse(init.body) as { ids: string[] }).ids);
    return { status: 200, json: async () => ({ data: { [said("back")]: { status: "error", details: { error: "DeviceNotRegistered" } }, [said("fine")]: { status: "ok" },
      [said("gone")]: { status: "error", details: { error: "DeviceNotRegistered" } } } }) };
  }) as unknown as typeof fetch });
  assert.equal(await later_.receipts(), 3);
  assert.deepEqual([asked, logs], [[names.map(said)], []]);
  assert.deepEqual((await phones(A.owner)).map(p => p.id), ["phone-a-0001", "phone-r-0000", "phone-r-0001", "phone-r-0003"], "gone is forgotten; the one that registered again since is not");
  assert.deepEqual((await tickets()).map(t => t.id), [said("mute")]);
  assert.deepEqual(await counts(), ["android RECEIPT DeviceNotRegistered 2", "android RECEIPT OK 1", "android SEND MessageTooBig 1", "android SEND OK 5"]);
  assert.deepEqual((await server.query<{ payload: unknown }>("select public.push_receipts_done($1::jsonb) as payload", [JSON.stringify([{ id: said("fine") }, { id: "never-heard-of" }])])).rows[0]!.payload,
    { settled: 0, forgotten: 0 }, "the same answer again counts for nothing");
  await later("25 hours");
  assert.deepEqual([await due(), await tickets()], [[], []], "Expo has forgotten it by now");
  const settledOn = (await pool.query("select n from companion_private.push_results where stage = 'RECEIPT' and result = 'NONE'")).rows;
  assert.deepEqual(settledOn, [{ n: 1 }]);
  // A phone that signs out takes its tickets with it.
  await server.query("select public.push_done('{}', '{}', $1::jsonb) as payload", [JSON.stringify([{ token: token("fine"), id: said("fine") }])]);
  assert.equal((await tickets()).length, 1);
  assert.equal((await call(0, "push-devices/phone-r-0001", "DELETE")).status, 204);
  assert.deepEqual(await tickets(), []);
  // Words the tables do not take cost nobody else a ticket.
  const report = async (sent: string[], results: unknown[]) => (await server.query<{ payload: unknown }>("select public.push_done($1::uuid[], '{}', $2::jsonb) as payload", [sent, JSON.stringify(results)])).rows[0]!.payload;
  assert.deepEqual(await report([], [{ token: token("a1"), error: "不是一个词：推送" }, { token: token("a1"), id: "短" }, { token: token("a1"), id: "ticket-a1-2" }]), { sent: 0, forgotten: 0 });
  assert.deepEqual((await tickets()).map(t => t.id), ["ticket-a1-2"]);
  assert.ok((await counts()).includes("ios SEND unknown reason 1"));
  // Several messages to a phone that turns out to be gone: every answer counts, also the one of a message it still got.
  await register(0, "phone-r-0009", { platform: "android", token: token("many") });
  await pool.query("update companion_private.push_devices set updated_at = now() - interval '1 day' where installation_id = 'phone-r-0009'");
  const before = await counts();
  await report([], ["many-1", "many-2", "many-3"].map(one => ({ token: token("many"), id: said(one) })));
  assert.deepEqual((await server.query<{ payload: unknown }>("select public.push_receipts_done($1::jsonb) as payload", [JSON.stringify([{ id: said("many-1"), error: "DeviceNotRegistered" },
    { id: said("many-2"), error: "DeviceNotRegistered" }, { id: said("many-3") }, { id: said("many-3") }])])).rows[0]!.payload, { settled: 3, forgotten: 1 });
  const gained = (await counts()).filter(line => !before.includes(line) && line.includes("RECEIPT"));
  assert.deepEqual(gained, ["android RECEIPT DeviceNotRegistered 4", "android RECEIPT OK 2"]);
  // A message reported while the receipts of the same phone are being settled keeps its ticket, and does not wait.
  const settling = await pool.connect();
  try {
    await settling.query("begin");
    await settling.query("select public.push_receipts_done($1::jsonb)", [JSON.stringify([{ id: "ticket-a1-2" }])]);
    await report([], [{ token: token("a1"), id: "ticket-a1-5" }]);
    await settling.query("rollback");
  } finally { settling.release(); }
  assert.deepEqual((await tickets()).map(t => t.id), ["ticket-a1-2", "ticket-a1-5"]);
  await pool.query("delete from companion_private.push_tickets where id = 'ticket-a1-5'");
  // Counting that fails must not make a notification go out again; and the server before this one says nothing of results.
  await ownerSays(chat.id, "记不下来也算发了");
  assert.equal((await outbox()).length, 1);
  await pool.query("alter table companion_private.push_results add constraint push_results_broken check (false) not valid; alter table companion_private.push_tickets add constraint push_tickets_broken check (false) not valid");
  assert.deepEqual(await report([(await outbox())[0]!.id], [{ token: token("a1"), id: "ticket-a1-3" }]), { sent: 1, forgotten: 0 });
  await pool.query("alter table companion_private.push_results drop constraint push_results_broken; alter table companion_private.push_tickets drop constraint push_tickets_broken");
  // A phone somebody is changing at this moment is waited for by neither side: its receipt is asked for again later.
  await later("16 minutes");
  const busy = await pool.connect();
  try {
    await busy.query("begin");
    await busy.query("select 1 from companion_private.push_devices where installation_id = 'phone-a-0001' for update");
    assert.deepEqual((await server.query<{ payload: unknown }>("select public.push_receipts_done($1::jsonb) as payload", [JSON.stringify([{ id: "ticket-a1-2" }])])).rows[0]!.payload, { settled: 0, forgotten: 0 });
    assert.deepEqual(await report([], [{ token: token("a1"), id: "ticket-a1-4" }]), { sent: 0, forgotten: 0 });
    await busy.query("commit");
  } finally { busy.release(); }
  assert.deepEqual((await tickets()).map(t => t.id), ["ticket-a1-2"]);
  assert.deepEqual((await server.query<{ payload: unknown }>("select public.push_receipts_done($1::jsonb) as payload", [JSON.stringify([{ id: "ticket-a1-2" }])])).rows[0]!.payload, { settled: 1, forgotten: 0 });
  await ownerSays(chat.id, "旧服务器也照常");
  assert.deepEqual(await done([(await outbox())[0]!.id], [token("back")]), { sent: 1, forgotten: 1 });
  assert.deepEqual(await outbox(), []);
  const shown = (await pool.query("select companion_admin.push_results() as r")).rows[0].r as { on: boolean; phones: number; waiting: number; results: { stage: string; result: string; n: number }[] };
  assert.deepEqual([shown.on, shown.phones, shown.waiting], [true, (await phones(A.owner)).length + (await phones(B.owner)).length, 0]);
  assert.equal(shown.results.filter(r => r.stage === "SEND" && r.result === "OK").reduce((all, r) => all + r.n, 0), 13);
  await pool.query("update companion_private.push_results set day = day - 7");
  assert.deepEqual((await pool.query("select companion_admin.push_results() as r")).rows[0].r.results, [], "the last seven days only");
  await pool.query("delete from companion_private.push_devices where installation_id like 'phone-r-%'; delete from companion_private.push_results");
  passed("receipts are asked for after a quarter of an hour, forget the phones that are gone, are counted per day, and end after a day");

  // ---- an account that is suspended or closed is told nothing ----
  assert.equal((await phones(B.owner)).length, 1);
  await pool.query("update public.owners set status = 'SUSPENDED' where id = $1", [B.owner]);
  assert.deepEqual(await phones(B.owner), [], "its phones are forgotten");
  await pool.query("update public.owners set status = 'ACTIVE' where id = $1", [B.owner]);
  assert.equal((await phones(A.owner)).length, 1, "nobody else's");
  // A registration that was already on its way when the account was suspended does not slip in behind it.
  const operator = await pool.connect();
  let late: ReturnType<typeof register>;
  try {
    await operator.query("begin");
    await operator.query("update public.owners set status = 'SUSPENDED' where id = $1", [B.owner]);
    late = register(1, "phone-b-0009", { platform: "ios", token: token("b9") }); // still sees an active account, and waits for the row
    await pause(300);
    await operator.query("commit");
  } finally {
    operator.release();
  }
  assert.equal((await late).status, 403);
  assert.deepEqual(await phones(B.owner), []);
  await pool.query("update public.owners set status = 'ACTIVE' where id = $1", [B.owner]);
  passed("a suspended account's phones are forgotten, and none registers behind the suspension");

  // ---- not reachable around the API server ----
  const direct = await pool.connect();
  try {
    await direct.query("begin");
    await direct.query("set local role authenticated");
    await direct.query("select set_config('request.jwt.claim.sub', $1, true)", [A.subject]);
    for (const sql of ["select * from companion_private.push_devices", "select * from companion_private.push_outbox", "select public.push_claim(10)",
      "select public.push_done('{}', '{}')", "select public.push_receipts_due(10)", "select public.push_receipts_done('[]')",
      "select * from companion_private.push_tickets", "select * from companion_private.push_results"]) {
      await direct.query("savepoint s");
      await assert.rejects(direct.query(sql), /permission denied/, sql);
      await direct.query("rollback to savepoint s");
    }
  } finally {
    await direct.query("rollback");
    direct.release();
  }
  passed("devices, the outbox and the sender's functions are not reachable by signed-in users directly");
} finally {
  // Leave the shared development database as other suites expect it.
  await pool.query("alter table companion_private.push_outbox drop constraint if exists push_outbox_broken");
  await pool.query("alter table companion_private.push_results drop constraint if exists push_results_broken; alter table companion_private.push_tickets drop constraint if exists push_tickets_broken");
  await pool.query("delete from companion_private.chats where owner_id = $1", [A.owner]);
  await pool.query("delete from companion_private.chat_settings");
  await pool.query("delete from companion_private.push_devices");
  await pool.query("delete from companion_private.push_results");
  await pool.query("delete from companion_private.push_outbox");
  await pool.query("update public.owners set status = 'ACTIVE' where id = $1 and status = 'SUSPENDED'", [B.owner]);
  await setFeature("PUSH", false);
  for (const { key, enabled } of switchesBefore) await setFeature(key, enabled);
  await pool.query("do $$ begin execute format('alter database %I reset companion.chat_pace', current_database()); end $$");
  await Promise.all(servers.map(s => new Promise(resolve => s.close(resolve))));
  await pool.end();
}
console.log(`Push integration passed (${groups} groups).`);
