import assert from "node:assert/strict";
import { test } from "node:test";
import { holdPolling, poll, wakePolling } from "../src/state/polling.ts";
import { fetchWithConnectionStatus, hasConnectionIssue } from "../src/state/connection-status.ts";
import { mergeChatMessages, retainUnchangedTimeline } from "../src/chat/chat-recall.ts";
import type { ChatMessage } from "../../contracts/chat.ts";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("R3 handled errors and rejected requests back off, recover and stop without a trailing tick", async t => {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const starts: number[] = [];
  const stop = poll(async () => {
    starts.push(Date.now());
    if (starts.length === 2) throw new Error("offline");
    return starts.length >= 6;
  }, 4_000);
  try {
    for (const delay of [0, 8000, 16000, 32000, 60000, 60000, 4000]) {
      if (delay) {
        const count = starts.length;
        clock.tick(delay - 1);
        await flush();
        assert.equal(starts.length, count);
      }
      clock.tick(delay ? 1 : 0);
      await flush();
    }
    assert.deepEqual(starts, [0, 8000, 24000, 56000, 116000, 176000, 180000]);
  } finally { stop(); }
  clock.tick(60000);
  await flush();
  assert.equal(starts.length, 7);
});

test("R3 one hour of simulated outage and 100 background/resume cycles leave no scheduled work", async t => {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: 0 });
  let calls = 0;
  const read = async () => { calls++; return false; };
  const stop = poll(read, 4000);
  for (let i = 0; i < 3600; i++) { clock.tick(1000); await flush(); }
  stop();
  assert.equal(calls, 63);
  for (let i = 0; i < 100; i++) {
    const close = poll(read, 4000);
    clock.tick(0);
    await flush();
    close();
    clock.tick(60000);
    await flush();
  }
  assert.equal(calls, 163);
});


test("without a network reads go on every 15 seconds at the latest, and the first answer wakes all of them", async t => {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: 5_000_000 });
  let offline = false;
  t.mock.method(globalThis, "fetch", async () => {
    if (offline) throw new TypeError("Failed to fetch");
    return Response.json({});
  });
  const reads: Record<string, number[]> = { chat: [], badges: [], other: [] };
  const read = (name: string) => () => {
    reads[name]!.push(Date.now() - 5_000_000);
    return fetchWithConnectionStatus("https://example.test/" + name, {}).then(() => true);
  };
  const stops = [poll(read("chat"), 4_000), poll(read("badges"), 12_000), poll(read("other"), 14_000)];
  const pass = async (ms: number) => { for (let at = 0; at < ms; at += 250) { clock.tick(250); await flush(); } };
  try {
    await pass(1_000);
    offline = true;
    await pass(129_000);
    assert.equal(hasConnectionIssue(), true);
    const longest = Math.max(...reads.chat!.map((at, i, all) => i ? at - all[i - 1]! : 0));
    assert.ok(longest <= 15_250, `chat waited ${longest} ms`);
    offline = false;
    const back = Date.now() - 5_000_000;
    await pass(15_000);
    assert.equal(hasConnectionIssue(), false);
    const next = Object.values(reads).map(all => all.find(at => at >= back)!);
    assert.ok(Math.max(...next) - Math.min(...next) <= 250, `woken at ${next.join(", ")}`);
  } finally { for (const stop of stops) stop(); }
});

test("waking up leaves alone what did not fail, and a pause the server asked for holds", async t => {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  const calls = { good: 0, bad: 0 };
  const stops = [poll(async () => { calls.good++; }, 10_000), poll(async () => { calls.bad++; return false; }, 10_000)];
  const settle = async () => { clock.tick(0); await flush(); };
  try {
    await settle();
    clock.tick(1_000);
    wakePolling();
    await settle();
    assert.deepEqual(calls, { good: 1, bad: 2 });
    holdPolling(30_000);
    wakePolling();
    await settle();
    assert.deepEqual(calls, { good: 1, bad: 2 });
  } finally { for (const stop of stops) stop(); }
});

test("R3 unchanged polls retain the timeline, including long histories, but never hide a recall or correction", () => {
  const previous = Array.from({ length: 2000 }, (_, i) => ({
    id: String(i), body: "sample", status: "SENT", sentAt: new Date(200000000 - i * 1000).toISOString(),
  } as ChatMessage));
  const page = previous.slice(0, 40).map(item => ({ ...item }));
  assert.equal(retainUnchangedTimeline(previous, mergeChatMessages(previous, page)), previous);
  const revoked = retainUnchangedTimeline(previous, mergeChatMessages(previous, page, id => id === "1234"));
  assert.equal(revoked[1234].body, null);
  assert.equal(revoked[1234].status, "RECALLED");
  assert.equal(retainUnchangedTimeline(previous, mergeChatMessages(previous, [{ ...page[0], body: "changed" }]))[0].body, "changed");
  // One more at the end: the others stay the objects they were, and are not drawn again.
  const grown = retainUnchangedTimeline(previous, mergeChatMessages(previous, [{ ...page[0], id: "new", sentAt: new Date(200001000).toISOString() }, ...page]));
  assert.equal(grown.length, 2001);
  assert.equal(grown[0].id, "new");
  assert.ok(grown.slice(1).every((row, index) => row === previous[index]));
});

test("when the server asks to slow down, repeated reads wait that long and a newly opened screen still loads", async t => {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const starts: string[] = [];
  const close = poll(async () => { starts.push("list"); }, 4_000);
  try {
    clock.tick(0);
    await flush();
    holdPolling(30_000);
    clock.tick(29_999);
    await flush();
    assert.deepEqual(starts, ["list"]);
    const closeScreen = poll(async () => { starts.push("screen"); }, 10_000);
    clock.tick(0);
    await flush();
    assert.deepEqual(starts, ["list", "screen"]);
    clock.tick(1);
    await flush();
    assert.deepEqual(starts, ["list", "screen", "list"]);
    closeScreen();
    // A read that starts with a pause repeats one the screen has already done.
    holdPolling(30_000);
    const closeRepeat = poll(async () => { starts.push("repeat"); }, 1_000, false);
    clock.tick(29_999);
    await flush();
    assert.equal(starts.includes("repeat"), false);
    clock.tick(1);
    await flush();
    assert.equal(starts.includes("repeat"), true);
    closeRepeat();
  } finally { close(); }
});
