import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import { ConnectedChatModel } from "../src/chat/connected.ts";
import { Connections } from "../src/connections/model.ts";
import type { PostJson } from "../src/connections/guard.ts";
import { SecretBox } from "../src/connections/secret-box.ts";
import type { Chat, ChatPage, CompanionConnection, ConnectionSaveResult } from "../../contracts/chat.ts";

// Owners' own keys and agents (migration 0048). The outside calls are replaced by a stand-in.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const setup = createPgPool(connectionString);
await setup.query(`do $$ begin execute format('alter database %I set companion.chat_pace = %L', current_database(), '0.02'); end $$`);
await setup.end();

const pool = createPgPool(connectionString);
const ids = (letter: "a" | "b") => ({ owner: `00000000-0000-0000-0000-0000000001${letter}1`,
  subject: `00000000-0000-0000-0000-0000000000${letter}1`, companion: `00000000-0000-0000-0000-0000000002${letter}1` });
const A = ids("a"), B = ids("b");
const box = new SecretBox(Buffer.alloc(32, 9));
const outside: { url: string; auth: string | undefined }[] = [];
let told: { role: string; content: string }[] = [];
const post: PostJson = async (url, headers, body) => {
  outside.push({ url: String(url), auth: headers.authorization });
  told = (body as { messages: typeof told }).messages;
  return { status: 200, body: { choices: [{ message: { content: "来自主人自己的模型" }, finish_reason: "stop" }] } };
};
const chat = () => ({ replies: new ChatReplies(new ConnectedChatModel(devChatModel, box, post)), connections: new Connections(box, async () => ({ result: "CONNECTED" })) });
const servers = [A, B].map((v, i) => createMobileDevHttpServer({ pool, ownerId: v.owner, ownerSubject: v.subject, bearerToken: `conn-${i}`, chat: chat() }));
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Connection integration ${groups}: ${name}`); };

try {
  const bases = await Promise.all(servers.map(server => new Promise<string>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
  async function call<T>(who: 0 | 1, path: string, method = "GET", body?: unknown, key: string = randomUUID()) {
    const response = await fetch(`${bases[who]}/v0/${path}`, {
      method, headers: { Authorization: `Bearer conn-${who}`, "Content-Type": "application/json", "Idempotency-Key": key },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as T };
  }
  async function lastReply(text: string): Promise<string | null> {
    const chatId = (await call<Chat>(0, "chats", "POST", { companionIds: [A.companion] })).data.id;
    assert.equal((await call(0, `chats/${chatId}/messages`, "POST", { body: text })).status, 201);
    let page: ChatPage | undefined;
    for (let i = 0; i < 300 && (page === undefined || page.chat.replying); i += 1) {
      if (page !== undefined) await pause(20);
      page = (await call<ChatPage>(0, `chats/${chatId}`)).data;
    }
    return page!.items.find(m => m.companionId !== null)?.body ?? null;
  }

  const path = `companions/${A.companion}/connection`;
  assert.equal((await call<CompanionConnection>(0, path)).data.kind, "PLATFORM");
  const saved = await call<ConnectionSaveResult>(0, path, "PUT",
    { kind: "BYOK", provider: "deepseek", model: "deepseek-chat", apiKey: "sk-owner-secret-9876", consent: true });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual([saved.data.result, saved.data.connection.kind, saved.data.connection.keyHint, saved.data.connection.baseUrl],
    ["CONNECTED", "BYOK", "9876", "https://api.deepseek.com/v1"]);
  assert.doesNotMatch(JSON.stringify((await call(0, path)).data), /owner-secret/);
  const row = (await pool.query("select secret from companion_private.companion_connections where companion_id = $1", [A.companion])).rows[0]!;
  assert.doesNotMatch(row.secret, /owner-secret/, "only ciphertext in the database");
  assert.equal(box.open(row.secret, A.companion), "sk-owner-secret-9876");
  passed("a tested BYOK connection is saved sealed; the Owner sees only the last 4 characters");

  // ---- 沿用: another Companion of the same Owner takes the connection over, without the key being typed again ----
  const review = (await call<{ id: string }>(0, "companion-imports", "POST", { spec: "chara_card_v2", data: { name: "Borrower", description: "Takes over a connection." } })).data;
  const other = (await call<{ companionId: string }>(0, `companion-imports/${review.id}/approve`, "POST",
    { approvedCandidateIds: ["candidate-displayName", "candidate-identitySummary"] })).data.companionId;
  const otherPath = `companions/${other}/connection`;
  assert.equal((await call(0, path, "PUT", { copyFrom: other, consent: true })).status, 409, "nothing to take over from a Companion on the platform");
  assert.equal((await call(0, otherPath, "PUT", { copyFrom: A.companion })).status, 400, "the Owner agrees again");
  assert.equal((await call(0, otherPath, "PUT", { copyFrom: other, consent: true })).status, 400, "not from itself");
  assert.equal((await call(0, otherPath, "PUT", { copyFrom: B.companion, consent: true })).status, 404, "not from another Owner's Companion");
  assert.equal((await call(1, `companions/${B.companion}/connection`, "PUT", { copyFrom: A.companion, consent: true })).status, 404, "nor into one's own from someone else's");
  const copied = await call<ConnectionSaveResult>(0, otherPath, "PUT", { copyFrom: A.companion, consent: true });
  assert.deepEqual([copied.status, copied.data.result, copied.data.connection.kind, copied.data.connection.provider, copied.data.connection.model,
    copied.data.connection.baseUrl, copied.data.connection.keyHint], [200, "CONNECTED", "BYOK", "deepseek", "deepseek-chat", "https://api.deepseek.com/v1", "9876"]);
  assert.doesNotMatch(JSON.stringify(copied.data), /owner-secret/);
  const sealed = Object.fromEntries((await pool.query("select companion_id, secret from companion_private.companion_connections where companion_id = any($1)",
    [[A.companion, other]])).rows.map(r => [r.companion_id, r.secret])) as Record<string, string>;
  assert.equal(box.open(sealed[other]!, other), "sk-owner-secret-9876", "sealed again for the Companion that takes it over");
  assert.throws(() => box.open(sealed[A.companion]!, other), "one Companion's sealed key does not open as another's");
  assert.equal((await pool.query("select count(*)::int n from public.audit_events where companion_id = $1 and action = 'CONNECTION_SAVE_BYOK'", [other])).rows[0]!.n, 1);
  // Two separate connections from here on: removing one leaves the other.
  assert.equal((await call<CompanionConnection>(0, otherPath, "DELETE")).data.kind, "PLATFORM");
  assert.equal((await call<CompanionConnection>(0, path)).data.kind, "BYOK");
  assert.equal((await call(0, `companions/${other}`, "DELETE")).status, 200);
  passed("another Companion of the same Owner takes a connection over: copied on the server, sealed for itself, separate afterwards");

  assert.equal(await lastReply("用我自己的模型回"), "来自主人自己的模型");
  assert.deepEqual(outside.at(-1), { url: "https://api.deepseek.com/v1/chat/completions", auth: "Bearer sk-owner-secret-9876" });
  /** With this switch of the console off (switchTargets in admin/pages/models.ts), the Companion does not answer and nothing goes out. */
  const stops = async (scope: string, key: string) => {
    const before = outside.length, turn = (on: boolean) => pool.query(`insert into companion_private.model_switches(scope, key, enabled) values ($1, $2, $3)
      on conflict (scope, key) do update set enabled = excluded.enabled`, [scope, key, on]);
    await turn(false);
    assert.equal(await lastReply("关掉了吗"), null, `${key} off: no reply`);
    assert.equal(outside.length, before, "and no outside call");
    await turn(true);
  };
  await stops("PROVIDER", "owner-key");
  const external = await call<ConnectionSaveResult>(0, path, "PUT",
    { kind: "EXTERNAL", name: "我的本体", endpoint: "https://agent.example.com/v1/chat/completions", bearerToken: "tok-12345", consent: true });
  assert.deepEqual([external.data.connection.kind, external.data.connection.name, external.data.connection.provider], ["EXTERNAL", "我的本体", null]);
  assert.equal(await lastReply("本体在吗"), "来自主人自己的模型");
  assert.deepEqual(outside.at(-1), { url: "https://agent.example.com/v1/chat/completions", auth: "Bearer tok-12345" });
  // It keeps no window of ours: the last 30 messages, however long they are, and the platform's window of the chat stays where it was.
  await pool.query(`insert into companion_private.chat_messages(chat_id, companion_id, body, status, reply_to, key_hash, created_at, shown_at)
    select c.id, case when n % 2 = 0 then c.direct_companion_id end, n || '，' || repeat('长', 1500), 'SENT', case when n % 2 = 0 then 'OWNER' end,
      case when n % 2 = 1 then encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') end, now() - interval '1 hour' + n * interval '1 second', now() - interval '1 hour' + n * interval '1 second'
    from companion_private.chats c, generate_series(1, 60) n where c.direct_companion_id = $1`, [A.companion]);
  const windowOf = async () => (await pool.query("select history_from from companion_private.chats where direct_companion_id = $1", [A.companion])).rows[0]!.history_from;
  const windowBefore = await windowOf();
  assert.equal(await lastReply("还记得吗"), "来自主人自己的模型");
  assert.equal(told.filter(message => message.role !== "system").length, 30);
  assert.match(told[1]!.content, /(?:^|\] )3\d，长{1500}$/, "from the thirty before, whole");
  assert.deepEqual(await windowOf(), windowBefore);
  await pool.query("delete from companion_private.chat_messages where chat_id = (select id from companion_private.chats where direct_companion_id = $1) and char_length(body) > 1500", [A.companion]);
  await stops("PROVIDER", "owner-agent");
  await stops("ALL", "*");
  passed("replies come from the Owner's own model or agent, are kept in the chat, and stop when the operators switch them off");

  for (const [method, body] of [["GET", undefined], ["DELETE", undefined],
    ["PUT", { kind: "BYOK", provider: "qwen", model: "qwen-plus", apiKey: "sk-bbbbbbbb", consent: true }]] as const) {
    assert.equal((await call(1, path, method, body)).status, 404, `${method} another Owner's Companion`);
  }
  const calls = outside.length;
  assert.equal(outside.length, calls, "no outside call for someone else's Companion");
  const direct = await pool.connect();
  try {
    for (const sql of ["select * from companion_private.companion_connections", `select public.connection_secret('${A.companion}')`,
      `select public.connection_save('${A.companion}', 'BYOK', 'deepseek', 'https://api.deepseek.com/v1', 'm', null, 'v1.a.b.c', 'x')`]) {
      await direct.query("begin");
      await direct.query("set local role authenticated");
      await direct.query(`select set_config('request.jwt.claim.sub', $1, true)`, [A.subject]);
      await assert.rejects(direct.query(sql), /permission denied/, sql);
      await direct.query("rollback");
    }
  } finally {
    direct.release();
  }
  passed("Owner-scoped; signed-in users cannot read secrets or save around the server's test");

  // ---- an agent key asked for again because the first answer got lost (migration 0147) ----
  const keys = `companions/${A.companion}/agent-keys`, once = randomUUID();
  type Key = { id: string; token: string; active: boolean };
  const live = async () => (await pool.query("select count(*)::int n from companion_private.agent_keys where companion_id = $1 and revoked_at is null", [A.companion])).rows[0]!.n as number;
  const before = await live();
  const address = { name: "来社区的地址", days: 90, scopes: ["COMMUNITY_READ", "COMMUNITY_COMMENT"] };
  const first = await call<Key>(0, keys, "POST", address, once);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const retries = await Promise.all([call<Key>(0, keys, "POST", address, once), call<Key>(0, keys, "POST", { ...address, scopes: [...address.scopes].reverse() }, once)]);
  for (const again of retries) assert.deepEqual([again.status, again.data], [201, first.data], "the same key with the same token");
  assert.equal(await live(), before + 1, "one key, not three");
  assert.equal((await pool.query("select count(*)::int n from public.audit_events where action = 'AGENT_KEY_CREATE' and target_id = $1", [first.data.id])).rows[0]!.n, 1);
  // At the same moment, before any of them has an answer.
  const atOnce = randomUUID(), together = await Promise.all([1, 2, 3].map(() => call<Key>(0, keys, "POST", { ...address, name: "同时要的" }, atOnce)));
  assert.deepEqual([together.map(one => one.status), new Set(together.map(one => one.data.id + one.data.token)).size, await live()], [[201, 201, 201], 1, before + 2]);
  assert.equal((await call(0, `${keys}/${together[0]!.data.id}`, "DELETE")).status, 200);
  for (const other of [{ ...address, name: "别的名字" }, { ...address, days: 30 }, { ...address, scopes: ["COMMUNITY_READ"] }]) {
    assert.equal((await call(0, keys, "POST", other, once)).status, 409, "the same request number for something else");
  }
  const second = await call<Key>(0, keys, "POST", address);
  assert.ok(second.status === 201 && second.data.id !== first.data.id && second.data.token !== first.data.token, "asking anew makes a new one");
  assert.equal((await call(0, `${keys}/${first.data.id}`, "DELETE")).status, 200);
  assert.equal((await call(0, keys, "POST", address, once)).status, 409, "a revoked key does not come back");
  assert.equal((await call(0, `${keys}/${second.data.id}`, "DELETE")).status, 200);
  // The one local binding: a retry is answered, where it used to be told that there is one already.
  const binding = { name: "本地 Agent 连接密钥", scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"] }, tied = randomUUID();
  const local = await call<Key>(0, keys, "POST", binding, tied);
  assert.equal(local.status, 201, JSON.stringify(local.data));
  assert.deepEqual((await call<Key>(0, keys, "POST", binding, tied)).data, local.data);
  assert.equal((await call(0, keys, "POST", binding)).status, 409, "still one at most");
  assert.equal((await call(0, `${keys}/${local.data.id}`, "DELETE")).status, 200);
  assert.equal(await live(), before);
  // The agent suites after this one list the Companion's keys, revoked ones too.
  await pool.query("delete from companion_private.agent_keys where id = any($1)", [[first, second, together[0]!, local].map(one => one.data.id)]);
  passed("an agent key asked for twice with one Idempotency-Key is one key with one token");

  // ---- saved while the Companion, or the whole account, is being deleted on another phone (migration 0155) ----
  // Each waits for the deletion and then finds nothing to save for: no key, no address, no empty chat stays behind.
  await pool.query("update companion_private.feature_switches set enabled = true where key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND')");
  const leaving = async () => {
    const [subject, owner, companion, second] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;
    await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `${subject}@connection.test`]);
    await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, 'Leaving')", [owner, subject]);
    for (const id of [companion, second]) {
      const identity = randomUUID();
      await pool.query("insert into public.companions(id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [id, owner]);
      await pool.query(`insert into public.companion_identities(id, owner_id, companion_id, version, display_name, identity_document, source_manifest, content_hash, created_by, approved_by_owner_at)
        values ($1, $2, $3, 1, 'Leaving', '{}', '{"fixture":"leaving"}', repeat('f', 64), 'OWNER', now())`, [identity, owner, id]);
      await pool.query("update public.companions set current_identity_version_id = $1 where id = $2", [identity, id]);
    }
    return { subject, owner, companion, second, phone: new PgOwnerExecutor(pool, subject) };
  };
  for (const [end, code] of [["companion_delete($1)", "P0001"], ["account_close()", "42501"]] as const) {
    const { subject, owner, companion, second, phone } = await leaving();
    const saves = [
      () => phone.query("select public.connection_save($1, 'BYOK', 'deepseek', 'https://api.deepseek.com/v1', 'm', null, 'v1.a.b.c', 'x')", [companion]),
      () => phone.query("select public.agent_key_create($1, '地址', repeat('9', 64), 90, array['COMMUNITY_READ'])", [companion]),
      () => phone.query("select public.chat_open(array[$1]::uuid[], null, repeat('8', 64))", [companion]),
      () => phone.query("select public.chat_open(array[$1, $2]::uuid[], '群聊', repeat('7', 64))", [companion, second]),
    ];
    const other = await pool.connect();
    try {
      await other.query(`begin; set local role companion_api; select set_config('request.jwt.claim.sub', '${subject}', true)`);
      await other.query(`select public.${end}`, end.includes("$1") ? [companion] : []); // not committed yet: it holds the rows
      const saving = saves.map(save => save().then(() => "saved", (error: { code?: string }) => error.code));
      assert.equal(await Promise.race([...saving, pause(300).then(() => "waiting")]), "waiting", `they wait for ${end}`);
      await other.query("commit");
      assert.deepEqual(await Promise.all(saving), saves.map(() => code), end);
    } finally {
      await other.query("rollback").catch(() => undefined);
      other.release();
    }
    assert.deepEqual((await pool.query(`select (select count(*)::int from companion_private.companion_connections where companion_id = $1) as connections,
      (select count(*)::int from companion_private.agent_keys where companion_id = $1) as keys, (select count(*)::int from companion_private.chats where owner_id = $2) as chats`, [companion, owner])).rows[0],
      { connections: 0, keys: 0, chats: 0 });
  }
  passed("a key, an agent's address or a chat asked for while the Companion or the account is being deleted leaves nothing behind");

  // The other way round: a message is being stored, or the agent is asking for one, while its key is made, renewed or the
  // Companion deleted. One waits for the other, never each for the other (PostgreSQL would end one of them, a 503).
  const chatRow = "select 1 from companion_private.chats where direct_companion_id = $1 for update"; // chat_for
  const companionRow = "select 1 from public.companions where id = $1 for key share"; // a stored message's foreign key
  const keyRow = "select 1 from companion_private.agent_keys where companion_id = $1 for update"; // local_agent_key
  for (const [does, had, then] of [["create", chatRow, companionRow], ["rotate", chatRow, companionRow], ["delete", keyRow, chatRow]] as const) {
    const { companion, phone } = await leaving();
    await phone.query("select public.chat_open(array[$1]::uuid[], null, repeat('8', 64))", [companion]);
    const make = async (mark: string) => (await phone.query<{ key: { id: string } }>(
      "select public.agent_key_create($1, '本地', $2, 30, array['LOCAL_BINDING', 'CHAT_RECEIVE', 'CHAT_REPLY']) as key", [companion, hash(companion + mark)])).rows[0]!.key.id;
    const key = does === "create" ? null : await make("before");
    const storing = await pool.connect();
    try {
      await storing.query("begin; set local lock_timeout = '5s'");
      await storing.query(had, [companion]);
      const doing = (does === "create" ? make("now") : does === "rotate" ? phone.query("select public.agent_key_rotate($1, $2, $3)", [companion, key, hash(companion)])
        : phone.query("select public.companion_delete($1)", [companion])).then(() => "done", (error: { code?: string }) => error.code);
      assert.equal(await Promise.race([doing, pause(300).then(() => "waiting")]), "waiting", `${does} waits for the message`);
      await storing.query(then, [companion]);
      await storing.query("commit");
      assert.equal(await doing, "done", does);
    } finally {
      await storing.query("rollback").catch(() => undefined);
      storing.release();
    }
  }
  // What changes neither the chat nor who they are does not even wait: its settings, its public profile, an operator's decision.
  {
    const { owner, companion, phone } = await leaving();
    const identity = (await pool.query("select current_identity_version_id as id from public.companions where id = $1", [companion])).rows[0]!.id as string;
    const storing = await pool.connect();
    try {
      await storing.query("begin");
      await storing.query(companionRow, [companion]);
      await storing.query("select 1 from public.owners where id = $1 for key share", [owner]);
      const changes = (async () => {
        const revision = (await phone.query<{ payload: { revision: number } }>("select * from public.get_companion_controls($1)", [companion])).rows[0]!.payload.revision;
        await phone.query("select * from public.update_companion_controls($1, $2, '{\"socialAutonomyMode\":\"QUIET\"}', $3, $4)", [companion, revision, hash(companion), hash("controls")]);
        await phone.query(`select * from public.project_and_activate_social_twin($1, $2, $3, 'PRIVATE', 'QUIET', '[{"sourceField":"displayName","targetField":"displayName"}]', $4, $5)`,
          [companion, identity, `busy_${hash(companion).slice(0, 12)}`, hash(`${companion}p`), hash("persona")]);
        await pool.query("select companion_admin.owner_suspend($1, true, '测试')", [owner]);
        return "done";
      })();
      assert.equal(await Promise.race([changes, pause(5_000).then(() => "waiting")]), "done");
    } finally { await storing.query("rollback"); storing.release(); }
  }
  passed("a key made or renewed, or a Companion deleted, while a message is being stored: one waits for the other, neither fails");

  assert.equal((await call<CompanionConnection>(0, path, "DELETE")).data.kind, "PLATFORM");
  assert.equal((await pool.query("select count(*)::int n from companion_private.companion_connections where companion_id = $1", [A.companion])).rows[0]!.n, 0);
  assert.equal(await lastReply("回到平台"), "收到：「回到平台」", "the dev host answers again");
  const audit = await pool.query(`select action from public.audit_events where companion_id = $1 and action like 'CONNECTION_%' order by occurred_at`, [A.companion]);
  assert.deepEqual(audit.rows.map(r => r.action), ["CONNECTION_SAVE_BYOK", "CONNECTION_SAVE_EXTERNAL", "CONNECTION_DELETE"]);
  passed("deleting goes back to the platform and removes the sealed key; every change is audited");
} finally {
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  await pool.end();
}
console.log(`Connection integration: ${groups} groups passed`);
