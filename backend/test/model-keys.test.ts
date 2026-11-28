import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import { KeyBox, sealModelKey } from "../src/chat/key-box.ts";
import { ModelKeys, balanceOf, postgresModelKeys, type KeyReport, type ModelKeyStore } from "../src/chat/model-keys.ts";
import { ChatCatalog, type CatalogFile } from "../src/chat/models.ts";
import type { ChatPort } from "../src/chat/port.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

const model = (id: string, provider: string) => ({ id, name: id, provider, model: id, tier: "ECONOMY" as const, inputPerMTok: 1, outputPerMTok: 1, enabled: true });
const file: CatalogFile = {
  defaultModel: "flash", decisionModel: null,
  providers: {
    deepseek: { kind: "openai-compatible", baseUrl: "https://api.deepseek.com", apiKeyEnv: "DEEPSEEK_API_KEY", backupApiKeyEnv: "DEEPSEEK_BACKUP_API_KEY" },
    claude: { kind: "anthropic", apiKeyEnv: "CLAUDE_KEY" },
    unused: { kind: "anthropic", apiKeyEnv: "UNUSED_KEY" },
  },
  models: [model("flash", "deepseek"), model("pro", "deepseek"), model("big", "claude")],
};

it("seals a key so that only the server it was sealed for opens it, under the name it was sealed for", () => {
  const secret = randomBytes(32), box = new KeyBox(secret);
  assert.match(box.publicKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(new KeyBox(secret).publicKey, box.publicKey, "the same server key gives the same pair, restart after restart");
  const sealed = sealModelKey(box.publicKey, "DEEPSEEK_API_KEY", "sk-0123456789abcdef 密钥");
  assert.match(sealed, /^k1\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/);
  assert.ok(!sealed.includes("sk-0123456789abcdef"));
  assert.notEqual(sealModelKey(box.publicKey, "DEEPSEEK_API_KEY", "sk-0123456789abcdef 密钥"), sealed, "never the same text twice");
  assert.equal(new KeyBox(secret).open(sealed, "DEEPSEEK_API_KEY"), "sk-0123456789abcdef 密钥");
  assert.throws(() => box.open(sealed, "DEEPSEEK_BACKUP_API_KEY"), "copied to another name");
  assert.throws(() => new KeyBox(randomBytes(32)).open(sealed, "DEEPSEEK_API_KEY"), "another server");
  // One character of the ciphertext changed (its first: every bit of it counts, unlike the last one's).
  const parts = sealed.split(".");
  parts[4] = `${parts[4]![0] === "A" ? "B" : "A"}${parts[4]!.slice(1)}`;
  assert.throws(() => box.open(parts.join("."), "DEEPSEEK_API_KEY"), "changed");
  for (const broken of ["", "k1.a.b", "v1.a.b.c.d", `${sealed}.x`, sealed.replace("k1.", "k2.")]) {
    assert.throws(() => box.open(broken, "DEEPSEEK_API_KEY"), /Unknown sealed key/);
  }
  assert.throws(() => sealModelKey("abc", "X_KEY", "k"), /Unknown key box/);
  assert.throws(() => new KeyBox(Buffer.alloc(16)), /32 bytes/);
  assert.equal(KeyBox.fromEnv({}), undefined);
  assert.equal(KeyBox.fromEnv({ CONNECTION_SECRET_KEY: ` ${secret.toString("base64")} ` })!.publicKey, box.publicKey);
});

it("takes a key set in the console before the environment's, per name, while the server runs", () => {
  const catalog = new ChatCatalog(file, { DEEPSEEK_API_KEY: " env-first ", CLAUDE_KEY: "  " });
  assert.deepEqual(catalog.keyNames(), [{ name: "DEEPSEEK_API_KEY", provider: "deepseek", backup: false },
    { name: "DEEPSEEK_BACKUP_API_KEY", provider: "deepseek", backup: true }, { name: "CLAUDE_KEY", provider: "claude", backup: false }],
  "the providers that have a model, each once");
  const flash = catalog.models[0]!, big = catalog.models[2]!;
  assert.deepEqual(catalog.apiKeys(flash), ["env-first"]);
  assert.deepEqual([catalog.key("DEEPSEEK_API_KEY"), catalog.key("CLAUDE_KEY")], [{ key: "env-first", from: "ENV" }, undefined]);
  assert.ok(catalog.ready && !catalog.usable(big));
  catalog.store(new Map([["DEEPSEEK_BACKUP_API_KEY", "console-spare"], ["CLAUDE_KEY", " console-claude "], ["DEEPSEEK_API_KEY", "console-first"]]));
  assert.deepEqual(catalog.apiKeys(flash), ["console-first", "console-spare"]);
  assert.deepEqual(catalog.key("CLAUDE_KEY"), { key: "console-claude", from: "STORED" });
  assert.ok(catalog.usable(big));
  catalog.store(new Map([["DEEPSEEK_API_KEY", " "]]));
  assert.deepEqual(catalog.apiKeys(flash), ["env-first"], "cleared in the console: the environment's key is back");
  assert.equal(new ChatCatalog(file, {}).ready, false);
  // What cannot be sent as a key is no key: a line break or an invisible character inside (a bad paste).
  const pasted = new ChatCatalog(file, { DEEPSEEK_API_KEY: "sk-first\nsk-second", CLAUDE_KEY: "ck\u200b", DEEPSEEK_BACKUP_API_KEY: "sk spare" });
  assert.deepEqual(pasted.keyNames().map(({ name }) => pasted.key(name)), [undefined, undefined, undefined]);
  pasted.store(new Map([["DEEPSEEK_API_KEY", "sk-\u0000console"], ["CLAUDE_KEY", "console-claude"]]));
  assert.deepEqual([pasted.key("DEEPSEEK_API_KEY"), pasted.key("CLAUDE_KEY")], [undefined, { key: "console-claude", from: "STORED" }]);
  assert.throws(() => new ChatCatalog({ ...file, providers: { ...file.providers, claude: { kind: "anthropic", apiKeyEnv: `K${"X".repeat(100)}` } } }, {}), /apiKeyEnv/,
    "a name the database would not keep a key under");
});

it("asks a company what is left on a key, where it can be asked", async () => {
  const asked: [string, string][] = [];
  const get = (answer: () => Response | Promise<Response>) => (async (url: string, init: RequestInit) => {
    asked.push([url, (init.headers as Record<string, string>).Authorization!]);
    return answer();
  }) as typeof fetch;
  assert.deepEqual(await balanceOf("deepseek", "sk-1", get(() => Response.json({ is_available: true, balance_infos: [
    { currency: "CNY", total_balance: "110.00", granted_balance: "10.00", topped_up_balance: "100.00" }, { currency: 7, total_balance: 5 }, { total_balance: "x" }, null] }))),
  { ok: true, enough: true, money: [{ currency: "CNY", total: 110, granted: 10, toppedUp: 100 }, { currency: "?", total: 5, granted: 0, toppedUp: 0 }] },
  "an amount the company left out is nothing: the report is kept as JSON, which has no NaN");
  assert.deepEqual(asked, [["https://api.deepseek.com/user/balance", "Bearer sk-1"]]);
  assert.deepEqual(await balanceOf("deepseek", "sk-1", get(() => Response.json(null))), { ok: true, enough: false, money: [] });
  assert.deepEqual(await balanceOf("deepseek", "sk-1", get(() => new Response("no", { status: 401 }))), { ok: false, why: "DeepSeek 回答 401" });
  // A request that failed is told in our own words: the error's text may repeat what was sent, the key included.
  assert.deepEqual(await balanceOf("deepseek", "sk-1", get(() => { throw new Error('Headers.append: "Bearer sk-1" is an invalid header value.'); })),
    { ok: false, why: "连不上厂商" });
  assert.deepEqual(await balanceOf("deepseek", "sk-1", get(() => Promise.reject("odd"))), { ok: false, why: "连不上厂商" });
  assert.deepEqual(await balanceOf("deepseek", "sk-1", get(() => { throw new DOMException("too slow", "TimeoutError"); })), { ok: false, why: "厂商 5 秒内没有回答" });
  assert.equal(await balanceOf("claude", "ck", get(() => Response.json({}))), null, "no balance API: nothing is asked");
  assert.equal(asked.length, 6);
});

it("reads the sealed keys into the catalog, and tells the console what it uses when that changed or ten minutes passed", async () => {
  const box = new KeyBox(randomBytes(32));
  const catalog = new ChatCatalog(file, { DEEPSEEK_API_KEY: "env-first" });
  let rows: unknown = [], now = 1_000_000, down = false;
  const reads: string[] = [], reports: Record<string, KeyReport>[] = [], logs: string[] = [], asked: string[] = [];
  const store: ModelKeyStore = {
    read: async publicHalf => { reads.push(publicHalf); if (down) throw new Error("database down"); return rows; },
    report: async report => { if (down) throw "no"; reports.push(report); },
  };
  const get = (async (_url: string, init: RequestInit) => {
    asked.push((init.headers as Record<string, string>).Authorization!);
    return Response.json({ is_available: true, balance_infos: [{ currency: "CNY", total_balance: "9", granted_balance: "0", topped_up_balance: "9" }] });
  }) as typeof fetch;
  const keys = new ModelKeys(catalog, box, store, { fetch: get, now: () => now, log: message => logs.push(message) });
  const left = { ok: true, enough: true, money: [{ currency: "CNY", total: 9, granted: 0, toppedUp: 9 }] };

  // Nothing set in the console: the environment's key is used, and the first pass says so.
  await keys.refresh();
  assert.deepEqual(reads, [box.publicKey], "the public half goes along with every read");
  assert.deepEqual(reports, [{ DEEPSEEK_API_KEY: { used: "ENV", unreadable: false, balance: left },
    DEEPSEEK_BACKUP_API_KEY: { used: "NONE", unreadable: false, balance: null }, CLAUDE_KEY: { used: "NONE", unreadable: false, balance: null } }]);
  assert.deepEqual(asked, ["Bearer env-first"]);
  // Nothing changed: no second report, no company asked, until ten minutes have passed.
  await keys.refresh();
  now += 9 * 60_000;
  await keys.refresh();
  assert.equal(reports.length, 1);
  now += 60_000;
  await keys.refresh();
  assert.deepEqual([reports.length, asked.length], [2, 2]);

  // An operator sets the first key and a backup; a row that is no key, and one sealed for another server, are passed over.
  rows = [{ name: "DEEPSEEK_API_KEY", sealed: sealModelKey(box.publicKey, "DEEPSEEK_API_KEY", "console-first") },
    { name: "DEEPSEEK_BACKUP_API_KEY", sealed: sealModelKey(box.publicKey, "DEEPSEEK_BACKUP_API_KEY", "console-spare") },
    { name: "CLAUDE_KEY", sealed: sealModelKey(new KeyBox(randomBytes(32)).publicKey, "CLAUDE_KEY", "ck") }, { name: 7, sealed: "x" }, { name: "X_KEY" }, null];
  await keys.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["console-first", "console-spare"]);
  assert.deepEqual(reports.at(-1), { DEEPSEEK_API_KEY: { used: "STORED", unreadable: false, balance: left },
    DEEPSEEK_BACKUP_API_KEY: { used: "STORED", unreadable: false, balance: left }, CLAUDE_KEY: { used: "NONE", unreadable: true, balance: null } });
  assert.deepEqual(asked.slice(2).sort(), ["Bearer console-first", "Bearer console-spare"]);
  await keys.refresh();
  assert.equal(reports.length, 3);

  // The database cannot be read: the keys stay, and it is logged. A report that could not be written is made again.
  down = true;
  await keys.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["console-first", "console-spare"]);
  assert.deepEqual(logs, ["Model keys could not be read: database down"]);
  store.read = async () => { throw "odd"; };
  assert.equal(await keys.load(), undefined);
  assert.equal(logs.at(-1), "Model keys could not be read: unknown error");
  store.read = async publicHalf => { reads.push(publicHalf); return rows; };
  down = false;
  rows = "not a list";
  store.report = async () => { throw "no"; };
  await keys.refresh();
  assert.deepEqual(catalog.apiKeys(catalog.models[0]!), ["env-first"], "the console's keys were taken away");
  assert.equal(logs.at(-1), "Model keys could not be reported: unknown error");
  // The report that could not be written is written on the next pass, as it was made: the company is not asked again for it.
  const askedSoFar = asked.length, written = reports.length;
  store.report = async report => { reports.push(report); };
  await keys.refresh();
  assert.deepEqual([reports.length, asked.length], [written + 1, askedSoFar]);
  assert.equal(reports.at(-1)!.DEEPSEEK_API_KEY!.used, "ENV");
  await keys.refresh();
  assert.equal(reports.length, written + 1);

  // Passes never overlap, and the timer can be stopped.
  let release: () => void = () => undefined;
  store.read = () => new Promise(resolve => { release = () => resolve([]); });
  const first = keys.refresh();
  await keys.refresh();
  release();
  await first;
  // Started: the keys alone are read first (the server waits for that before it listens), then a pass at once and one per interval.
  const ticking = new ModelKeys(catalog, box, { read: async () => { reads.push("tick"); return []; }, report: async () => undefined }, { fetch: get });
  assert.deepEqual(Object.keys((await ticking.load())!), ["state", "unreadable"]);
  const stop = ticking.start(5);
  assert.equal(reads.filter(read => read === "tick").length, 2, "a pass right away");
  // Waits for the timer's first pass itself instead of a fixed time: a busy machine may be late.
  for (let waited = 0; reads.filter(read => read === "tick").length < 3 && waited < 5_000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
  stop();
  const ticks = reads.filter(read => read === "tick").length;
  assert.ok(ticks >= 3);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(reads.filter(read => read === "tick").length, ticks);
  stop();
  new ModelKeys(catalog, box, { read: async () => [], report: async () => undefined }, { fetch: get }).start()();
});

it("reads and reports through the API server's own database functions", async () => {
  const queries: [string, readonly unknown[]][] = [];
  let payload: unknown = [{ name: "A_KEY", sealed: "s" }];
  const server: SqlExecutor = { query: async <Row extends Record<string, unknown>>(text: string, values: readonly unknown[]) => {
    queries.push([text, values]);
    return { rows: (payload === undefined ? [] : [{ payload }]) as unknown as Row[] };
  } };
  const store = postgresModelKeys(server);
  assert.deepEqual(await store.read("public-half"), [{ name: "A_KEY", sealed: "s" }]);
  payload = undefined;
  assert.equal(await store.read("public-half"), undefined);
  await store.report({ A_KEY: { used: "STORED", unreadable: false, balance: null } });
  assert.deepEqual(queries, [["select public.model_keys($1) as payload", ["public-half"]], ["select public.model_keys($1) as payload", ["public-half"]],
    ["select public.model_key_report($1::jsonb)", ['{"A_KEY":{"used":"STORED","unreadable":false,"balance":null}}']]]);
});

it("asks every round whether a platform model can be called, when the scheduler is given a way to ask", async () => {
  const asked: unknown[] = [];
  let ready = false;
  const scheduler = new BackgroundScheduler({
    server: { query: async <Row extends Record<string, unknown>>(_text: string, values: readonly unknown[]) => { asked.push(values[1]); return { rows: [] as Row[] }; } },
    portFor: () => ({}) as ChatPort, due: "diary_due", what: "diary", write: async () => undefined, platform: () => ready,
  });
  await scheduler.round();
  ready = true;
  await scheduler.round();
  assert.deepEqual(asked, [false, true]);
});
