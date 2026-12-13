import test from "node:test";
import assert from "node:assert/strict";
import { privateUnreadCount, shouldOfferBirthdayEntry } from "../src/dms/permission.ts";
import { mergeBadgeState } from "../src/state/badges.ts";

test("privateUnreadCount aggregates dms and dmRequests only when dms are enabled", () => {
  assert.equal(privateUnreadCount(true, { dms: 2, dmRequests: 3 }), 5);
  assert.equal(privateUnreadCount(true, { dms: 0, dmRequests: 1 }), 1);
  assert.equal(privateUnreadCount(false, { dms: 2, dmRequests: 3 }), 0);
  assert.equal(privateUnreadCount(true, undefined), 0);
});

test("shouldOfferBirthdayEntry shows fill-in guidance only for age blocks when birthDate is missing", () => {
  assert.equal(shouldOfferBirthdayEntry("BIRTH_DATE_REQUIRED", false), true);
  assert.equal(shouldOfferBirthdayEntry("DM_MINOR_PROTECTED", false), true);
  assert.equal(shouldOfferBirthdayEntry("AGE_RESTRICTED", false), true);
  assert.equal(shouldOfferBirthdayEntry("BIRTH_DATE_REQUIRED", true), false);
  assert.equal(shouldOfferBirthdayEntry("DM_LIMIT", false), false);
});

test("mergeBadgeState preserves reference identity when polled badge data is unchanged", () => {
  const initial = { key: "owner:1", data: { chats: 1, dms: 2, dmRequests: 0 } };
  const unchanged = mergeBadgeState(initial, "owner:1", { chats: 1, dms: 2, dmRequests: 0 });
  assert.equal(unchanged, initial);

  const changedCount = mergeBadgeState(initial, "owner:1", { chats: 1, dms: 3, dmRequests: 0 });
  assert.notEqual(changedCount, initial);
  assert.equal(changedCount.data.dms, 3);

  const changedKey = mergeBadgeState(initial, "owner:2", { chats: 1, dms: 2, dmRequests: 0 });
  assert.notEqual(changedKey, initial);
  assert.equal(changedKey.key, "owner:2");
});
