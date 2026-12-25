import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatReminder } from "../../contracts/chat.ts";
import { decodeReminderSettings, MAX_PENDING_NOTICES, planReminderNotices, type PendingNotice } from "../src/push/reminder-plan.ts";
import { localReminderDestination } from "../src/push/destination.ts";
import { onRemindersChanged, remindersChanged } from "../src/chat/reminders.ts";
import { createQueue } from "../src/state/in-order.ts";

const now = Date.parse("2026-12-23T12:00:00Z");
const reminder = (id: string, dueAt: string, status: ChatReminder["status"] = "WAITING"): ChatReminder => ({ id, dueAt, note: `带伞 ${id}`, status });
const companion = (companionId: string, items?: ChatReminder[]) => ({ companionId, name: "小满", ...(items ? { items } : {}) });
const plan = (companions: ReturnType<typeof companion>[], pending: PendingNotice[] = [], showContent = false, exact = true) =>
  planReminderNotices({ ownerId: "o", companions, pending: pending.map(notice => ({ exact: true, ...notice })), now, showContent, exact });

test("waiting reminders in the future are scheduled, soonest first, without what they say", () => {
  const { cancel, schedule } = plan([companion("a", [reminder("late", "2026-12-24T00:00:00Z"), reminder("soon", "2026-12-23T12:01:00Z"),
    reminder("past", "2026-12-23T11:59:00Z"), reminder("now", "2026-12-23T12:00:00Z"), reminder("bad", "明天"),
    reminder("sent", "2026-12-25T00:00:00Z", "SENT"), reminder("cancelled", "2026-12-25T00:00:00Z", "CANCELLED")])]);
  assert.deepEqual(cancel, []);
  assert.deepEqual(schedule.map(notice => notice.identifier.split(":")[3]), ["soon", "late"]);
  for (const notice of schedule) assert.doesNotMatch(notice.title + notice.body, /带伞|小满/);
  const shown = plan([companion("a", [reminder("soon", "2026-12-23T12:01:00Z")])], [], true).schedule[0];
  assert.deepEqual([shown.title, shown.body], ["小满", "提醒你：带伞 soon"]);
});

test("a due time is an instant: the zone it is written in changes nothing", () => {
  const at = (dueAt: string) => plan([companion("a", [reminder("r", dueAt)])]).schedule[0];
  assert.equal(at("2026-12-24T08:00:00+08:00").at, Date.parse("2026-12-24T00:00:00Z"));
  assert.deepEqual(at("2026-12-24T08:00:00+08:00"), at("2026-12-24T00:00:00.000Z"));
  assert.deepEqual(at("2026-12-23T19:00:00-05:00"), at("2026-12-24T00:00:00Z"));
});

test("what is scheduled already stays, what is done, moved or no longer wanted goes", () => {
  const wanted = [companion("a", [reminder("r", "2026-12-24T00:00:00Z")])];
  const [notice] = plan(wanted).schedule;
  const { identifier, title, body } = notice;
  assert.deepEqual(plan(wanted, [{ identifier, title, body }]), { cancel: [], schedule: [] });
  assert.deepEqual(plan([companion("a", [])], [{ identifier, title, body }]), { cancel: [identifier], schedule: [] });
  const moved = plan([companion("a", [reminder("r", "2026-12-24T01:00:00Z")])], [{ identifier, title, body }]);
  assert.deepEqual([moved.cancel, moved.schedule.length], [[identifier], 1]);
  // The same reminder with other words replaces itself.
  const worded = plan(wanted, [{ identifier, title, body }], true);
  assert.deepEqual([worded.cancel, worded.schedule.map(item => item.identifier)], [[], [identifier]]);
});

test("allowed to ring on the minute, or no longer: what is scheduled is scheduled again", () => {
  const wanted = [companion("a", [reminder("r", "2026-12-24T00:00:00Z")]), companion("unread")];
  const [{ identifier, title, body }] = plan(wanted).schedule;
  const kept = { identifier: "reminder:o:unread:r:1", exact: false };
  const later = plan(wanted, [{ identifier, title, body, exact: false }, kept]);
  assert.deepEqual([later.cancel, later.schedule.map(notice => notice.identifier)], [[], [identifier]]);
  assert.equal(plan(wanted, [{ identifier, title, body, exact: true }], false, false).schedule.length, 1);
  assert.equal(plan(wanted, [{ identifier, title, body, exact: false }], false, false).schedule.length, 0);
  // One an older version of the app scheduled does not say.
  assert.equal(plan(wanted, [{ identifier, title, body, exact: undefined }]).schedule.length, 1);
});

test("a list that could not be read keeps its notices; another account's and a removed companion's go; other notices are not ours", () => {
  const pending = ["reminder:o:a:r:1", "reminder:o:gone:r:1", "reminder:other:a:r:1", "something-else"].map(identifier => ({ identifier }));
  assert.deepEqual(plan([companion("a")], pending), { cancel: ["reminder:o:gone:r:1", "reminder:other:a:r:1"], schedule: [] });
  assert.deepEqual(plan([], pending).cancel, ["reminder:o:a:r:1", "reminder:o:gone:r:1", "reminder:other:a:r:1"]);
});

test("the soonest ones win when the phone can hold no more", () => {
  const many = Array.from({ length: 80 }, (_, i) => reminder(String(i), new Date(now + (80 - i) * 60_000).toISOString()));
  const { schedule } = plan([companion("a", many.slice(0, 40)), companion("b", many.slice(40))]);
  assert.equal(schedule.length, MAX_PENDING_NOTICES);
  assert.equal(schedule[0].at, now + 60_000);
  assert.equal(schedule.at(-1)!.at, now + 64 * 60_000);
  const busy = [{ identifier: "something-else" }, { identifier: "reminder:o:unread:r:1" }];
  assert.equal(plan([companion("a", many), companion("unread")], busy).schedule.length, MAX_PENDING_NOTICES - 2);
});

test("the lock screen stays private unless the saved choice clearly says otherwise", () => {
  for (const raw of [null, "", "{", "null", "[]", '{"showContent":"yes"}']) assert.equal(decodeReminderSettings(raw).showContent, false);
  assert.deepEqual(decodeReminderSettings('{"showContent":true,"declined":true}'), { showContent: true, declined: true });
  assert.deepEqual(decodeReminderSettings('{"declined":false,"pushDeclined":true}'), { showContent: false, declined: false, pushDeclined: true });
});

test("tapping a reminder opens its chat, only for the account that set it", () => {
  const companionId = "12345678-1234-4234-8234-123456789abc";
  const data = { kind: "LOCAL_REMINDER", ownerId: "o", companionId };
  assert.deepEqual(localReminderDestination(data, "o"), { tab: "messages", route: { type: "chat", companionId, fromTab: "messages" } });
  assert.equal(localReminderDestination(data, "other"), undefined);
  assert.equal(localReminderDestination(data, undefined), undefined);
  assert.equal(localReminderDestination({ ...data, companionId: "x" }, "o"), undefined);
  assert.equal(localReminderDestination({ ...data, kind: "REMINDER" }, "o"), undefined);
});

test("a reminder change reaches whoever listens, until they stop", () => {
  const seen: string[] = [];
  const stop = onRemindersChanged(id => seen.push(id));
  remindersChanged("a");
  stop();
  remindersChanged("b");
  assert.deepEqual(seen, ["a"]);
});

test("a slow reading of the list cannot bring back a reminder cancelled meanwhile, and a failure stops nothing", async () => {
  const inOrder = createQueue();
  let onServer = ["r"], onPhone: string[] = [];
  let answer!: () => void;
  const slow = inOrder(async () => {
    const list = onServer;
    await new Promise<void>(resolve => { answer = resolve; });
    onPhone = list;
  });
  await Promise.resolve();
  onServer = [];
  const failed = inOrder(async () => { throw new Error("offline"); });
  const last = inOrder(async () => { onPhone = onServer; return "done"; });
  answer();
  await slow;
  assert.deepEqual(onPhone, ["r"]);
  await assert.rejects(failed, /offline/);
  assert.equal(await last, "done");
  assert.deepEqual(onPhone, []);
});
