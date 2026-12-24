import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage, ConnectionFailure } from "../../contracts/chat.ts";
import { connectionFailureMessage } from "../src/chat/connection-failure.ts";

const failed = { status: "FAILED", failure: "ERROR" } as const;
const expected: Record<ConnectionFailure, RegExp> = {
  AUTH_FAILED: /Key 或令牌.*没有权限/,
  NO_BALANCE: /余额不足/,
  RATE_LIMITED: /限流.*额度/,
  NOT_FOUND: /找不到配置的模型或地址/,
  UNREACHABLE: /暂时连不上/,
  BAD_ANSWER: /OpenAI Chat Completions/,
  BLOCKED_ADDRESS: /地址无法使用/,
  ERROR: /服务拒绝了这次请求/,
  AGENT_OFFLINE: /本地 Agent 不在线.*启动连接器后可以重试/,
  AGENT_KEY_EXPIRED: /密钥已到期.*重新生成密钥.*断开连接，重新发一次/,
};

for (const [code, copy] of Object.entries(expected)) {
  test(`shows the Chinese reason for ${code}`, () => {
    assert.match(connectionFailureMessage({ ...failed, connectionFailure: code as ConnectionFailure }) ?? "", copy);
  });
}

test("preserves the generic failure behavior for platform, older, and unknown messages", () => {
  assert.equal(connectionFailureMessage({ ...failed, connectionFailure: null }), undefined);
  assert.equal(connectionFailureMessage(failed), undefined);
  assert.equal(connectionFailureMessage({ ...failed, connectionFailure: "toString" as ConnectionFailure }), undefined);
});

test("only shows the reason while the message is a failed reply with ERROR", () => {
  const connectionFailure = "AUTH_FAILED";
  assert.equal(connectionFailureMessage({ status: "SENT", failure: "ERROR", connectionFailure }), undefined);
  assert.equal(connectionFailureMessage({ status: "BLOCKED", failure: "ERROR", connectionFailure }), undefined);
  for (const failure of ["DISABLED", "UNAVAILABLE", "QUOTA", null] satisfies ChatMessage["failure"][]) {
    assert.equal(connectionFailureMessage({ status: "FAILED", failure, connectionFailure }), undefined);
  }
});
