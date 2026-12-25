import assert from "node:assert/strict";
import { it } from "node:test";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import type { ChatPort } from "../src/chat/port.ts";
import { LEGAL_VERSIONS } from "../src/legal.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

const due = [{ companionId: "c1", subject: "s1" }, { companionId: "c2", subject: "s2" }];

function setup(rows: unknown[] | Error, fail: string[] = []) {
  const queries: unknown[][] = []; const written: [string, string][] = []; const logs: string[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const server: SqlExecutor = {
    query: async <Row extends Record<string, unknown>>(text: string, values: readonly unknown[]) => {
      queries.push([text, ...values]);
      if (rows instanceof Error) throw rows;
      return { rows: rows as Row[] };
    },
  };
  const scheduler = new BackgroundScheduler({
    server,
    portFor: subject => ({ subject }) as unknown as ChatPort,
    due: "diary_due",
    what: "diary",
    write: async (companionId, port) => {
      written.push([companionId, (port as unknown as { subject: string }).subject]);
      await gate;
      if (fail.includes(companionId)) throw new Error("model down");
      return { status: "WRITTEN", entry: null, nextAt: null, failure: null };
    },
    platform: false,
    batch: 5,
    log: message => logs.push(message),
  });
  return { scheduler, queries, written, logs, release };
}

it("writes every due diary as its Owner, one at a time, and keeps going after a failure", async () => {
  const { scheduler, queries, written, logs, release } = setup([{ payload: due }], ["c1"]);
  const round = scheduler.round();
  assert.equal(await scheduler.round(), 0, "rounds never overlap");
  release();
  assert.equal(await round, 2);
  assert.deepEqual(queries, [["select public.due_let_in(public.diary_due($1,$2,$3::jsonb),$3::jsonb,$4) as payload", 100, false, LEGAL_VERSIONS, 5]]);
  assert.deepEqual(written, [["c1", "s1"], ["c2", "s2"]]);
  assert.deepEqual(logs, ["Background diary for c1 failed: model down"]);
});

it("writes several at once where asked to, each of them once, and a slow one holds up none of the others", async () => {
  const all = Array.from({ length: 12 }, (_, i) => ({ companionId: `c${i}`, subject: "s" }));
  const server = { query: async () => ({ rows: [{ payload: all }] }) } as unknown as SqlExecutor;
  const written: string[] = [], ends = new Map<string, () => void>();
  let running = 0, most = 0;
  const scheduler = new BackgroundScheduler({ server, portFor: () => ({}) as ChatPort, due: "chat_reminder_due", what: "reminder", platform: true, batch: 100, atOnce: 3,
    write: async id => {
      written.push(id); running += 1; most = Math.max(most, running);
      await new Promise<void>(resolve => { if (id === "c1") ends.set(id, resolve); else setImmediate(resolve); });
      running -= 1;
    } });
  const round = scheduler.round();
  while (written.length < 12 || running > 1) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([written, running, most], [all.map(one => one.companionId), 1, 3], "everything else is written while c1 still waits for its model");
  ends.get("c1")!();
  assert.equal(await round, 12);
});

it("survives a database that cannot be asked, and an empty answer", async () => {
  const broken = setup(new Error("connection refused"));
  assert.equal(await broken.scheduler.round(), 0);
  assert.deepEqual(broken.logs, ["Background diary round failed: connection refused"]);
  const empty = setup([]);
  assert.equal(await empty.scheduler.round(), 0);
  assert.deepEqual(empty.logs, []);
});

it("runs rounds on a timer until stopped", async () => {
  const { scheduler, queries, release } = setup([{ payload: [] }]);
  release();
  const stop = scheduler.start(5);
  await new Promise(resolve => setTimeout(resolve, 30));
  stop();
  const seen = queries.length;
  assert.ok(seen >= 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(queries.length, seen, "no round after stop");
});

it("finishes the one being written when it is stopped, and takes up no further one", async () => {
  const { scheduler, queries, written, release } = setup([{ payload: due }]);
  const stop = scheduler.start(5);
  while (written.length === 0) await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 15)); // the timer went off again meanwhile: that is not the round to wait for
  let done = false;
  const stopped = stop().then(() => { done = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(done, false, "still being written");
  release();
  await stopped;
  assert.deepEqual([queries.length, written], [1, [["c1", "s1"]]], "the next server writes the other");
});

it("tells those whose refused stay due who is let in, and says when a round was full", async () => {
  const queries: string[] = [], logs: string[] = [];
  const server = { query: async (text: string) => { queries.push(text); return { rows: [{ payload: due }] }; } } as unknown as SqlExecutor;
  const round = (kind: "chat_reminder_due" | "chat_reach_due" | "memory_due" | "life_due" | "diary_due" | "agent_auto_due" | "chat_first_word_due", batch: number) => new BackgroundScheduler({ server, portFor: () => ({}) as ChatPort,
    due: kind, what: "x", platform: true, batch, write: async () => undefined, log: line => logs.push(line) }).round();
  const told = ["chat_reminder_due", "chat_reach_due", "memory_due", "life_due", "diary_due", "agent_auto_due"] as const;
  for (const kind of [...told, "chat_first_word_due"] as const) assert.equal(await round(kind, 3), 2);
  assert.deepEqual(queries, [...told.map(kind => `select public.due_let_in(public.${kind}($1,$2,$3::jsonb),$3::jsonb,$4) as payload`),
    "select public.due_let_in(public.chat_first_word_due($1,$2),$3::jsonb,$4) as payload"]);
  assert.deepEqual(logs, []);
  await round("memory_due", 2);
  assert.deepEqual(logs, ["Background x: 2 in one round, as many as it takes; the others wait for the next"]);
});
