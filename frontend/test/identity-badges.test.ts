import test from "node:test";
import assert from "node:assert/strict";
import { mergeBadgeState, unreadFor } from "../src/state/badges.ts";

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
