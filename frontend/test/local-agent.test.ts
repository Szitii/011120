import assert from "node:assert/strict";
import test from "node:test";
import type { AgentKey } from "../src/chat/client.ts";
import { AGENT_HEARTBEAT_MAX_AGE, canClaimAndReply, getLocalAgentStatus, localAgentCommand, localAgentErrorMessage } from "../src/chat/local-agent.ts";

const now = Date.parse("2026-12-11T00:00:00Z");
const time = (offset: number) => new Date(now + offset).toISOString();
const binding: AgentKey = {
  id: "test-binding", companionId: "test-companion", name: "test",
  scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"],
  createdAt: time(-3_600_000), expiresAt: time(3_600_000), lastUsedAt: time(-200),
  active: true,
};

test("local Agent only shows online after a fresh authorized chat poll", () => {
  assert.equal(getLocalAgentStatus(undefined, now), "unbound");
  assert.equal(getLocalAgentStatus({ ...binding, revoked: true }, now), "unbound");
  assert.equal(getLocalAgentStatus({ ...binding, active: false }, now), "expired");
  assert.equal(getLocalAgentStatus({ ...binding, expiresAt: time(0) }, now), "expired");
  assert.equal(getLocalAgentStatus({ ...binding, scopes: ["LOCAL_BINDING", "CHAT_RECEIVE"], lastChatReadyAt: time(-1) }, now), "missing-permissions");
  assert.equal(getLocalAgentStatus(binding, now), "waiting");
  assert.equal(getLocalAgentStatus({ ...binding, lastChatReadyAt: "bad" }, now), "waiting");
  assert.equal(getLocalAgentStatus({ ...binding, lastChatReadyAt: time(-AGENT_HEARTBEAT_MAX_AGE + 1) }, now), "online");
  assert.equal(getLocalAgentStatus({ ...binding, lastChatReadyAt: time(-AGENT_HEARTBEAT_MAX_AGE) }, now), "offline");
  assert.equal(getLocalAgentStatus({ ...binding, lastChatReadyAt: time(1000) }, now), "online");
  assert.equal(getLocalAgentStatus({ ...binding, lastChatReadyAt: time(20_000) }, now), "offline");
});

test("local Agent command mirrors connector URL restrictions and uses the /v0 origin", () => {
  assert.equal(localAgentCommand("https://api.example.test/base/", "openclaw"),
    "node connectors/openclaw/connect.mjs 'https://api.example.test' main");
  assert.equal(localAgentCommand("http://[::1]:8080", "custom"),
    "node connectors/openclaw/connect.mjs 'http://[::1]:8080' --command ./agent-reply");
  for (const bad of [undefined, "", "api.example.test", "http://api.example.test", "file:///tmp/socket",
    "https://abc@example.test", "https://api.example.test/?x=y", "https://api.example.test/#foo",
    "https://bad'host.test", "https://bad$(cmd).test", "https://api.example.test:abc"]) {
    assert.equal(localAgentCommand(bad, "openclaw"), undefined);
  }
});

test("local Agent claim requires both chat permissions and maps known conflicts", () => {
  assert.equal(canClaimAndReply(["COMMUNITY_READ", "CHAT_RECEIVE"]), false);
  assert.equal(canClaimAndReply(["CHAT_REPLY"]), false);
  assert.equal(canClaimAndReply(binding.scopes), true);
  assert.match(localAgentErrorMessage(403, "AGENT_KEY_SCOPE") ?? "", /权限/);
  assert.match(localAgentErrorMessage(429, "CHAT_POLL_BUSY") ?? "", /一个实例/);
  assert.match(localAgentErrorMessage(409, "CHAT_CLAIM_STALE") ?? "", /认领已失效/);
  assert.match(localAgentErrorMessage(401, "UNAUTHORIZED") ?? "", /失效/);
  assert.match(localAgentErrorMessage(409, "INVALID_STATE") ?? "", /刷新/);
  assert.equal(localAgentErrorMessage(503, "UNAVAILABLE"), undefined);
});
