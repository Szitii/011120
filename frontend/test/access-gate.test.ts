import test from "node:test";
import assert from "node:assert/strict";
import { ageGateFor, ApiProblemError, safeClientMessage } from "../src/adapters/real-api.ts";

test("受限身份只接受服务端明确的年龄错误，暂停、权限和无效会话不误判", () => {
  const problem = (code: string, status = 403) => new ApiProblemError(status, code, "PERMISSION", "DO_NOT_RETRY", "test");
  for (const code of ["UNDERAGE", "BIRTH_DATE_REQUIRED"]) {
    assert.equal(ageGateFor(problem(code)), code);
    assert.equal(ageGateFor(problem(code, 401)), undefined);
    assert.equal(safeClientMessage(problem(code)).retry, false);
  }
  for (const code of ["ACCOUNT_SUSPENDED", "FORBIDDEN", "COVENANT_REQUIRED"]) {
    assert.equal(ageGateFor(problem(code)), undefined);
  }
  assert.equal(ageGateFor({ status: 403, code: "UNDERAGE" }), undefined);
});
