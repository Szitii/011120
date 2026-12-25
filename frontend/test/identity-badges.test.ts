import test from "node:test";
import assert from "node:assert/strict";
import { badgeNumbers, mergeBadgeState, unreadFor, withNoticeRead } from "../src/state/badges.ts";
import { createNoticeReads } from "../src/shell/notice-reads.ts";

test("同 ID 的用户、家机未读互不借用，缺失和异常计数不展示", () => {
  const rows = [{ actorKind: "OWNER" as const, actorId: "same", unread: 3 },
    { actorKind: "COMPANION" as const, actorId: "same", unread: 5 }];
  assert.equal(unreadFor(rows, "OWNER", "same"), 3);
  assert.equal(unreadFor(rows, "COMPANION", "same"), 5);
  assert.equal(unreadFor(rows, "COMPANION"), 0);
  assert.equal(unreadFor([{ ...rows[0], unread: -2 }], "OWNER", "same"), 0);
});

test("账号变化即使计数相同也不沿用旧快照", () => {
  const previous = mergeBadgeState(undefined, "a", { chats: 1 });
  assert.notEqual(mergeBadgeState(previous, "b", previous.data), previous);
});

const data = { chats: 4, ownerInbox: 2, feedback: 0, support: 1,
  community: [{ actorKind: "OWNER" as const, actorId: "me", unread: 3 }, { actorKind: "COMPANION" as const, actorId: "c", unread: 5 }] };
const mine = { actorKind: "OWNER" as const, actorId: "me", chats: undefined, direct: 0, asUser: true, reading: undefined };

test("显示的数字：会话列表里数出来的优先，正在标已读的先减掉，不会减成负数", () => {
  assert.deepEqual(badgeNumbers(data, mine), { community: 3, ownerInbox: 2, chats: 4, support: 1, messagesTab: { kind: "count", count: 5 } });
  assert.equal(badgeNumbers(data, { ...mine, chats: 0 }).chats, 0);
  const reading = badgeNumbers(data, { ...mine, reading: { community: 1, ownerInbox: 9 } });
  assert.deepEqual([reading.community, reading.ownerInbox], [2, 0]);
  assert.deepEqual(badgeNumbers(undefined, mine).messagesTab, { kind: "none" });
});

test("家机视角只有社区通知：聊天、小家和官方对话的数字不带过去", () => {
  assert.deepEqual(badgeNumbers(data, { ...mine, actorKind: "COMPANION", actorId: "c", asUser: false, chats: 9 }),
    { community: 5, ownerInbox: 0, chats: 0, support: 0, messagesTab: { kind: "dot" } });
});

test("服务器说这条通知已读：只减它那一边、当前这个身份的一条", () => {
  assert.equal(withNoticeRead(data, "ownerInbox", "OWNER", "me").ownerInbox, 1);
  assert.deepEqual(withNoticeRead(data, "community", "COMPANION", "c").community.map(row => row.unread), [3, 4]);
  assert.equal(withNoticeRead({ ...data, ownerInbox: 0 }, "ownerInbox", "OWNER", "me").ownerInbox, 0);
});

test("点开几条通知：全部有了回音才去重读数字；没成的不算已读；换了身份以后什么也不做", () => {
  const did: string[] = [];
  const reads = createNoticeReads({ begin: () => did.push("begin"), change: counts => did.push(`${counts.community}/${counts.ownerInbox}`),
    read: source => did.push(source), settled: () => did.push("settled") });
  reads.begin("community")(true);
  assert.deepEqual(did, [], "not in use yet");
  reads.open();
  const first = reads.begin("community"), second = reads.begin("ownerInbox");
  assert.equal(reads.busy(), true);
  first(true);
  second(false);
  assert.deepEqual(did, ["begin", "1/0", "begin", "1/1", "community", "0/1", "0/0", "settled"]);
  assert.equal(reads.busy(), false);
  const late = reads.begin("community");
  reads.close();
  did.length = 0;
  late(true);
  reads.refresh();
  assert.deepEqual(did, []);
});
