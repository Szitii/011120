import test from "node:test";
import assert from "node:assert/strict";
import { ageGateFor, ApiProblemError, RealApiAdapter, safeClientMessage } from "../src/adapters/real-api.ts";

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

test("登录后并发门禁只触发一次，切换检查周期后忽略旧请求，仍向调用方抛出原错误", async t => {
  const api = new RealApiAdapter({ baseUrl: "https://gate.test", bearerToken: "fixture" });
  const events: string[] = [];
  let code = "BIRTH_DATE_REQUIRED";
  let started: PromiseWithResolvers<void> | undefined;
  t.mock.method(globalThis, "fetch", async () => {
    started?.resolve();
    return Response.json({ code }, { status: 403 });
  });
  const denied = () => assert.rejects(api.identityContext(), { name: "ApiProblemError", code });
  await denied(); // Startup owns registration recovery.
  const stop = api.watchAgeRestriction((_, gate) => events.push(gate));
  code = "FORBIDDEN";
  await denied();
  code = "BIRTH_DATE_REQUIRED";
  started = Promise.withResolvers<void>();
  const late = denied();
  await started.promise;
  const stopNext = api.watchAgeRestriction((_, gate) => events.push(gate));
  stop();
  await late;
  assert.equal(events.length, 0);
  await Promise.all([denied(), denied()]);
  assert.deepEqual(events, ["BIRTH_DATE_REQUIRED"]);
  stopNext();
  code = "UNDERAGE";
  const cancel = api.watchAgeRestriction((_, gate) => events.push(gate));
  cancel();
  await denied();
  assert.deepEqual(events, ["BIRTH_DATE_REQUIRED"]);
  api.watchAgeRestriction((_, gate) => events.push(gate));
  await denied();
  assert.deepEqual(events, ["BIRTH_DATE_REQUIRED", "UNDERAGE"]);
});
