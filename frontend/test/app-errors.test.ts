import { test } from "node:test";
import assert from "node:assert/strict";
import { errorReport, isExpected, withoutPrivateText } from "../src/errors/report.ts";
import { createErrorQueue, ERROR_QUEUE_KEY } from "../src/errors/queue.ts";
import { initialNavigationState, leaveBrokenPage, pushRoute, selectTab } from "../src/state/navigation.ts";
import type { AppErrorInput } from "../../contracts/chat.ts";

const id = "3f2b8c1e-9d4a-4c77-8f10-1c2d3e4f5a6b";
const context = { fatal: true, appVersion: "0.10.0", platform: "WEB" as const, at: new Date("2026-12-23T08:00:00Z") };

test("错误文字里去掉人写的话、地址、编号和密钥，留下出错的位置", () => {
  for (const [said, kept] of [
    ["Unexpected token '你', \"你昨天说的那件事\" is not valid JSON", "Unexpected token [text] [text] is not valid JSON"],
    ["Unexpected token 'J', ...\"name\":\"Jane\",\"b\"... is not valid JSON", "Unexpected token 'J', [text] is not valid JSON"],
    ["JSON Parse error: Unexpected identifier \"Jane\"", "JSON Parse error: Unexpected identifier [text]"],
    ["Cannot read \"see you at the usual place\" as a title", "Cannot read [text] as a title"],
    ["Cannot read \"I can't come at eight, see y", "Cannot read [text]"],
    ["Cannot open 小满和 Jane 的日记 now", "Cannot open [text] now"],
    ["Cannot read “see you at eight” now", "Cannot read [text] now"],
    ["GET https://api.example.org/v0/chats/" + id + "?cursor=abc failed", "GET [address] failed"],
    [`open /var/mobile/Containers/Data/${id}/photo-1.jpg`, "open [address]"],
    ["mail someone.else+1@example.org bounced", "mail [address] bounced"],
    ["Authorization: Bearer abcdef.123456", "Authorization: [key]"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln", "[key]"],
    ["key sk-live_9f8e7d6c5b4a3210 refused", "key [key] refused"],
    ["{\"password\":\"rosebud\",\"n\":1}", "{\"password\":\"[key]\",\"n\":1}"],
    [`companion ${id} not found`, "companion [id] not found"],
    ["call 13800138000 now", "call [number] now"],
    ["phone:138-0013-8000, born 1990-01-01", "phone:[number], born [number]"],
  ] as const) assert.equal(withoutPrivateText(said), kept, said);
  // What tells one bug from another stays as it is.
  for (const same of ["Cannot read properties of undefined (reading 'displayName')", "undefined is not an object (evaluating 'e.items.map(t => t.id)')",
    "Objects are not valid as a React child (found: object with keys {})", "Maximum update depth exceeded.", "at main.jsbundle:1:2345678"]) assert.equal(withoutPrivateText(same), same);
});

test("位置只留文件名和行号，手机上的路径、网址和正文都不进报告", () => {
  const error = new TypeError("读不到「晚安」\nsecond line of what was written at length");
  error.stack = [
    "TypeError: 读不到「晚安」", "second line of what was written at length", "at eight we meet",
    "    at render (https://app.example.org/_expo/static/js/web/AppEntry-3a5fbcf6b8b358f977436203c59656c4.js:12:3456789)",
    `anonymous@/var/containers/Bundle/Application/${id}/main.jsbundle:1:234`,
    "    at load (http://192.168.1.7:8081/index.bundle?platform=ios&dev=false:90:12)",
  ].join("\n");
  const report = errorReport(error, { ...context, screen: "chat", componentStack: "\n    at ChatScreen (https://app.example.org/_expo/static/js/web/AppEntry-3a5fbcf6b8b358f977436203c59656c4.js:7:8)" });
  assert.equal(report.stack, [
    "at render (AppEntry.js:12:3456789)", "anonymous@main.jsbundle:1:234", "at load (index.bundle:90:12)", "at ChatScreen (AppEntry.js:7:8)",
  ].join("\n"));
  assert.doesNotMatch(JSON.stringify(report), /晚安|written|eight|example\.org|192\.168|3f2b8c1e/);
  assert.deepEqual({ ...report, message: "", stack: "" }, { fatal: true, appVersion: "0.10.0", platform: "WEB", message: "", stack: "", screen: "chat", at: "2026-12-23T08:00:00.000Z" });
});

test("报告不超过协议的长度，不是 Error 的东西也报得出来", () => {
  const long = new Error("x ".repeat(5_000));
  long.stack = Array.from({ length: 2_000 }, (_, n) => `    at step${n} (index.js:${n}:1)`).join("\n");
  const report = errorReport(long, context);
  assert.ok(report.message.length <= 500 && report.stack!.length <= 8_000);
  assert.equal(errorReport(new Error(`Cannot read "${"see you at eight ".repeat(200)}" as a title`), context).message, "Error: Cannot read [text]");
  const endless = new Error("x"); endless.stack = `    at ${"a1-".repeat(5_000)} (index.js:1:2)\n    at step (index.js:3:4)`;
  assert.equal(errorReport(endless, context).stack, "at step (index.js:3:4)");
  assert.equal(errorReport({ secret: "晚安" }, context).message, "(no message)");
  assert.equal(errorReport("plain", context).message, "plain");
  assert.equal(errorReport(undefined, context).stack, undefined);
});

test("断网、超时和切换账号不算 App 出错", () => {
  const aborted = new Error("stopped"); aborted.name = "AbortError";
  for (const error of [aborted, new TypeError("Failed to fetch"), new Error("Request timed out."), new Error("Account session changed.")]) assert.equal(isExpected(error), true, error.message);
  assert.equal(isExpected(new TypeError("x is not a function")), false);
  assert.equal(isExpected("Failed to fetch"), false);
});

function setup(start = Date.parse("2026-12-23T08:00:00Z")) {
  const values = new Map<string, string>();
  const clock = { now: start };
  const storage = { getItem: async (key: string) => values.get(key) ?? null, setItem: async (key: string, value: string) => { values.set(key, value); } };
  const queue = createErrorQueue(storage, () => clock.now);
  const report = (message: string): AppErrorInput => ({ fatal: false, message, platform: "IOS", at: new Date(clock.now).toISOString() });
  const waiting = () => (JSON.parse(values.get(ERROR_QUEUE_KEY) ?? '{"waiting":[]}') as { waiting: AppErrorInput[] }).waiting.map(item => item.message);
  return { values, clock, storage, queue, report, waiting };
}

test("同一个错误一天记一次，一小时最多五个，等着的最多十个", async () => {
  const { clock, queue, report, waiting } = setup();
  assert.equal(await queue.add(report("row 12 is broken")), true);
  assert.equal(await queue.add(report("row 99 is broken")), false, "数字不同也是同一个错误");
  for (const name of ["a", "b", "c", "d"]) assert.equal(await queue.add(report(name)), true);
  assert.equal(await queue.add(report("e")), false);
  clock.now += 3_600_000;
  for (const name of ["e", "f", "g", "h", "i"]) assert.equal(await queue.add(report(name)), true);
  clock.now += 3_600_000;
  assert.equal(await queue.add(report("j")), false);
  assert.equal(waiting().length, 10);
  await queue.flush(async () => "done");
  clock.now += 22 * 3_600_000;
  assert.equal(await queue.add(report("row 12 is broken")), true);
});

test("重新打开后按顺序发，服务器暂时收不了就留到下次，太久的不再发", async () => {
  const first = setup();
  for (const name of ["one", "two", "three"]) await first.queue.add(first.report(name));
  const reopened = createErrorQueue(first.storage, () => first.clock.now);
  const sent: string[] = [];
  await reopened.flush(async item => { sent.push(item.message); return item.message === "two" ? "later" : "done"; });
  assert.deepEqual(sent, ["one", "two"]);
  assert.deepEqual(first.waiting(), ["two", "three"]);
  await assert.rejects(reopened.flush(async () => { throw new Error("offline"); }));
  assert.deepEqual(first.waiting(), ["two", "three"]);
  first.clock.now += 15 * 86_400_000;
  await reopened.flush(async () => assert.fail("too old to send"));
});

test("一边在发一边又出错，新的不等网络就存下；退出时清掉的不会回来", async () => {
  const { values, queue, report, waiting } = setup();
  await queue.add(report("one"));
  let answer!: (value: "done") => void;
  const flushing = queue.flush(() => new Promise(resolve => { answer = resolve; }));
  await new Promise(setImmediate);
  assert.equal(await queue.add(report("two")), true);
  assert.deepEqual(waiting(), ["one", "two"]);
  await queue.flush(async () => assert.fail("already sending"));
  values.clear();
  answer("done");
  await flushing;
  assert.deepEqual(waiting(), []);
});

test("存储坏了也不抛给 App 以外的地方，下一次照常", async () => {
  const { values, queue, report, waiting } = setup();
  values.set(ERROR_QUEUE_KEY, "{broken");
  assert.equal(await queue.add(report("after")), true);
  assert.deepEqual(waiting(), ["after"]);
  for (const odd of ['{"waiting":[null],"noted":[]}', '{"waiting":{}}', '"text"']) {
    values.set(ERROR_QUEUE_KEY, odd);
    assert.equal(await queue.add(report(`after ${odd}`)), true, odd);
  }
});

test("从坏掉的页面回到首页：去小家；坏的就是小家时去社区", () => {
  const start = initialNavigationState();
  assert.deepEqual(leaveBrokenPage(pushRoute(start, { type: "settings" })).stack, [{ type: "root", tab: "home" }]);
  assert.deepEqual(leaveBrokenPage(selectTab(start, "home")).stack, [{ type: "root", tab: "world" }]);
  assert.deepEqual(leaveBrokenPage(selectTab(start, "messages")).stack, [{ type: "root", tab: "home" }]);
});
