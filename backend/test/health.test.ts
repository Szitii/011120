import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { chatFromEnvironment } from "../src/chat/setup.ts";
import { databaseHealth } from "../src/http/health.ts";
import { createMobileHttpServer } from "../src/http/mobile-server.ts";

describe("database health for /healthz", () => {
  // A clock the test moves, and a database that answers as the test says.
  const setup = () => {
    const state = { now: 1_000_000, up: true, readOnly: false, asked: 0 };
    const health = databaseHealth(async () => { state.asked += 1; if (!state.up) throw new Error("no database"); return { readOnly: state.readOnly }; }, () => state.now);
    return { state, health };
  };

  it("is fit to serve once the database has answered", async () => {
    const { state, health } = setup();
    assert.deepEqual(await health(), { ok: true, database: "UP" });
    assert.equal(state.asked, 1);
  });

  it("is not fit on a server that has just started until the database answers once", async () => {
    const { state, health } = setup();
    state.up = false;
    assert.deepEqual(await health(), { ok: false, database: "DOWN" });
    state.up = true;
    state.now += 5_000;
    assert.deepEqual(await health(), { ok: true, database: "UP" });
  });

  it("rides out a hiccup, and gives up after a minute and a half without an answer", async () => {
    const { state, health } = setup();
    await health();
    state.up = false;
    for (const later of [30_000, 60_000]) {
      state.now = 1_000_000 + later;
      assert.deepEqual(await health(), { ok: true, database: "DOWN" }, `${later} ms`);
    }
    state.now = 1_000_000 + 90_000;
    assert.deepEqual(await health(), { ok: false, database: "DOWN" });
    // And it is fit again with the next answer.
    state.up = true;
    state.now += 5_000;
    assert.deepEqual(await health(), { ok: true, database: "UP" });
  });

  it("asks the database at most once in five seconds, however often it is called", async () => {
    const { state, health } = setup();
    await Promise.all([health(), health(), health()]);
    state.now += 4_999;
    await health();
    assert.equal(state.asked, 1);
    state.now += 1;
    await health();
    assert.equal(state.asked, 2);
  });

  it("says when the database takes no writes or the sign-in service is down, and stays fit: another server could do no better", async () => {
    const { state, health } = setup();
    state.readOnly = true;
    assert.deepEqual(await health(), { ok: true, database: "READ_ONLY" });
    let now = 1_000_000, signIn = true, asked = 0;
    const both = databaseHealth(async () => ({ readOnly: false }), () => now, async () => { asked += 1; if (!signIn) throw new Error("500"); });
    assert.deepEqual(await both(), { ok: true, database: "UP", signIn: "UP" });
    signIn = false;
    now += 29_999;
    assert.deepEqual([(await both()).signIn, asked], ["UP", 1], "asked at most twice a minute");
    now += 1;
    assert.deepEqual([await both(), asked], [{ ok: true, database: "UP", signIn: "DOWN" }, 2]);
    now += 600_000;
    assert.equal((await both()).ok, true, "however long it lasts");
  });

  it("does not wait for a database that does not answer at all", async () => {
    const health = databaseHealth(() => new Promise(() => undefined));
    const started = Date.now();
    assert.deepEqual(await health(), { ok: false, database: "DOWN" });
    assert.ok(Date.now() - started < 4_500);
  });

  it("tells of the platform's models, which take nobody out of service", async () => {
    let model: "UP" | "DOWN" = "UP";
    const chat = chatFromEnvironment("supabase-auth", { DEEPSEEK_API_KEY: "sk-test" });
    assert.equal(chat.model?.(), "UP");
    assert.equal(chatFromEnvironment("supabase-auth", {}).model, undefined, "no models, nothing to say of them");
    const server = createMobileHttpServer({ resolve: async () => { throw new Error("nobody signs in for this"); } }, "supabase-auth", { ...chat, model: () => model },
      async () => ({ ok: true, database: "UP" }));
    const port = await new Promise<number>(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
    try {
      for (model of ["UP", "DOWN"] as const) {
        const response = await fetch(`http://127.0.0.1:${port}/healthz`), { ok, database, model: said } = await response.json() as Record<string, unknown>;
        assert.deepEqual([response.status, ok, database, said], [200, true, "UP", model]);
      }
    } finally { server.close(); }
  });
});
