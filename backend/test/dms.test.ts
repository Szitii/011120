import assert from "node:assert/strict";
import { it } from "node:test";
import { handleOwnerRequest } from "../src/http/routes.ts";
import type { ChatPort } from "../src/chat/port.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import type { ChatReplies } from "../src/chat/replies.ts";
import { ContentNotAllowed } from "../src/content/guard.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../src/base/http.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import { PostgresPersistenceError, type SqlExecutor } from "../src/persistence/postgres/types.ts";

const owner = "00000000-0000-0000-0000-0000000001a1";
const person = "00000000-0000-0000-0000-00000000aa01";
const conversation = "00000000-0000-0000-0000-00000000dd01";
const message = "00000000-0000-0000-0000-00000000dd02";
const post = "00000000-0000-0000-0000-00000000f001";
const replies = { kick: () => undefined } as unknown as ChatReplies;

/** A port that records the 私信 calls; `on` is the operators' switch (the database looks at it with every call), `refuse` what the database says no with. */
function setup(on = true) {
  const calls: unknown[][] = [];
  const state: { refuse?: Error; asked: number } = { asked: 0 };
  const record = (name: string) => async (...args: unknown[]) => {
    if (state.refuse) throw state.refuse;
    if (!on) throw new PostgresPersistenceError("INVALID_STATE", "user dms off");
    calls.push([name, ...args.filter(a => typeof a !== "string" || !/^[a-f0-9]{64}$/.test(a))]);
    return { ok: name };
  };
  const port = {
    features: async () => { state.asked += 1; return { userDms: on }; },
    dmList: record("dmList"), dmStart: record("dmStart"), dmSend: record("dmSend"), dmMessages: record("dmMessages"),
    dmRead: record("dmRead"), dmAnswer: record("dmAnswer"), dmReport: record("dmReport"),
  } as unknown as ChatPort;
  const session: AuthenticatedOwnerSession = { ownerId: owner, owner: {} as OwnerApiPort, chat: port };
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<MvpHttpResponse> =>
    handleOwnerRequest({ method, url: `/v0/${path}`, headers: { "Content-Type": "application/json", "Idempotency-Key": "stable-dm-test-key-01", ...headers },
      ...(body === undefined ? {} : { body }) } as MvpHttpRequest, session, "trace", replies) as Promise<MvpHttpResponse>;
  const refused = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    call(method, path, body, headers).then(r => `${r.status} ${(r.body as { code?: string }).code}`, (e: { code?: string }) => e.code);
  return { calls, state, call, refused };
}

it("answers every 私信 route with 403 DMS_OFF while the switch is off, whatever it is asked", async () => {
  const { calls, state, refused } = setup(false);
  for (const [method, path, body] of [["GET", "dms"], ["POST", "dms", { recipientId: "nope" }], ["GET", `dms/${conversation}/messages`],
    ["POST", `dms/${conversation}/messages`, { body: "password: hunter2" }], ["PUT", `dms/${conversation}/read`], ["POST", `dms/${conversation}/accept`],
    ["POST", `dms/${conversation}/decline`], ["POST", `dms/messages/${message}/report`, { reason: "SPAM" }], ["DELETE", "dms/x/y/z"]] as const) {
    assert.equal(await refused(method, path, body), "403 DMS_OFF", `${method} ${path}`);
  }
  state.refuse = new ContentNotAllowed();
  assert.equal(await refused("POST", "dms", { recipientId: person, body: "hi" }), "403 DMS_OFF", "also what the content rules stop on the way");
  assert.deepEqual(calls, []);
});

it("lists the boxes, writes to a person and in a conversation, reads, answers and reports", async () => {
  const { calls, state, call } = setup();
  assert.equal((await call("GET", "dms")).status, 200);
  assert.equal((await call("GET", "dms?box=requests&cursor=2026-12-10T10:00:00.123456Z|" + conversation.toUpperCase())).status, 200);
  const started = await call("POST", "dms", { recipientId: person, body: "  你好呀  " });
  assert.deepEqual([started.status, started.body], [201, { ok: "dmStart" }]);
  await call("POST", "dms", { recipientId: person, share: { kind: "POST", postId: post } });
  await call("POST", "dms", { recipientId: person, body: " ", share: { kind: "POST", postId: post } });
  await call("POST", "dms", { recipientId: person, body: "我的电话 13800138000，邮箱 me@example.com", share: null });
  assert.equal((await call("POST", `dms/${conversation}/messages`, { body: "在吗" })).status, 201);
  assert.equal((await call("GET", `dms/${conversation}/messages`)).status, 200);
  await call("PUT", `dms/${conversation}/read`);
  await call("PUT", `dms/${conversation}/read`, { messageId: message });
  await call("PUT", `dms/${conversation}/read`, { messageId: null });
  await call("POST", `dms/${conversation}/accept`);
  await call("POST", `dms/${conversation}/decline`);
  assert.equal((await call("POST", `dms/messages/${message}/report`, { reason: "HARASSMENT", details: " 一直骚扰 " })).status, 201);
  await call("POST", `dms/messages/${message}/report`, { reason: "SPAM", details: "" });
  assert.deepEqual(calls, [
    ["dmList", "INBOX", null, null], ["dmList", "REQUESTS", "2026-12-10T10:00:00.123456Z", conversation],
    ["dmStart", person, "你好呀", null], ["dmStart", person, null, { kind: "POST", postId: post }],
    ["dmStart", person, null, { kind: "POST", postId: post }], ["dmStart", person, "我的电话 13800138000，邮箱 me@example.com", null],
    ["dmSend", conversation, "在吗", null], ["dmMessages", conversation, null, null],
    ["dmRead", conversation, null], ["dmRead", conversation, message], ["dmRead", conversation, null],
    ["dmAnswer", conversation, true], ["dmAnswer", conversation, false],
    ["dmReport", message, "HARASSMENT", "一直骚扰"], ["dmReport", message, "SPAM", ""],
  ], "words are trimmed and scanned (telephone numbers and e-mail addresses go as written); a share may go alone");
  assert.equal(state.asked, 0, "the switch is left to the database: an open conversation is read every few seconds");
});

it("refuses what is malformed or unsafe before the database, and names the database's refusals", async () => {
  const { calls, state, refused } = setup();
  for (const [method, path, body, headers] of [
    ["GET", "dms?box=all"], ["GET", "dms?cursor=nope"], ["POST", "dms", { body: "hi" }], ["POST", "dms", { recipientId: "x", body: "hi" }],
    ["POST", "dms", { recipientId: person }], ["POST", "dms", { recipientId: person, body: "长".repeat(1001) }],
    ["POST", "dms", { recipientId: person, body: "hi", extra: 1 }], ["POST", "dms", { recipientId: person, share: { kind: "COMMENT", postId: post } }],
    ["POST", "dms", { recipientId: person, body: "hi" }, { "Idempotency-Key": "short" }],
    ["POST", `dms/${conversation}/messages`, { body: 3 }], ["PUT", `dms/${conversation}/read`, { messageId: "x" }],
    ["PUT", `dms/${conversation}/read`, { other: 1 }], ["POST", `dms/${conversation}/accept`, {}],
    ["POST", `dms/messages/${message}/report`, { reason: "BORING" }], ["POST", `dms/messages/${message}/report`, { reason: "SPAM", details: "长".repeat(1001) }],
    ["POST", "dms/nope/messages", { body: "hi" }],
  ] as const) {
    assert.equal(await refused(method, path, body, headers), "INVALID_REQUEST", `${method} ${path} ${JSON.stringify(body)}`);
  }
  for (const [method, path] of [["DELETE", "dms"], ["GET", `dms/${conversation}`], ["DELETE", `dms/${conversation}/messages`],
    ["GET", `dms/${conversation}/read`], ["GET", `dms/${conversation}/accept`], ["POST", `dms/${conversation}/other`],
    ["GET", `dms/messages/${message}/report`], ["POST", `dms/messages/${message}/other`]] as const) {
    assert.equal(await refused(method, path), "RESOURCE_NOT_FOUND", `${method} ${path}`);
  }
  assert.equal(await refused("POST", "dms", { recipientId: person, body: "my password: hunter22" }), "422 DM_CONTENT_BLOCKED");
  assert.equal(await refused("POST", `dms/${conversation}/messages`, { body: "key sk-abcdefghijklmnopqrstuvwx" }), "422 DM_CONTENT_BLOCKED");
  assert.deepEqual(calls, [], "nothing refused reaches the database");

  for (const [words, answer] of [["user dms off", "403 DMS_OFF"], ["dm unavailable", "403 DM_UNAVAILABLE"],
    ["dm request pending", "409 DM_REQUEST_PENDING"], ["dm message limit reached", "429 DM_LIMIT"],
    ["dm new conversation limit reached", "429 DM_LIMIT"], ["too many dm reports today", "429 REPORT_LIMIT"],
    ["shared item not found", "404 SHARE_UNAVAILABLE"], ["dm minor protected", "403 DM_MINOR_PROTECTED"]] as const) {
    state.refuse = new PostgresPersistenceError("INVALID_STATE", words);
    assert.equal(await refused("POST", "dms", { recipientId: person, body: "hi" }), answer, words);
  }
  state.refuse = new PostgresPersistenceError("NOT_FOUND", "conversation not found");
  assert.equal(await refused("GET", `dms/${conversation}/messages`), "NOT_FOUND", "the rest is answered as everywhere");
  state.refuse = new Error("down");
  await assert.rejects(handleOwnerRequest({ method: "GET", url: "/v0/dms", headers: {} }, { ownerId: owner, owner: {} as OwnerApiPort,
    chat: { features: async () => ({ userDms: true }), dmList: async () => { throw new Error("down"); } } as unknown as ChatPort }, "t", replies), /down/);
});

it("routes the Owner's birth date: a real day, set once (409 BIRTH_DATE_SET), whatever the 私信 switch says", async () => {
  const calls: unknown[][] = [];
  const state: { refuse?: Error } = {};
  const port = {
    features: async () => ({ userDms: false }),
    ownerBirthDate: async () => { calls.push(["ownerBirthDate"]); return { birthDate: null, minor: false }; },
    saveOwnerBirthDate: async (date: string) => {
      if (state.refuse) throw state.refuse;
      calls.push(["saveOwnerBirthDate", date]);
      return date === "2015-01-01" ? { birthDate: date, minor: true, refused: "UNDERAGE" } : { birthDate: date, minor: false };
    },
  } as unknown as ChatPort;
  const session: AuthenticatedOwnerSession = { ownerId: owner, owner: {} as OwnerApiPort, chat: port };
  const call = (method: string, body?: unknown) => handleOwnerRequest({ method, url: "/v0/owner/birth-date", headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body }) } as MvpHttpRequest, session, "trace", replies) as Promise<MvpHttpResponse>;
  const refused = (method: string, body?: unknown) => call(method, body).then(r => `${r.status} ${(r.body as { code?: string }).code}`, (e: { code?: string }) => e.code);
  assert.deepEqual((await call("GET")).body, { birthDate: null, minor: false });
  assert.deepEqual([(await call("PUT", { birthDate: "2010-02-28" })).status], [200]);
  assert.deepEqual([(await call("PUT", { birthDate: "2008-02-29" })).status], [200], "a leap day");
  for (const bad of [{}, { birthDate: null }, { birthDate: 20100228 }, { birthDate: "2010-2-28" }, { birthDate: "2010-02-30" }, { birthDate: "2009-02-29" },
    { birthDate: "2010-13-01" }, { birthDate: "2010-02-28T00:00:00Z" }, { birthDate: "2010-02-28", extra: 1 }]) {
    assert.equal(await refused("PUT", bad), "INVALID_REQUEST", JSON.stringify(bad));
  }
  assert.equal(await refused("DELETE"), "RESOURCE_NOT_FOUND");
  assert.equal(await refused("PUT", { birthDate: "2015-01-01" }), "403 UNDERAGE", "adults only: kept, and refused");
  state.refuse = new PostgresPersistenceError("INVALID_STATE", "birth date set");
  assert.equal(await refused("PUT", { birthDate: "2000-01-01" }), "409 BIRTH_DATE_SET");
  state.refuse = new PostgresPersistenceError("INVALID_INPUT", "invalid birth date");
  assert.equal(await refused("PUT", { birthDate: "1899-12-31" }), "INVALID_INPUT", "the range is the database's");
  assert.deepEqual(calls, [["ownerBirthDate"], ["saveOwnerBirthDate", "2010-02-28"], ["saveOwnerBirthDate", "2008-02-29"], ["saveOwnerBirthDate", "2015-01-01"]]);
  const seen: [string, unknown[]][] = [];
  const adapter = new PostgresChatAdapter({ query: (async (text: string, values: unknown[]) => { seen.push([text, values]); return { rows: [{ payload: {} }] }; }) as SqlExecutor["query"] });
  await adapter.ownerBirthDate();
  await adapter.saveOwnerBirthDate("2010-02-28");
  assert.deepEqual(seen, [["select public.owner_birth_date_get() as payload", []], ["select public.owner_birth_date_set($1::date) as payload", ["2010-02-28"]]]);
});

it("calls the database functions of migration 0120", async () => {
  const seen: [string, unknown[]][] = [];
  const executor: SqlExecutor = { query: (async (text: string, values: unknown[]) => { seen.push([text, values]); return { rows: [{ payload: {} }] }; }) as SqlExecutor["query"] };
  const adapter = new PostgresChatAdapter(executor);
  const key = "k".repeat(64);
  await adapter.dmList("INBOX", null, null);
  await adapter.dmStart(person, "hi", null, key);
  await adapter.dmStart(person, null, { kind: "POST", postId: post }, key);
  await adapter.dmSend(conversation, "hi", null, key);
  await adapter.dmSend(conversation, null, { kind: "POST", postId: post }, key);
  await adapter.dmMessages(conversation, "2026-12-10T10:00:00Z", message);
  await adapter.dmRead(conversation, null);
  await adapter.dmAnswer(conversation, false);
  await adapter.dmReport(message, "SPAM", "");
  assert.deepEqual(seen, [
    ["select public.dm_list($1,$2,$3) as payload", ["INBOX", null, null]],
    ["select public.dm_start($1,$2,$3::jsonb,$4) as payload", [person, "hi", null, key]],
    ["select public.dm_start($1,$2,$3::jsonb,$4) as payload", [person, null, `{"kind":"POST","postId":"${post}"}`, key]],
    ["select public.dm_send($1,$2,$3::jsonb,$4) as payload", [conversation, "hi", null, key]],
    ["select public.dm_send($1,$2,$3::jsonb,$4) as payload", [conversation, null, `{"kind":"POST","postId":"${post}"}`, key]],
    ["select public.dm_messages($1,$2,$3) as payload", [conversation, "2026-12-10T10:00:00Z", message]],
    ["select public.dm_read($1,$2) as payload", [conversation, null]],
    ["select public.dm_answer($1,$2) as payload", [conversation, false]],
    ["select public.dm_report($1,$2,$3) as payload", [message, "SPAM", ""]],
  ]);
});
