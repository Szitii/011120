import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiProblemError } from "../src/api/errors.ts";
import type { LastIdentity } from "../src/auth/last-identity.ts";
import type { ActiveIdentityContext } from "../src/contracts.ts";
import { findIdentity } from "../src/shell/find-identity.ts";
import { UnreachableError } from "../src/state/request-deadline.ts";

const person = (id: string) => ({ viewer: { ownerId: id }, activeSubject: { kind: "OWNER", id, presentation: { displayName: id } },
  relationship: "SELF", viewMode: "OWNER", capabilities: {} }) as unknown as ActiveIdentityContext;
const last: LastIdentity = { identity: person("手机上存的"), companions: { items: [] } };
const problem = (status: number, code: string) => new ApiProblemError(status, code, "", "", "trace");

/** One try, and everything it did, in order. */
async function run(ask: () => Promise<ActiveIdentityContext>, options: Partial<Parameters<typeof findIdentity>[0]> = {}) {
  const did: string[] = [];
  const done = await findIdentity({
    ask, kept: Promise.resolve(last), waitMs: 5, isCurrent: () => true,
    onAnswer: async value => { did.push(`服务器：${value.viewer.ownerId}`); },
    onKept: () => { did.push("手机上存的"); },
    onClosed: () => { did.push("已注销"); },
    onRefused: state => { did.push(`${state.suspended ? "停用" : state.ageGate ?? "出错"}${state.retry ? "，可重试" : ""}`); },
    ...options,
  });
  return { did, done };
}
const after = <T>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(resolve, ms, value));

test("服务器答得快：直接用它的话，手机上存的不闪出来", async () => {
  assert.deepEqual(await run(async () => person("我")), { did: ["服务器：我"], done: true });
});

test("服务器答得慢：先用手机上存的打开，答案到了再换；没存过就一直等", async () => {
  assert.deepEqual((await run(() => after(40, person("我")))).did, ["手机上存的", "服务器：我"]);
  assert.deepEqual((await run(() => after(40, person("我")), { kept: Promise.resolve(undefined) })).did, ["服务器：我"]);
});

test("没有网络：用手机上存的打开，还要再问；没存过才是出错页", async () => {
  const offline = async () => { throw new UnreachableError("offline"); };
  assert.deepEqual(await run(offline), { did: ["手机上存的", "出错，可重试"], done: false });
  assert.deepEqual(await run(offline, { kept: Promise.resolve(undefined) }), { did: ["出错，可重试"], done: false });
});

test("服务器说不行：停用、没满岁数都换页，不再用手机上存的，也不再问", async () => {
  assert.deepEqual(await run(async () => { throw problem(403, "ACCOUNT_SUSPENDED"); }), { did: ["停用"], done: true });
  assert.deepEqual(await run(async () => { throw problem(403, "UNDERAGE"); }), { did: ["UNDERAGE"], done: true });
});

test("在别的手机上注销了：查过才算；查不到就按没有权限", async () => {
  const forbidden = async () => { throw problem(403, "FORBIDDEN"); };
  assert.deepEqual(await run(forbidden, { standing: async () => ({ status: "CLOSED" }) as never }), { did: ["已注销"], done: true });
  assert.deepEqual((await run(forbidden, { standing: async () => { throw new UnreachableError("offline"); } })).did, ["出错"]);
});

test("答案回来时已经换了账号或重新来过：什么也不做", async () => {
  const gone = { isCurrent: () => false };
  assert.deepEqual(await run(() => after(20, person("我")), gone), { did: [], done: false });
  assert.deepEqual(await run(async () => { throw new UnreachableError("offline"); }, gone), { did: [], done: false });
});
