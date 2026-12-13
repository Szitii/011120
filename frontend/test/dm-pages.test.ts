import { test } from "node:test";
import assert from "node:assert/strict";
import type { DmConversation } from "../../contracts/dms.ts";
import { mergeDmPages } from "../src/messages/mixed-inbox.ts";

const row = (id: string) => ({ id } as DmConversation);
const empty = { items: [], next: null };
const first = { items: [row("a"), row("b")], next: { at: "1", id: "b" } };

test("私信翻页去重，轮询保留后页，首屏边界变化时重新取游标", () => {
  const page = mergeDmPages(empty, first, false);
  const both = mergeDmPages(page, { items: [row("b"), row("c")], next: null }, true);
  const refresh = mergeDmPages(both, first, false);
  assert.deepEqual(refresh.items.map(item => item.id), ["a", "b", "c"]);
  assert.equal(refresh.next, null);
  const next = { at: "2", id: "a" };
  const shifted = mergeDmPages(refresh, { items: [row("new"), row("a")], next }, false);
  assert.deepEqual(shifted.items.map(item => item.id), ["new", "a"]);
  assert.deepEqual(shifted.next, next);
  assert.deepEqual(mergeDmPages(shifted, empty, false).items, []);
});

test("搜索已加载的私信昵称和末条正文，排除待接收与已拒绝请求", async () => {
  const { searchDmInbox } = await import("../src/messages/mixed-inbox.ts");
  const dm = { id: "1", state: "OPEN", other: { displayName: "Alex" }, lastMessage: { body: "散步吗" } } as DmConversation;
  const inbox: DmConversation[] = [dm, { ...dm, state: "REQUEST", requestedByMe: false }, { ...dm, state: "DECLINED" }];
  assert.deepEqual(searchDmInbox(inbox, "alex"), [dm]);
  assert.deepEqual(searchDmInbox(inbox, "散步"), [dm]);
  assert.deepEqual(searchDmInbox(inbox, "  "), []);
});
