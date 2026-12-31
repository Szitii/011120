import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiProblemError } from "../src/api/errors.ts";
import { sendFailure } from "../src/chat/screen/send-failure.ts";

const refused = (status: number, code: string) => new ApiProblemError(status, code, "CONFLICT", "DO_NOT_RETRY", "test");

test("没发出去的原因：语音听不清、额度用完、发得太多，各说各的", () => {
  assert.match(sendFailure(refused(422, "VOICE_NOT_UNDERSTOOD"), false), /没听清/);
  assert.match(sendFailure(refused(429, "VOICE_LIMIT"), false), /语音额度/);
  assert.match(sendFailure(refused(429, "IMAGE_LIMIT"), false), /图片额度/);
  assert.match(sendFailure(refused(409, "INVALID_STATE"), false), /300 条/);
  assert.match(sendFailure(refused(409, "INVALID_STATE"), true), /^群聊/);
});

test("没有回答、服务器出错，都不说没发出去：可能已经收到了", () => {
  for (const error of [new TypeError("Network request failed"), refused(500, "INTERNAL_ERROR"), refused(503, "UNAVAILABLE"), undefined]) {
    assert.equal(sendFailure(error, false), "未确认发送结果，请核对后重试。");
  }
  // Known not to work, although the server answers with a 503 too.
  assert.match(sendFailure(refused(503, "VOICE_UNAVAILABLE"), false), /语音转文字暂不可用/);
});
