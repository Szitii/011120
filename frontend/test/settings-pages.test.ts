import assert from "node:assert/strict";
import { test } from "node:test";
import { backFrom, SETTINGS_PAGES, type SettingsPage } from "../src/chat/settings-pages.ts";

test("聊天设置里按返回：高级设置里的几页回到高级设置，积分明细回到用量，其余回到列表", () => {
  assert.equal(backFrom(undefined, undefined), "out");
  assert.equal(backFrom("credits", undefined), "usage");
  for (const page of ["connection", "rules", "secret", "agent"] as const) assert.equal(backFrom(page, undefined), "advanced");
  for (const page of ["title", "memory", "advanced", "usage", "persona"] as const) assert.equal(backFrom(page, undefined), "list");
});

test("直接打开某一页时，从那一页返回就离开设置，不停在没见过的列表上", () => {
  assert.equal(backFrom("connection", "connection"), "out");
  assert.equal(backFrom("persona", "persona"), "out");
  // However deep, Back always gets out in the end.
  for (const opened of [undefined, "connection", "persona"] as const) for (const start of Object.keys(SETTINGS_PAGES) as SettingsPage[]) {
    let at = backFrom(start, opened), steps = 0;
    while (at !== "out" && steps++ < 5) at = backFrom(at === "list" ? undefined : at, opened);
    assert.equal(at, "out", `${start} (${opened})`);
  }
});
