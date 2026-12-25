import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { appErrorReport, maskPrivate } from "../src/errors/report.ts";
import { ServerFaults } from "../src/errors/faults.ts";
import { createMobileHttpServer } from "../src/http/mobile-server.ts";
import { OwnerSessionError } from "../src/base/http.ts";
import type { OwnerSessionResolver } from "../src/http/types.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

const HERMES = `TypeError: Cannot read property 'body' of undefined
    at renderBubble (address at index.android.bundle:1:1234567)
    at anonymous (address at index.android.bundle:1:89)`;
const report = (change: Record<string, unknown> = {}) =>
  appErrorReport({ fatal: true, message: "Cannot read property 'body' of undefined", stack: HERMES, platform: "ANDROID", ...change });

it("masks what may be private in an error, and leaves what a developer needs", () => {
  for (const [text, masked] of [
    [`Unexpected token '你', "你好呀，我今天"... is not valid JSON`, `Unexpected token '…', "…" is not valid JSON`],
    [`Unexpected token 'h', ..."{"a":hello"... is not valid JSON`, `Unexpected token 'h', "…" is not valid JSON`],
    ["cannot show “小满说晚安” here", "cannot show “…” here"],
    [`cannot read "我今天很难过，因为`, `cannot read "…`],
    [`“他说「晚安」” is not "a name"`, `“…」” is not "a name"`],
    ["Bearer abcDEF123.456-789 refused", "[token] refused"],
    ["sent eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln", "sent [token]"],
    [`key cak_${"aB3-".repeat(10)}x`, "key [token]"],
    [`key cak_${"abcd".repeat(10)}xyz has no digit in it`, "key [token] has no digit in it"],
    [`{"refresh_token":"abcdefghijkl","token_type":"x"}`, `{"refresh_token":"[token]","token_type":"x"}`],
    ["hash 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "hash [token]"],
    ["blob aGVsbG8gd29ybGQ/aGVsbG8gd29ybGQ+aGVsbG8gd29ybGQ0MTIz==", "blob [token]"],
    ["GET https://me:pw@api.test/v0/chats?cursor=abc#x failed", "GET https://api.test/v0/chats?… failed"],
    ["at f (http://10.0.2.2:8081/index.bundle?platform=ios&dev=true:10:20)", "at f (http://10.0.2.2:8081/index.bundle?…:10:20)"],
    ["no file /Users/somebody/app/x.ts or C:\\Users\\somebody\\x.ts", "no file /Users/…/app/x.ts or C:\\Users\\…\\x.ts"],
    ["chat 3F2504E0-4F89-41D3-9A0C-0305E82C3301 is gone", "chat [id] is gone"],
    ["write to some.body@example.com.", "write to [address]."],
    ["call +86 138 0013 8000", "call [number]"],
    ["password: hunter2", "[REDACTED_CREDENTIAL]"],
  ] as const) assert.equal(maskPrivate(text), masked);
  for (const text of [HERMES, "render@main.ios.bundle:1:23456\nrun@main.jsbundle:12:3", "网络不可用", "Text strings must be rendered within a <Text> component.",
    "at commitPassiveUnmountEffectsInsideOfDeletedTree (node_modules/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1:2)"]) {
    assert.equal(maskPrivate(text), text, "nothing private in it");
  }
});

it("stays quick on a text made to be slow", () => {
  const started = performance.now();
  for (const piece of ["a", "_", "1", "@", '"', "a@", "a1", "/", "你", "\"你", "//", "https://a", "eyJ", "Bearer ", "1 ", "“你", "「a", "‘你 ", "'你"]) maskPrivate(piece.repeat(16_000 / piece.length));
  assert.ok(performance.now() - started < 2_000);
});

it("keeps a report: texts cut, control characters gone, a time that is none left out", () => {
  const kept = report({ message: ` ${"x ".repeat(400)}`, stack: `a\u0000b\n${"y ".repeat(9000)}`, screen: "聊天".repeat(50), appVersion: "1.2.0", osVersion: "Android 16", at: "2026-12-23T10:00:00+08:00" })!;
  assert.deepEqual([kept.message.length <= 500, kept.stack!.length <= 8000, kept.stack!.startsWith("ab\ny"), kept.screen!.length, kept.appVersion, kept.osVersion, kept.at],
    [true, true, true, 60, "1.2.0", "Android 16", "2026-12-23T02:00:00.000Z"]);
  assert.deepEqual({ ...report({ message: " \u0000 ", stack: "", at: "yesterday" }), group: "" },
    { group: "", fatal: true, message: "(no message)", stack: null, screen: null, appVersion: null, platform: "ANDROID", osVersion: null, at: null });
  for (const bad of [{ fatal: "yes" }, { message: 1 }, { message: undefined }, { platform: "ios" }, { stack: 5 }, { at: 5 }, { chat: "x" }]) assert.equal(report(bad), null, JSON.stringify(bad));
});

it("knows the same error again: other ids, numbers, versions and places in the bundle, but the same words and function", () => {
  const group = (change: Record<string, unknown>) => report(change)!.group;
  assert.equal(group({}), group({ stack: HERMES.replace("1234567", "7654321"), appVersion: "2.0.0", platform: "IOS", fatal: false }));
  assert.equal(group({ message: "took 5012 ms for 3f2504e0-4f89-41d3-9a0c-0305e82c3301" }), group({ message: "took 87 ms for 11111111-4f89-41d3-9a0c-0305e82c3301" }));
  assert.equal(group({ stack: "renderBubble@main.jsbundle:1:2\nx@main.jsbundle:1:3" }), group({}), "Safari's engine writes a stack its own way");
  assert.notEqual(group({}), group({ stack: HERMES.replace("renderBubble", "renderList") }));
  assert.notEqual(group({}), group({ message: "Cannot read property 'name' of undefined" }));
  assert.notEqual(group({}), group({ stack: undefined }));
});

/** Counted faults as they reach the database; `fail` makes the next call fail. */
function counting() {
  const sent: unknown[] = []; let fail = false;
  const server: SqlExecutor = { query: async (text, values) => {
    assert.match(text, /server_faults_add/);
    if (fail) throw new Error("down");
    sent.push(JSON.parse(values[0] as string));
    return { rows: [] };
  } };
  return { faults: new ServerFaults(server), sent, fail: (value: boolean) => { fail = value; } };
}

it("adds up the server's own faults, one line a kind, and keeps them while the database is away", async () => {
  const { faults, sent, fail } = counting();
  await faults.flush();
  assert.equal(sent.length, 0, "nothing to say, nothing asked of the database");
  faults.note("BACKGROUND", "Background diary for 3f2504e0-4f89-41d3-9a0c-0305e82c3301 failed: timeout");
  fail(true);
  await faults.flush();
  fail(false);
  faults.note("BACKGROUND", "Background diary for 11111111-4f89-41d3-9a0c-0305e82c3301 failed: timeout");
  faults.note("API", "GET /v0/chats\u0000\n 503 SERVICE_UNAVAILABLE");
  await faults.flush();
  assert.deepEqual(sent, [[{ source: "BACKGROUND", what: "Background diary for [id] failed: timeout", times: 2 },
    { source: "API", what: "GET /v0/chats 503 SERVICE_UNAVAILABLE", times: 1 }]]);
  for (let i = 0; i < 300; i += 1) faults.note("API", `kind ${i}`);
  faults.note("API", "");
  await faults.flush();
  assert.equal((sent[1] as unknown[]).length, 200, "a bounded number of kinds");
  const stop = faults.start(5);
  faults.note("API", "");
  await new Promise(resolve => setTimeout(resolve, 40));
  stop();
  assert.deepEqual(sent.at(-1), [{ source: "API", what: "unknown", times: 1 }]);
});

it("hears of every 500 and 503 the API answers, by route and code, and of nothing else", async () => {
  const faults: string[] = [];
  const sessions: OwnerSessionResolver = { resolve: async token => {
    if (token === "broken") throw new Error("boom");
    throw new OwnerSessionError(token === "away" ? "SERVICE_UNAVAILABLE" : "FORBIDDEN");
  } };
  const server = createMobileHttpServer(sessions, "supabase-auth", undefined, undefined, false, what => faults.push(what));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const error = console.error;
  console.error = () => undefined; // the log line of the 500
  try {
    const ask = async (path: string, token: string) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: { authorization: `Bearer ${token}` } })).status;
    assert.deepEqual([await ask("/v0/chats?cursor=secret", "broken"), await ask("/v0/chats", "away"), await ask("/v0/chats", "nobody"), await ask("/healthz", "x")], [500, 503, 403, 200]);
  } finally {
    console.error = error;
    server.close();
  }
  assert.deepEqual(faults, ["GET /v0/chats 500 INTERNAL_ERROR", "GET /v0/chats 503 SERVICE_UNAVAILABLE"]);
});
