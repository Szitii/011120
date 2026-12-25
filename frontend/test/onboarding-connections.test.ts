import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  connectionConsent, connectionMessage, extendedImportAvailability, validateExternal, validateApiKey,
  type ApiKeySetup, type ExternalSetup,
} from "../src/onboarding/connection-client.ts";

test("provider connection distinguishes invalid configuration from a valid backend payload", () => {
  const form: ApiKeySetup = { provider: "deepseek", baseUrl: "", apiKey: "test-key", model: "deepseek-chat", consent: true };
  assert.equal(validateApiKey({ ...form, apiKey: "bad key" }).status, "INVALID");
  assert.equal(validateApiKey({ ...form, consent: false }).status, "INVALID");
  assert.equal(validateApiKey({ ...form, provider: "custom", baseUrl: "http://example.com/v1" }).status, "INVALID");
  assert.equal(validateApiKey(form).status, "READY");
  assert.equal(extendedImportAvailability().status, "UNAVAILABLE");
});

test("connection feedback uses only a valid upstream HTTP status and explains complete endpoints", () => {
  assert.match(connectionMessage({ result: "ERROR", httpStatus: 405 }, "external"), /HTTP 405.*完整的 HTTPS 接口地址/);
  assert.match(connectionMessage({ result: "AUTH_FAILED", httpStatus: 401 }, "key"), /密钥.*HTTP 401/);
  assert.doesNotMatch(connectionMessage({ result: "UNREACHABLE" }, "external"), /HTTP/);
  assert.doesNotMatch(connectionMessage({ result: "ERROR", httpStatus: 999 }, "key"), /HTTP/);
  assert.equal(connectionMessage({ result: "CONNECTED" }, "key"), "已连接并保存。");
});

test("external connection accepts an optional token and rejects embedded credentials", () => {
  const form: ExternalSetup = { name: "小家", endpoint: "https://example.com/chat", bearerToken: "", consent: true };
  assert.equal(validateExternal({ ...form, endpoint: "https://user:password@example.com/chat" }).status, "INVALID");
  assert.equal(validateExternal({ ...form, endpoint: "https://example.com/chat?key=secret" }).status, "INVALID");
  assert.equal(validateExternal({ ...form, bearerToken: "Bearer example" }).status, "INVALID");
  assert.equal(validateExternal(form).status, "READY");
});

test("connecting one's own model or service names everything that is sent there, in the same words on every page", () => {
  // contracts/chat.ts, ConnectionInput.
  const both = ["近期聊天", "其他家机的消息", "图片的文字说明", "称呼", "日期和时间", "人设", "心情", "提醒", "那段时间的私聊", "发过的动态和评论（没有公开的也算）", "几条公开的动态"];
  for (const sent of [...both, "更早聊天的小结", "记忆", "世界书", "技能", "纪念日", "暗号", "要问我的事", "最近几天的生活", "用工具办的事", "整理记忆"]) assert.ok(connectionConsent.key.includes(sent), sent);
  for (const sent of both) assert.ok(connectionConsent.external.includes(sent), sent);
  // The user's own service is never sent these.
  assert.doesNotMatch(connectionConsent.external, /小结|记忆|世界书|工具|要问我的事|几天的生活/);
  for (const file of ["onboarding/ConnectionForm.tsx", "onboarding/BringCompanionScreen.tsx", "chat/ConnectionSettings.tsx"]) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.match(source, /label=\{connectionConsent[.[]/, file);
    assert.doesNotMatch(source, /我同意/, file);
  }
  // Another Companion's connection may go to another place: what was agreed to is asked again.
  assert.match(readFileSync(new URL("../src/chat/ConnectionSettings.tsx", import.meta.url), "utf8"),
    /setCopyTargetId\(companion\.companionId\); setCopyConsent\(false\)/);
  // Diaries and posts of such a Companion are written by the user's service too (backend/src/connections/model.ts).
  assert.match(readFileSync(new URL("../src/chat/PersonaSettings.tsx", import.meta.url), "utf8"), /写日记、发动态时发给你的服务/);
});

test("上游限流不误导用户修改地址或密钥", () => {
  for (const kind of ["external", "key"] as const) {
    assert.match(connectionMessage({ result: "ERROR", httpStatus: 429 }, kind), /服务商.*429.*额度/);
  }
});
