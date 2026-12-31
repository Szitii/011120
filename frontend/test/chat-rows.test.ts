import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatMessage } from "../../contracts/chat.ts";
import { rowPlace, sameMessageGroup } from "../src/chat/screen/message-groups.ts";

const at = (minute: number) => new Date(2026, 11, 20, 12, minute).toISOString();
const said = (id: string, minute: number, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id, companionId: "c", body: id, action: null, mentions: [], status: "SENT", failure: null, retryable: false, sentAt: at(minute), ...more });
/** Written oldest first, as they are read; the page keeps them newest first. */
const places = (rows: ChatMessage[], { local = [] as string[], unread = undefined as string | undefined } = {}) => {
  const messages = [...rows].reverse();
  return Object.fromEntries(messages.map((row, index) => [row.id, rowPlace(messages, index, id => local.includes(id), unread)]));
};

test("一个人接着说的几句连成一块，换人、隔开、撤回、动作都断开", () => {
  const rows = places([said("a", 0), said("b", 1), said("c", 2), said("mine", 2, { companionId: null }), said("d", 3), said("e", 30)]);
  assert.deepEqual([rows.a!.joinsOlder, rows.a!.joinsNewer], [false, true]);
  assert.deepEqual([rows.b!.joinsOlder, rows.b!.joinsNewer], [true, true]);
  assert.deepEqual([rows.c!.joinsOlder, rows.c!.joinsNewer], [true, false]);
  assert.deepEqual([rows.mine!.joinsOlder, rows.mine!.joinsNewer], [false, false]);
  assert.deepEqual([rows.d!.joinsNewer, rows.e!.joinsOlder], [false, false], "a time stands between them");
  assert.ok(rows.a!.time && rows.e!.time);
  assert.equal(rows.b!.time, undefined);
  assert.equal(sameMessageGroup(said("x", 0, { status: "RECALLED" }), said("y", 0)), false);
  assert.equal(sameMessageGroup(said("x", 0, { action: "WAVE" }), said("y", 0)), false);
  assert.equal(sameMessageGroup(said("x", 0, { sentAt: "" }), said("y", 0)), false, "a time nobody knows");
});

test("两边说的块对得上：一行说和下一行相连，下一行也说和它相连", () => {
  const rows = Array.from({ length: 200 }, (_, index) => said(String(index), Math.floor(index * 1.7) + (index % 13 ? 0 : 4), {
    companionId: index % 5 < 3 ? "c" : null, ...(index % 17 ? {} : { status: "RECALLED" }), ...(index % 23 ? {} : { action: "WAVE" }) }));
  const place = places(rows, { unread: "101" });
  for (let index = 1; index < rows.length; index++) {
    assert.equal(place[index]!.joinsOlder, place[index - 1]!.joinsNewer, `between ${index - 1} and ${index}`);
  }
});

test("未读的线、还没发出去的一句，都不和别的连成一块", () => {
  const rows = [said("a", 0), said("b", 1), said("c", 1)];
  const unread = places(rows, { unread: "b" });
  assert.deepEqual([unread.a!.joinsNewer, unread.b!.firstUnread, unread.b!.joinsOlder, unread.b!.joinsNewer, unread.c!.firstUnread], [false, true, false, true, false]);
  const local = places(rows, { local: ["b"] });
  assert.deepEqual([local.a!.joinsNewer, local.c!.joinsOlder], [false, false]);
});

test("家机把做过的动作又写了一遍：挨着的那句不显示，隔得远的、别的动作照常", () => {
  const wave = said("wave", 0, { action: "WAVE", body: null });
  assert.equal(places([wave, said("echo", 1, { body: "（向主人挥了挥手）" })]).echo!.repeatsAction, true);
  assert.equal(places([said("echo", 0, { body: "（向主人挥了挥手）" }), { ...wave, sentAt: at(1) }]).echo!.repeatsAction, true);
  assert.equal(places([wave, said("echo", 1, { body: "（抱了抱主人）" })]).echo!.repeatsAction, false);
  assert.equal(places([wave, said("echo", 3, { body: "（向主人挥了挥手）" })]).echo!.repeatsAction, false);
  assert.equal(places([wave, said("between", 1), said("echo", 1, { body: "（向主人挥了挥手）" })]).echo!.repeatsAction, false);
  assert.equal(places([wave, said("echo", 1, { body: "（向主人挥了挥手）", audio: { durationMs: 900 } })]).echo!.repeatsAction, false);
});
