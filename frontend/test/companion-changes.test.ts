import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiProblemError } from "../src/api/errors.ts";
import type { OwnerCompanionCollection } from "../src/contracts.ts";
import { deleteCompanion, savedWords } from "../src/shell/companion-changes.ts";
import { initialNavigationState, pushRoute, selectTab, withoutCompanionPages, type Route } from "../src/state/navigation.ts";

const list = (...ids: string[]) => async () => ({ items: ids.map(companionId => ({ companionId })) }) as unknown as OwnerCompanionCollection;
const refuse = (status: number) => async () => { throw new ApiProblemError(status, "NOT_FOUND", "", "", "trace"); };

test("删家机：服务器说删了就算；说找不到时，名单里真的没有了才算；别的错照样报", async () => {
  assert.equal(await deleteCompanion("a", async () => ({ deleted: true }), refuse(500)), undefined, "the list is not asked");
  assert.deepEqual((await deleteCompanion("a", refuse(404), list("b")))?.items.map(item => item.companionId), ["b"]);
  await assert.rejects(deleteCompanion("a", refuse(404), list("a", "b")), ApiProblemError);
  await assert.rejects(deleteCompanion("a", refuse(500), list("b")), ApiProblemError);
  await assert.rejects(deleteCompanion("a", async () => ({ deleted: false }) as never, list("b")));
});

test("删完去哪：还在那一页就回小家；已经走开了，只拿掉和 TA 有关的页面", () => {
  const settings: Route = { type: "chat-settings", companionId: "a" };
  const chats = pushRoute(selectTab(initialNavigationState(), "messages"), { type: "chat", companionId: "a" });
  const there = pushRoute(chats, settings);
  assert.deepEqual(withoutCompanionPages(there, settings, "a"), selectTab(there, "home"));

  const post: Route = { type: "community-target", target: { type: "detail", id: "p" } };
  let away = pushRoute(there, { type: "community-target", target: { type: "profile", companionId: "a" } });
  away = pushRoute(pushRoute(away, { type: "chat", companionId: "b" }), post);
  assert.deepEqual(withoutCompanionPages(away, settings, "a").stack, [{ type: "root", tab: "messages" }, { type: "chat", companionId: "b" }, post]);
  assert.equal(withoutCompanionPages(away, settings, "c"), away);
});

test("存好以后说什么：新建、改过、还要接着接入各一句；公开的名字没跟着变时多说一句", () => {
  assert.deepEqual(savedWords("小满", { existing: false }), ["已保存「小满」"]);
  assert.deepEqual(savedWords("小满", { existing: false, connection: "community" }), ["已保存「小满」，可继续接入"]);
  assert.deepEqual(savedWords("小满", { existing: true, publicName: "小满" }), ["已更新「小满」"]);
  assert.equal(savedWords("小满", { existing: true, publicName: "旧名字" }).length, 2);
});
