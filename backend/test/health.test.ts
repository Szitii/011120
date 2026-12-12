import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { databaseHealth } from "../src/http/health.ts";

describe("database health for /healthz", () => {
  // A clock the test moves, and a database that answers as the test says.
  const setup = () => {
    const state = { now: 1_000_000, up: true, asked: 0 };
    const health = databaseHealth(async () => { state.asked += 1; if (!state.up) throw new Error("no database"); }, () => state.now);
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

  it("does not wait for a database that does not answer at all", async () => {
    const health = databaseHealth(() => new Promise(() => undefined));
    const started = Date.now();
    assert.deepEqual(await health(), { ok: false, database: "DOWN" });
    assert.ok(Date.now() - started < 4_500);
  });
});
