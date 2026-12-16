import assert from "node:assert/strict";
import { test } from "node:test";
import { poll } from "../src/state/polling.ts";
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
});
