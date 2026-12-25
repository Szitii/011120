import { test } from "node:test";
import assert from "node:assert/strict";
import { allCompanions, listed, patchCompanion, rosterItems, saveCompanion, withoutCompanion, type Roster } from "../src/shell/roster.ts";
import type { OwnerCompanionSummary } from "../src/contracts.ts";

const companion = (companionId: string, change: Partial<OwnerCompanionSummary> = {}): OwnerCompanionSummary => ({
  companionId, displayName: companionId, identityId: `i-${companionId}`, identityVersion: 1,
  approvedFields: ["name"], status: "ACTIVE", socialReady: false, ...change,
});
const roster = (ids: string[], created?: OwnerCompanionSummary): Roster => ({ state: listed({ items: ids.map(id => companion(id)) }), created });
const ids = (items: readonly OwnerCompanionSummary[]) => items.map(item => item.companionId);

test("刚建好的家机：名单里还没有时排在最后，名单里有了就只算一个，以名单为准", () => {
  assert.deepEqual(ids(allCompanions(roster(["a"], companion("b")))), ["a", "b"]);
  assert.deepEqual(ids(allCompanions(roster([], companion("b")))), ["b"]);
  const both = allCompanions(roster(["a", "b"], companion("b", { displayName: "旧名字" })));
  assert.deepEqual(both.map(item => item.displayName), ["a", "b"]);
});

test("名单还没读到时也存得下新家机；改名不丢掉已经公开的社区身份", () => {
  const first = saveCompanion({ state: { kind: "loading" } }, companion("a"));
  assert.deepEqual(ids(rosterItems(first)), ["a"]);
  assert.equal(first.created?.companionId, "a");
  const open = patchCompanion(roster(["a", "b"]), "b", { socialReady: true, handle: "bb" });
  const renamed = rosterItems(saveCompanion(open, companion("b", { displayName: "新名字" })));
  assert.deepEqual(renamed.map(({ displayName, socialReady }) => [displayName, socialReady]), [["a", false], ["新名字", true]]);
});

test("改一位：名单和刚建好的那位一起改，别的家机不动，没读到的名单还是没读到", () => {
  const next = patchCompanion(roster(["a", "b"], companion("b")), "b", { avatar: "preset:1" });
  assert.deepEqual(rosterItems(next).map(item => item.avatar), [undefined, "preset:1"]);
  assert.equal(next.created?.avatar, "preset:1");
  assert.deepEqual(patchCompanion({ state: { kind: "loading" }, created: companion("b") }, "b", { avatar: "preset:1" }).state, { kind: "loading" });
});

test("删掉一位：两处都没有了；删到一个不剩就是空的；问过服务器就用它的名单", () => {
  const left = withoutCompanion(roster(["a", "b"], companion("b")), "b");
  assert.deepEqual(ids(allCompanions(left)), ["a"]);
  assert.equal(withoutCompanion(roster(["b"]), "b").state.kind, "empty");
  assert.equal(withoutCompanion(roster(["a"], companion("a")), "b").created?.companionId, "a");
  assert.deepEqual(ids(rosterItems(withoutCompanion(roster(["a", "b"]), "b", { items: [companion("a"), companion("c")] }))), ["a", "c"]);
});
