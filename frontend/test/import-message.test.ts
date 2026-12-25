import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiProblemError } from "../src/api/errors.ts";
import { CARD_SIZE_MESSAGE, COMPANION_LIMIT_MESSAGE, importMessage } from "../src/onboarding/bring/import-message.ts";

const refused = (status: number, code = "X") => new ApiProblemError(status, code, "VALIDATION", "DO_NOT_RETRY", "t");

test("带家机过来没成：同一个原因，按走的是哪条路来说", () => {
  assert.match(importMessage(refused(400, "IMPORT_NAME_REQUIRED"), "letter"), /信里没找到 TA 的名字/);
  assert.match(importMessage(refused(400, "IMPORT_NAME_REQUIRED"), "card"), /请先给家机填一个名字/);
  assert.match(importMessage(refused(400), "letter"), /回信无法读取/);
  assert.match(importMessage(refused(400), "export"), /换几个对话/);
  assert.match(importMessage(refused(400), "chat-log"), /聊天记录格式/);
  assert.match(importMessage(refused(400)), /这份资料无法读取/);
  assert.match(importMessage(refused(400, "CHAT_LOG_TOO_SHORT"), "export"), /请多选几个对话/);
  assert.match(importMessage(refused(400, "CHAT_LOG_TOO_SHORT"), "chat-log"), /不足 30 条/);
});

test("家机满了、卡太大、内容不允许：走哪条路都一样说", () => {
  for (const method of ["card", "manual", "letter", "export", "chat-log", undefined] as const) {
    assert.equal(importMessage(refused(409, "COMPANION_LIMIT"), method), COMPANION_LIMIT_MESSAGE);
    assert.match(importMessage(refused(400, "CONTENT_NOT_ALLOWED"), method), /平台不能接收的内容/);
  }
  for (const code of ["IMPORT_STRING_TOO_LONG", "IMPORT_TEXT_BUDGET_EXCEEDED", "IMPORT_MAX_NODES_EXCEEDED"]) assert.equal(importMessage(refused(400, code), "card"), CARD_SIZE_MESSAGE);
  assert.equal(importMessage(refused(413), "card"), CARD_SIZE_MESSAGE);
});

test("更新已有的家机时冲突，说的是勾选太多；新建时是审核变了", () => {
  assert.match(importMessage(refused(409, "INVALID_STATE"), undefined, true), /减少勾选/);
  assert.match(importMessage(refused(409, "INVALID_STATE")), /审核状态已经变化/);
  assert.match(importMessage(refused(409, "TWIN_PRIVATE"), undefined, true), /请另建一个家机/);
});
