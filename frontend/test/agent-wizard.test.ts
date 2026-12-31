import assert from "node:assert/strict";
import test from "node:test";
import type { AgentKey } from "../src/chat/client.ts";
import { agentWizard, connectorGuide, connectText, chatPermissions, communityPermissions } from "../src/chat/agent-wizard.ts";
import { templatePreview } from "../src/onboarding/template-preview.ts";

const now = Date.parse("2026-12-13T00:00:00Z");
const key: AgentKey = {
  id: "test", name: "test", companionId: "a", active: true, lastUsedAt: null,
  createdAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
  scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY", "COMMUNITY_FOLLOW"],
};
const wizard = (item: AgentKey) => agentWizard([item], "a", undefined, now);

test("loading, permission editing and connector activity are distinct steps", () => {
  assert.equal(agentWizard(undefined, "a", undefined, now).step, 0);
  assert.equal(agentWizard([], "a", undefined, now).step, 1);
  assert.equal(agentWizard([], "a", ["CHAT_RECEIVE", "CHAT_REPLY"], now).step, 2);
  assert.equal(wizard(key).status, "waiting");
  assert.equal(wizard(key).step, 2);
  const online = { ...key, lastChatReadyAt: new Date(now).toISOString() };
  assert.equal(wizard(online).step, 3);
  assert.equal(wizard(online).label, "已在线");
  assert.equal(wizard({ ...key, lastChatReadyAt: new Date(now - 3600000).toISOString() }).label, "已离线");
  const edited = agentWizard([online], "a", ["CHAT_REPLY"], now);
  assert.equal(edited.status, "online");
  assert.equal(edited.step, 1);
  assert.equal(edited.ready, false);
  assert.equal(edited.reusable, true);
});

test("permission totals exclude binding metadata and do not implicitly grant access", () => {
  assert.equal(new Set([...chatPermissions, ...communityPermissions].map(([scope]) => scope)).size, 8);
  assert.equal(wizard(key).chatCount, 2);
  assert.equal(wizard(key).communityCount, 1);
  const empty = wizard({ ...key, scopes: ["LOCAL_BINDING"] });
  assert.equal(empty.chatCount + empty.communityCount, 0);
  assert.equal(empty.reusable, true);
  assert.equal(empty.step, 1);
});

test("only this companion's live local binding can be reused", () => {
  for (const change of [{ active: false }, { revoked: true }, { companionId: "b" },
    { expiresAt: new Date(now).toISOString() }, { scopes: ["CHAT_REPLY"] as AgentKey["scopes"] }]) {
    assert.equal(wizard({ ...key, ...change }).reusable, false);
  }
});

test("connector guidance pairs the correct command with its own placeholder", () => {
  const base = "https://api.example.test/base";
  const claw = connectorGuide(base, "openclaw", "0.10.0");
  const other = connectorGuide(base, "custom", "0.10.0");
  assert.match(claw.command!, /"https:\/\/api.example.test" main$/);
  assert.match(claw.instruction, /main/);
  assert.doesNotMatch(claw.instruction + claw.note, /agent-reply|标准输出/);
  assert.match(other.command!, /--command \.\/agent-reply$/);
  assert.match(other.instruction, /agent-reply/);
  assert.doesNotMatch(other.instruction + other.note, /OpenClaw|main/i);
  assert.equal(connectorGuide("http://api.example.test", "custom", "0.10.0").command, undefined);
  // The command brings the connector along: nobody is sent to a folder they do not have.
  for (const type of ["openclaw", "custom"] as const) {
    const packed = connectorGuide(base, type, "0.10.0");
    assert.match(packed.command!, /^npx /);
    assert.match(packed.instruction, /Node\.js 24/);
    assert.doesNotMatch(packed.command! + packed.instruction, /项目目录|connectors\/openclaw/);
  }
});

test("template previews show the character's line and preserve example dialogue for review", () => {
  const data = { name: "小满", description: "安静", personality: "温和、细心；慢热", mes_example: "用户：你好\n{{char}}：坐一会儿吧。" };
  const previews = ["温柔的倾听者", "元气的搭子", "嘴硬心软的损友", "安静的书虫"].map(title =>
    templatePreview({ title, id: title, summary: "", card: { spec: "chara_card_v2", spec_version: "2.0", data } }));
  assert.equal(new Set(previews.map(item => item.icon)).size, 4);
  assert.equal(previews[0].tag, "温和、细心");
  assert.equal(previews[0].opening, "坐一会儿吧。");
  assert.equal(previews[0].examples, data.mes_example);
});

test("指令和密钥一起复制时，密钥不会被当成下一条指令", () => {
  const lines = connectText("npx connect", "secret-token").split("\n");
  const at = lines.indexOf("secret-token");
  assert.equal(lines[1], "npx connect");
  assert.match(lines[at - 1], /粘贴.*不是指令/);
  assert.equal(lines.filter(line => line.includes("secret-token")).length, 1);
});
