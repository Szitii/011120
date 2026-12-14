import test from "node:test";
import assert from "node:assert/strict";
import { resumeRegistration } from "../src/auth/birth-date.ts";
import { deferPushNavigation } from "../src/push/destination.ts";

test("registration resumes only with a valid date scoped to a current session", async () => {
  const writes: string[] = [];
  const save = async (date: string) => writes.push(date);
  for (const date of [null, "2025-01-01", "invalid"]) {
    assert.equal(await resumeRegistration(() => true, async () => date, save), false);
  }
  let current = true;
  assert.equal(await resumeRegistration(() => current, async () => {
    current = false;
    return "1990-01-01";
  }, save), false);
  assert.deepEqual(writes, []);
  assert.equal(await resumeRegistration(() => true, async () => "1990-01-01", save), true);
  assert.deepEqual(writes, ["1990-01-01"]);
});

test("another device setting the date allows rechecking identity, other failures retain the pending date", async () => {
  let cleared = 0;
  const attempt = (code: string) => resumeRegistration(() => true, async () => "1990-01-01",
    async () => { throw { code }; }, async () => { cleared++; });
  await assert.rejects(attempt("UNDERAGE"));
  assert.equal(cleared, 0);
  assert.equal(await attempt("BIRTH_DATE_SET"), true);
  assert.equal(cleared, 1);
});

test("push waits for the editor even when another screen is on top", () => {
  assert.equal(deferPushNavigation([{ type: "compose-post" }, { type: "legal", doc: "privacy" }]), true);
  assert.equal(deferPushNavigation([{ type: "root", tab: "world" }]), false);
});
