import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiProblemError } from "../src/api/errors.ts";
import { cacheClearedNotice, exportProblem, newPasswordProblem } from "../src/settings/settings-words.ts";

test("新密码太短或两次不一样，不发出去就说", () => {
  assert.match(newPasswordProblem("short", "short")!, /至少需要 \d+ 位/);
  assert.equal(newPasswordProblem("long enough", "long enougH"), "两次输入的新密码不一致。");
  assert.equal(newPasswordProblem("long enough", "long enough"), undefined);
});

test("导出太频繁和别的失败说得不一样", () => {
  const refused = (status: number, code: string) => new ApiProblemError(status, code, "INTERNAL", "DO_NOT_RETRY", "t");
  assert.match(exportProblem(refused(429, "EXPORT_LIMIT")), /太频繁/);
  assert.match(exportProblem(refused(429, "RATE_LIMITED")), /^导出失败。./);
  assert.match(exportProblem(new Error("x")), /^导出失败。./);
});

test("清除缓存：没清完、正在放语音、清完了，各说各的", () => {
  assert.match(cacheClearedNotice({ failed: true, inUse: true }), /未完全清除/);
  assert.match(cacheClearedNotice({ failed: false, inUse: true }), /正在播放/);
  assert.equal(cacheClearedNotice({ failed: false, inUse: false }), "缓存已清除。");
});
