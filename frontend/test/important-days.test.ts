import assert from "node:assert/strict";
import { test } from "node:test";
import { dayIssue, normalizeDay, offsetDay } from "../src/home/important-days.ts";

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
