import test from "node:test";
import assert from "node:assert/strict";
import { phraseIssue, knowledgeCapacity, memoryInput } from "../src/chat/settings-details.ts";

test("暗号与含义按码点计数，去除首尾空格，超限可编辑恢复", () => {
  assert.equal(phraseIssue(" 🐚".trim().repeat(40), "a".repeat(200)), "");
  assert.match(phraseIssue("🐚".repeat(41), ""), /40/);
  assert.match(phraseIssue("a", "🐚".repeat(201)), /200/);
  assert.ok(phraseIssue(" ", "a"));
});

test("容量与服务端一致，删除一条后恢复", () => {
  assert.match(knowledgeCapacity("world", 100), /已满/);
  assert.match(knowledgeCapacity("world", 99), /99\/100/);
  assert.match(knowledgeCapacity("memory", 200), /已满/);
  assert.equal(memoryInput("x", 200), undefined);
  assert.equal(memoryInput("x", 199), "x");
  assert.equal(memoryInput(" y ", 200, "x"), "y", "changing one takes no new place");
  assert.equal(memoryInput("x ", 3, "x"), undefined, "nothing was changed");
});
