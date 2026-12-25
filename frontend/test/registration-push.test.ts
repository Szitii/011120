import test from "node:test";
import assert from "node:assert/strict";
import { reconcileBirthDate, resumeRegistration } from "../src/auth/birth-date.ts";
import { deferPushNavigation, pushStep } from "../src/push/destination.ts";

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
  assert.equal(deferPushNavigation([{ type: "compose-post" }, { type: "legal", doc: "PRIVACY" }]), true);
  assert.equal(deferPushNavigation([{ type: "root", tab: "world" }]), false);
  assert.equal(deferPushNavigation([{ type: "social-activation", companionId: "c", identityId: "i", displayName: "小满" }]), true, "a public introduction is being written there");
});

test("a push waits while a sheet or identity transition covers the current tab", () => {
  assert.equal(deferPushNavigation([{ type: "root", tab: "messages" }], true), true);
  assert.equal(deferPushNavigation([{ type: "root", tab: "messages" }], false), false);
});

test("an old empty read cannot undo a confirmed date, server corrections still apply", () => {
  const empty = { birthDate: null, minor: false };
  const saved = { birthDate: "1990-01-01", minor: false };
  const correction = { birthDate: "2015-01-01", minor: true };
  assert.equal(reconcileBirthDate(undefined, empty), empty);
  assert.equal(reconcileBirthDate(saved, empty), saved);
  assert.equal(reconcileBirthDate(saved, correction), correction);
});

test("点了通知：开关读到了才决定，盖着抽屉时等着，看着家机视角时先切回用户，只切一次", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const at = { features: { push: true, userDms: true }, ownerId: "me", viewerKind: "OWNER", covered: false, askedForOwner: false,
    stack: [{ type: "root", tab: "world" }] } satisfies Parameters<typeof pushStep>[1];
  const dm = { kind: "DM", conversationId: id, messageId: id };
  assert.deepEqual(pushStep(dm, at), { tab: "messages", route: { type: "dm-thread", conversationId: id, messageId: id } });
  assert.equal(pushStep(dm, { ...at, features: undefined }), "wait");
  assert.equal(pushStep(dm, { ...at, features: { push: true, userDms: false } }), "drop");
  assert.equal(pushStep(dm, { ...at, covered: true }), "wait");
  assert.equal(pushStep(dm, { ...at, stack: [{ type: "compose-post" }] }), "wait");
  assert.equal(pushStep(dm, { ...at, viewerKind: "COMPANION" }), "switch");
  assert.equal(pushStep(dm, { ...at, viewerKind: "COMPANION", askedForOwner: true }), "drop");
  assert.equal(typeof pushStep({ kind: "LIKE", postId: id }, { ...at, viewerKind: "COMPANION" }), "object", "the community is open to a companion too");
  assert.equal(pushStep({ kind: "SUPPORT" }, { ...at, stack: [{ type: "root", tab: "messages" }, { type: "feedback" }] }), "drop", "it is open already");
  assert.equal(typeof pushStep({ kind: "LOCAL_REMINDER", ownerId: "me", companionId: id }, { ...at, features: undefined }), "object",
    "the phone's own reminder does not depend on a switch");
});
