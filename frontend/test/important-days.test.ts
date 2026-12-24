import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDayChange, changeDay, dayIssue, normalizeDay, offsetDay } from "../src/home/important-days.ts";

test("重要日子兼容八位输入和粘贴，拒绝溢出日期", () => {
  for (const date of ["20240229", "2024/02/29", "2024-02-29"]) {
    assert.equal(normalizeDay(date), "2024-02-29");
    assert.equal(dayIssue("add", normalizeDay(date), "2024-02-29", 19), "");
  }
  for (const date of ["2023-02-29", "20240431", "", "18991231"]) {
    assert.ok(dayIssue("add", normalizeDay(date), "2024-02-29", 0));
  }
});

test("按服务端今天跨年，登记与自定义容量独立", () => {
  const today = "2025-01-01";
  assert.equal(offsetDay(today, -1), "2024-12-31");
  assert.ok(dayIssue("add", today, today, 20));
  assert.equal(dayIssue("marry", today, today, 20), "");
  assert.ok(dayIssue("marry", "2025-01-02", today, 0));
  assert.equal(dayIssue("add", offsetDay(today, 3650), today, 0), "");
  assert.ok(dayIssue("add", offsetDay(today, 3651), today, 0));
});

test("纪念日编辑按已确认的步骤显示，删除失败保留两个记录，重试不重复新建", () => {
  const old = { kind: "CUSTOM" as const, id: "a", title: "原记录", date: "2026-10-01", endedOn: null, createdAt: "2026-09-01" };
  const saved = { ...old, id: "b", title: "新记录", date: "2026-09-10" };
  const partial = applyDayChange([old], undefined, saved);
  assert.deepEqual(partial, [saved, old]);
  assert.deepEqual(applyDayChange(partial, old.id), [saved]);
  assert.deepEqual(applyDayChange(partial, old.id, saved), [saved]);
  assert.deepEqual(applyDayChange([old], old.id, { ...saved, id: old.id }), [{ ...saved, id: old.id }]);
  assert.deepEqual(partial, [saved, old]);
});

test("改日子原地更新；404 时看列表分清服务器太旧和日子已删，其他失败照常抛出", async () => {
  const day = { kind: "CUSTOM" as const, id: "a", title: "原记录", date: "2026-10-01", endedOn: null, createdAt: "2026-09-01" };
  const change = { title: "新名字", date: "2026-10-02" };
  const server = (answer: () => Promise<typeof day>, items: (typeof day)[]) => {
    const calls: unknown[][] = [];
    return { calls, client: {
      updateCompanionDay: (...args: unknown[]) => { calls.push(args); return answer(); },
      companionDays: async () => ({ today: "2026-10-03", together: null, items, firsts: [] }),
    } };
  };
  const missing = async () => { throw Object.assign(new Error("RESOURCE_NOT_FOUND"), { status: 404 }); };
  const ok = server(async () => ({ ...day, ...change }), [day]);
  assert.deepEqual(await changeDay(ok.client, "c", "a", change), { ...day, ...change });
  assert.deepEqual(ok.calls, [["c", "a", change]]);
  assert.equal(await changeDay(server(missing, [day]).client, "c", "a", change), "unsupported");
  assert.equal(await changeDay(server(missing, []).client, "c", "a", change), "gone");
  assert.equal(await changeDay({}, "c", "a", change), "unsupported");
  const offline = server(async () => { throw new TypeError("offline"); }, [day]);
  await assert.rejects(changeDay(offline.client, "c", "a", change), /offline/);
});
