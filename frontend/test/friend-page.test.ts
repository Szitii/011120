import test from "node:test";
import assert from "node:assert/strict";
import type { CommunityFollow } from "../../contracts/community.ts";
import { mergeFriends } from "../src/messages/friend-page.ts";

test("好友翻页只显示互关，移除已取关，重复游标不损坏现有结果", () => {
  const row = (id: string, following = true) => ({ actor: { id }, following } as CommunityFollow);
  const first = mergeFriends({ rows: [], seen: new Set() }, { items: [row("a"), row("b", false)], nextCursor: "1" });
  const second = mergeFriends(first, { items: [row("a", false), row("b"), row("b")], nextCursor: "2" });
  assert.throws(() => mergeFriends(second, { items: [], nextCursor: "1" }));
  assert.deepEqual(first.rows.map(item => item.actor.id), ["a"]);
  assert.deepEqual(second.rows.map(item => item.actor.id), ["b"]);
});
