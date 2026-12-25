import assert from "node:assert/strict";
import { it } from "node:test";
import { AccountPurger, MediaCleaner, type AccountPurgerOptions } from "../src/accounts/purge.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

const access = { url: "https://project.supabase.co", key: "sb_publishable_x", email: "clean@example.test", password: "pw" };

/** A database that answers each function from a list (an Error is thrown), and remembers what was asked. */
function database(answers: Record<string, unknown[]>) {
  const asked: [string, readonly unknown[]][] = [];
  const query = async (text: string, values: readonly unknown[]) => {
    const name = /public\.(\w+)\(/.exec(text)![1]!;
    asked.push([name, values]);
    const answer = answers[name]?.shift();
    if (answer instanceof Error) throw answer;
    return { rows: [{ r: answer ?? null }] };
  };
  return { server: { query } as unknown as SqlExecutor, asked, names: () => asked.map(([name]) => name) };
}
function purger(answers: Record<string, unknown[]>, more: Partial<AccountPurgerOptions> = {}) {
  const db = database(answers), lines: Record<string, unknown>[] = [];
  return { ...db, lines, purger: new AccountPurger({ server: db.server, log: line => lines.push(line), ...more }) };
}

it("empties the accounts that are due, batch after batch, and logs counts only", async () => {
  const { purger: one, asked, lines } = purger({ account_purge_due: [["a", "b", "c"]],
    account_purge_step: [{ done: false, counts: { chat_messages: 500 } }, { done: true, counts: { chat_messages: 700, files: 2 } }, null, { done: true, counts: {} }] }, { rows: 500 });
  assert.equal(await one.round(), 2, "b was taken by another server");
  assert.deepEqual(asked, [["account_purge_due", [100]], ["account_purge_step", ["a", 500]], ["account_purge_step", ["a", 500]], ["account_purge_step", ["b", 500]],
    ["account_purge_step", ["c", 500]], ["account_evidence_expire", []]]);
  assert.deepEqual(lines, [{ event: "account_purged", ownerId: "a", rows: { chat_messages: 700, files: 2 } }, { event: "account_purged", ownerId: "c", rows: {} }]);
});

it("goes on with the next account when one fails, and does nothing when nothing is due or the database is down", async () => {
  const failing = purger({ account_purge_due: [["a", "b"]], account_purge_step: [new Error("x".repeat(300)), { done: true, counts: {} }] });
  assert.equal(await failing.purger.round(), 1);
  assert.deepEqual(failing.lines[0], { event: "account_purge_failed", ownerId: "a", message: "x".repeat(200) });
  const idle = purger({ account_purge_due: [[]] });
  assert.equal(await idle.purger.round(), 0);
  assert.deepEqual([idle.names(), idle.lines], [["account_purge_due", "account_evidence_expire"], []]);
  const down = purger({ account_purge_due: [new Error("no connection")] });
  assert.equal(await down.purger.round(), 0);
  assert.deepEqual(down.lines, [{ event: "account_purge_round_failed", message: "no connection" }]);
});

it("stops after the batch that is running, and never runs two rounds at once", async () => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const names: string[] = [];
  const server = { query: async (text: string) => {
    names.push(/public\.(\w+)\(/.exec(text)![1]!);
    if (names.at(-1) === "account_purge_due") return { rows: [{ r: ["a", "b"] }] };
    await held;
    return { rows: [{ r: { done: false, counts: {} } }] };
  } } as unknown as SqlExecutor;
  const one = new AccountPurger({ server, log: () => undefined });
  const stop = one.start(3_600_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await one.round(), 0, "one is running");
  let done = false;
  const stopped = stop().then(() => { done = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(done, false, "the batch is still running");
  release();
  await stopped;
  assert.deepEqual(names, ["account_purge_due", "account_purge_step"]);
});

it("deletes voices at the company that made them, and keeps the ones it could not", async () => {
  const gone: string[] = [];
  const voices = { provider: "minimax", forget: async (voice: string) => { if (voice === "v2") throw new Error("HTTP 500"); gone.push(voice); } };
  const { purger: one, asked, lines } = purger({ account_purge_due: [[]],
    closed_voices: [[{ id: "own-2", provider: "minimax", providerVoice: "v2" }, { id: "own-x", provider: "other", providerVoice: "vx" }, { id: "own-1", provider: "minimax", providerVoice: "v1" }]] }, { voices });
  await one.round();
  assert.deepEqual([gone, asked.filter(([name]) => name === "closed_voice_forgotten")], [["v1"], [["closed_voice_forgotten", ["own-1"]]]],
    "one that fails does not keep the next waiting");
  assert.deepEqual(lines, [{ event: "closed_voice_failed", voice: "own-2", message: "HTTP 500" }]);
});

it("deletes the files opened to its cleaner with that sign-in, until none is opened any more", async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const storage = (status: number) => (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return url.includes("/auth/v1/token") ? Response.json({ access_token: "token-1", expires_in: 3600, user: { id: "cleaner-1" } }) : new Response("[]", { status });
  }) as unknown as typeof fetch;
  const { purger: one, asked, lines } = purger({ account_purge_due: [[]], media_trash_claim: [["chat/1.jpg", "avatar/2.png"], ["chat/3.jpg"], []], media_trash_done: [2, 0] },
    { files: new MediaCleaner(access, storage(200)) });
  await one.round();
  assert.deepEqual(asked.filter(([name]) => name.startsWith("media")), [["media_trash_claim", ["cleaner-1", 100]], ["media_trash_done", [["chat/1.jpg", "avatar/2.png"]]],
    ["media_trash_claim", ["cleaner-1", 100]], ["media_trash_done", [["chat/3.jpg"]]], ["media_trash_claim", ["cleaner-1", 100]]]);
  assert.deepEqual(lines, [{ event: "closed_files_removed", files: 2 }]);
  assert.equal(sent.length, 3, "one sign-in, two deletions");
  assert.deepEqual([sent[1]!.url, sent[1]!.init.method, sent[1]!.init.body, sent[1]!.init.headers], ["https://project.supabase.co/storage/v1/object/media", "DELETE",
    JSON.stringify({ prefixes: ["chat/1.jpg", "avatar/2.png"] }), { apikey: "sb_publishable_x", authorization: "Bearer token-1", "content-type": "application/json" }]);

  const refused = purger({ account_purge_due: [[]], media_trash_claim: [["chat/1.jpg"]] }, { files: new MediaCleaner(access, storage(403)) });
  await refused.purger.round();
  assert.deepEqual([refused.names().includes("media_trash_done"), refused.lines], [false, [{ event: "closed_files_failed", message: "Storage answered 403" }]]);
});
