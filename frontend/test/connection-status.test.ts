import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchWithConnectionStatus, hasConnectionIssue, subscribeToConnectionStatus } from "../src/state/connection-status.ts";
import { requestTimeoutMs } from "../src/state/request-deadline.ts";

test("connection status requires clustered transport errors and clears on any HTTP response", async (t) => {
  const endpoint = "https://fixture.example.test";
  const transportError = new TypeError("Failed to fetch");
  let error: Error | undefined = transportError;
  t.mock.method(globalThis, "fetch", async () => {
    if (error) throw error;
    return new Response(null, { status: 503 });
  });
  let now = 10_000;
  t.mock.method(Date, "now", () => now);

  const updates: boolean[] = [];
  const unsubscribe = subscribeToConnectionStatus(() => updates.push(hasConnectionIssue()));
  try {
    await assert.rejects(fetchWithConnectionStatus(endpoint, {}), transportError);
    now += 16_000;
    await assert.rejects(fetchWithConnectionStatus(endpoint, {}), transportError);
    assert.equal(hasConnectionIssue(), false);

    const abort = new AbortController();
    abort.abort();
    await assert.rejects(fetchWithConnectionStatus(endpoint, { signal: abort.signal }), /Account session changed/);
    assert.equal(hasConnectionIssue(), false);

    now += 100;
    await assert.rejects(fetchWithConnectionStatus(endpoint, {}), transportError);
    assert.equal(hasConnectionIssue(), true);
    error = undefined;
    assert.equal((await fetchWithConnectionStatus(endpoint, {})).status, 503);
    assert.deepEqual(updates, [true, false]);
  } finally {
    unsubscribe();
  }
});

test("a stalled GET body times out and aborts the fetch without blocking later reads", async t => {
  const original = globalThis.fetch;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  let bodyStarted = false;
  globalThis.fetch = async (_input, init) => {
    signal = init?.signal;
    return new Response("{}");
  };
  try {
    const stalled = fetchWithConnectionStatus("https://example.invalid/read", { method: "GET" }, () => {
      bodyStarted = true;
      return new Promise<never>(() => {});
    });
    const rejected = assert.rejects(stalled, { message: "Request timed out." });
    for (let i = 0; i < 4 && !bodyStarted; i++) await Promise.resolve();
    assert.equal(bodyStarted, true);
    t.mock.timers.tick(20_000);
    await rejected;
    assert.equal(signal?.aborted, true);
    assert.deepEqual(await fetchWithConnectionStatus("https://example.invalid/read", { method: "GET" }, response => response.json()), {});
  } finally {
    globalThis.fetch = original;
  }
});

test("a write that is never answered ends in a timeout instead of waiting forever", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  t.mock.method(globalThis, "fetch", (_input: unknown, init?: RequestInit) => {
    signal = init?.signal;
    return new Promise<never>(() => {});
  });
  const rejected = assert.rejects(
    fetchWithConnectionStatus("https://example.invalid/v0/chats/a/messages", { method: "POST" }), { message: "Request timed out." });
  for (let i = 0; i < 4 && !signal; i++) await Promise.resolve();
  t.mock.timers.tick(44_999);
  assert.equal(signal?.aborted, false);
  t.mock.timers.tick(1);
  await rejected;
  assert.equal(signal?.aborted, true);
});

test("routes that carry a file or wait for a model get longer, plain reads and writes do not", () => {
  const at = (method: string, path: string) => requestTimeoutMs(method, "https://api.example.invalid" + path);
  assert.equal(at("GET", "/v0/chats"), 20_000);
  assert.equal(at("GET", "/v0/voices"), 20_000);
  assert.equal(at("PUT", "/v0/support/read"), 45_000);
  assert.equal(at("PATCH", "/v0/companions/a/days/b"), 45_000);
  for (const path of ["/v0/companion-imports", "/v0/companion-imports/chat-log", "/v0/chat-logs/speakers",
    "/v0/chats/a/voice", "/v0/companions/a/diary", "/v0/companions/a/connection"]) assert.equal(at("POST", path), 120_000);
  assert.equal(at("GET", "/v0/export"), 120_000);
});
