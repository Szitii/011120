import assert from "node:assert/strict";
import test from "node:test";
import * as contract from "../../contracts/legal.ts";
import type { LegalStatus } from "../../contracts/legal.ts";
import { ApiProblemError, safeClientMessage } from "../src/api/errors.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import {
  agreesToAll, agreeToPapers, consentBoxes, legalAnswers, putOffPapers, settleLegal, versionsOf,
  type LegalApi, type LegalVersion,
} from "../src/auth/legal-consent.ts";
import * as copy from "../src/settings/legal-documents.ts";

const { LEGAL_DOCUMENTS } = copy;

const current = versionsOf(LEGAL_DOCUMENTS);
const problem = (status: number, code: string) => new ApiProblemError(status, code, "PERMISSION", "DO_NOT_RETRY", "test");

/** A server that keeps consents, and a phone that keeps answers. */
function fixture({ required = false, inForce = current, accepted = [] as LegalVersion[], route = true } = {}) {
  const server = { required, inForce, accepted: [...accepted], route, offline: false, writes: 0 };
  const status = (): LegalStatus => ({ required: server.required, documents: server.inForce.map(({ key, version }) => {
    const seen = server.accepted.filter(item => item.key === key).map(item => item.version);
    return { key, version, acceptedVersion: seen.length ? Math.max(...seen) : null, acceptedAt: null };
  }) });
  const reach = () => {
    if (server.offline) throw new TypeError("offline");
    if (!server.route) throw problem(404, "ROUTE_NOT_FOUND");
  };
  const api: LegalApi = {
    getLegal: async () => { reach(); return status(); },
    acceptLegal: async documents => {
      reach();
      server.writes++;
      if (documents.some(({ key, version }) => !server.inForce.some(item => item.key === key && item.version === version))) {
        throw problem(409, "INVALID_STATE");
      }
      server.accepted.push(...documents);
      return status();
    },
  };
  const stored = new Map<string, string>();
  const answers = legalAnswers({
    getItem: async key => stored.get(key) ?? null, setItem: async (key, value) => { stored.set(key, value); },
  }, "alice");
  return { server, api, answers, stored };
}

test("App 里的协议和 contracts/legal.ts 一字不差", () => {
  assert.deepEqual({ ...copy }, { ...contract }, "请运行：cp contracts/legal.ts frontend/src/settings/legal-documents.ts");
  for (const { updated } of LEGAL_DOCUMENTS) assert.match(updated, /^\d{4}-\d{2}-\d{2}$/);
});

test("敏感信息和跨境存储单独一个勾，注册要三份都同意", () => {
  assert.deepEqual(consentBoxes(LEGAL_DOCUMENTS).map(box => box.map(({ key }) => key)), [["TERMS", "PRIVACY"], ["SENSITIVE_DATA"]]);
  assert.deepEqual(consentBoxes(LEGAL_DOCUMENTS.filter(({ key }) => key === "PRIVACY")).map(box => box.length), [1]);
  assert.equal(agreesToAll(current), true);
  assert.equal(agreesToAll(current.slice(1)), false);
  assert.equal(agreesToAll([]), false);
});

test("没同意过的先问，同意后记到服务器，不再问", async () => {
  const { api, answers, server } = fixture({ required: true });
  const gate = await settleLegal(api, answers);
  assert.deepEqual(gate, { kind: "ask", required: true, documents: LEGAL_DOCUMENTS });
  await agreeToPapers(api, answers, LEGAL_DOCUMENTS);
  assert.deepEqual(server.accepted, current);
  assert.equal(await settleLegal(api, answers), undefined);
});

test("只问有新版本的那一份", async () => {
  const { api, answers } = fixture({ accepted: current.filter(({ key }) => key !== "PRIVACY") });
  const gate = await settleLegal(api, answers);
  assert.deepEqual(gate?.kind === "ask" && gate.documents.map(({ key }) => key), ["PRIVACY"]);
});

test("注册时的同意在第一次登录后自动记到服务器，换一个账号不算数", async () => {
  const { api, answers, server, stored } = fixture({ required: true });
  await answers.write({ agreed: true, documents: current });
  assert.equal(await settleLegal(api, answers, 1), undefined);
  assert.deepEqual(server.accepted, current);
  const other = legalAnswers({ getItem: async key => stored.get(key) ?? null, setItem: async () => {} }, "bob");
  assert.equal(await other.read(), undefined);
});

test("开关没开时可以以后再说，同一版本不再问；开关打开后必须同意", async () => {
  const { api, answers, server } = fixture();
  assert.equal((await settleLegal(api, answers))?.kind, "ask");
  await putOffPapers(answers, LEGAL_DOCUMENTS);
  assert.equal(await settleLegal(api, answers), undefined);
  assert.equal(server.writes, 0);
  server.required = true;
  assert.deepEqual(await settleLegal(api, answers), { kind: "ask", required: true, documents: LEGAL_DOCUMENTS });
  assert.equal((await settleLegal(api, answers, 1))?.kind, "ask");
});

test("旧服务器没有这个接口：问一次、记在本机，升级后自动补交", async () => {
  const { api, answers, server } = fixture({ route: false });
  assert.deepEqual(await settleLegal(api, answers), { kind: "ask", required: false, documents: LEGAL_DOCUMENTS });
  await agreeToPapers(api, answers, LEGAL_DOCUMENTS);
  assert.equal(await settleLegal(api, answers), undefined);
  assert.deepEqual(server.accepted, []);
  server.route = true;
  assert.equal(await settleLegal(api, answers), undefined);
  assert.deepEqual(server.accepted, current);
});

test("断网时不挡人；断网时点的同意不丢", async () => {
  const { api, answers, server } = fixture();
  server.offline = true;
  assert.equal(await settleLegal(api, answers), undefined);
  assert.deepEqual(await settleLegal(api, answers, 1), { kind: "unknown" });
  await assert.rejects(agreeToPapers(api, answers, LEGAL_DOCUMENTS), TypeError);
  server.offline = false;
  assert.equal(await settleLegal(api, answers), undefined);
  assert.deepEqual(server.accepted, current);
});

test("App 里没有生效版本的文字时，不让人同意看不到的内容", async () => {
  const newer = current.map(item => item.key === "TERMS" ? { ...item, version: item.version + 1 } : item);
  const optional = fixture({ inForce: newer });
  assert.equal(await settleLegal(optional.api, optional.answers), undefined);
  const required = fixture({ inForce: newer, required: true });
  await required.answers.write({ agreed: true, documents: current });
  assert.deepEqual(await settleLegal(required.api, required.answers), { kind: "update-app" });
  assert.equal(required.server.writes, 0);
});

test("拒绝和同意在路上错过时放行一次；还被拒绝就停下来让人重新检查，不来回重试", async () => {
  const { api, answers } = fixture({ required: true, accepted: current });
  assert.equal(await settleLegal(api, answers, 1), undefined);
  assert.deepEqual(await settleLegal(api, answers, 2), { kind: "unknown" });
});

test("任何接口返回 LEGAL_CONSENT_REQUIRED 都会打开同意页，别的拒绝不会", async t => {
  let opened = 0;
  let code = "LEGAL_CONSENT_REQUIRED", status = 403;
  const requests: { url: string; method?: string; body?: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push({ url, method: init.method, body: init.body && JSON.parse(String(init.body)) });
    return Response.json(status === 200 ? { required: false, documents: [] } : { code }, { status });
  });
  const api = new RealApiAdapter({ baseUrl: "https://legal.test", bearerToken: "fixture", onLegalRequired: () => { opened++; } });
  await assert.rejects(api.ownerCompanions(), error => safeClientMessage(error).title === "请先阅读并同意最新的协议。");
  await assert.rejects(api.chat.listChats());
  assert.equal(opened, 2);
  code = "FORBIDDEN";
  await assert.rejects(api.ownerCompanions());
  assert.equal(opened, 2);
  status = 200;
  requests.length = 0;
  await api.getLegal();
  await api.acceptLegal(current);
  assert.deepEqual(requests, [
    { url: "https://legal.test/v0/legal", method: "GET", body: undefined },
    { url: "https://legal.test/v0/legal/accept", method: "PUT", body: { documents: current } },
  ]);
});
