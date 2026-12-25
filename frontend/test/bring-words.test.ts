import assert from "node:assert/strict";
import { test } from "node:test";
import { bringWords } from "../src/onboarding/bring/bring-words.ts";
import type { Method, Step } from "../src/onboarding/bring/shell.ts";

const at = (step: Step, on: Partial<Parameters<typeof bringWords>[0]> = {}) =>
  bringWords({ step, method: "manual", updating: false, atLimit: false, forCommunity: false, ...on });

test("第一页的标题跟着走到哪：新建、带过来、选了从哪来、更新已有的", () => {
  assert.equal(at("entry").heading, "添加家机");
  assert.equal(at("entry", { path: "new" }).heading, "新建家机");
  assert.equal(at("entry", { path: "import" }).heading, "TA 现在住在哪里？");
  assert.match(at("entry", { path: "import", place: "claude" }).subtitle, /从「Claude」过来/);
  assert.equal(at("entry", { path: "import", updating: true }).heading, "更新家机资料");
  assert.equal(at("entry", { atLimit: true }).subtitle, "家机数量已达上限");
});

test("每一页、每种带法都有标题和说明；只来社区的 Agent 说的是社区", () => {
  const steps: Step[] = ["templates", "entry", "rename", "review", "reply", "external", "agent-choice", "agent-identity"];
  const methods: Method[] = ["card", "manual", "chat-log", "letter", "export"];
  for (const words of [...steps.map(step => at(step)), ...methods.map(method => at("details", { method }))]) assert.ok(words.heading && words.subtitle);
  assert.equal(new Set(methods.map(method => at("details", { method }).heading)).size, methods.length);
  for (const step of ["agent-choice", "agent-identity"] as const) {
    assert.match(at(step, { forCommunity: true }).subtitle, /社区/);
    assert.doesNotMatch(at(step).subtitle, /社区/);
  }
});
