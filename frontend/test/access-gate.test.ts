import test from "node:test";
import assert from "node:assert/strict";
import { ageGateFor, ApiProblemError, isSuspended, safeClientMessage } from "../src/api/errors.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";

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
  assert.deepEqual(["ACCOUNT_SUSPENDED", "FORBIDDEN"].map(code => isSuspended(problem(code))), [true, false]);
  assert.equal(isSuspended(problem("ACCOUNT_SUSPENDED", 401)), false);
  assert.deepEqual(safeClientMessage(problem("ACCOUNT_SUSPENDED")), { title: "账号已被暂停使用，可在官方对话里查看原因。", retry: false });
});

test("用到一半账号被停用：下一个被拒绝的请求就告诉 App，只告诉一次", async t => {
  const api = new RealApiAdapter({ baseUrl: "https://gate.test", bearerToken: "fixture" });
  const events: unknown[] = [];
  api.watchAccountRefusal((error, gate) => events.push([error.code, gate]));
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: "ACCOUNT_SUSPENDED" }, { status: 403 }));
  await Promise.all([1, 2].map(() => assert.rejects(api.ownerCompanions(), { code: "ACCOUNT_SUSPENDED" })));
  assert.deepEqual(events, [["ACCOUNT_SUSPENDED", undefined]]);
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
  const stop = api.watchAccountRefusal((_, gate) => events.push(gate!));
  code = "FORBIDDEN";
  await denied();
  code = "BIRTH_DATE_REQUIRED";
  started = Promise.withResolvers<void>();
  const late = denied();
  await started.promise;
  const stopNext = api.watchAccountRefusal((_, gate) => events.push(gate!));
  stop();
  await late;
  assert.equal(events.length, 0);
  await Promise.all([denied(), denied()]);
  assert.deepEqual(events, ["BIRTH_DATE_REQUIRED"]);
  stopNext();
  code = "UNDERAGE";
  const cancel = api.watchAccountRefusal((_, gate) => events.push(gate!));
  cancel();
  await denied();
  assert.deepEqual(events, ["BIRTH_DATE_REQUIRED"]);
  api.watchAccountRefusal((_, gate) => events.push(gate!));
  await denied();
  assert.deepEqual(events, ["BIRTH_DATE_REQUIRED", "UNDERAGE"]);
});
