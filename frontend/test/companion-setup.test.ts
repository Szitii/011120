import assert from "node:assert/strict";
import test from "node:test";
import type { OwnerCompanionSummary } from "../src/contracts.ts";
import type { AgentKey } from "../src/chat/client.ts";
import { agentScopesChanged, companionModeLabel, hasSetupChanges, isCurrentAgentDraft, resolveCompanionMode, resolveOwnedCompanion, setupExit, updateSavedCompanion } from "../src/onboarding/companion-setup.ts";

const now = Date.parse("2026-12-11T00:00:00Z");
const local: AgentKey = {
  id: "binding", companionId: "housemate-2", name: "Synthetic agent",
  createdAt: "2026-12-10T00:00:00Z", expiresAt: "2027-01-10T00:00:00Z",
  lastUsedAt: null, lastChatReadyAt: new Date(now).toISOString(), active: true, revoked: false,
  scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"],
};

test("modes keep regular connections distinct and scope local bindings to their Companion", () => {
  assert.equal(companionModeLabel(resolveCompanionMode("housemate-1", "PLATFORM", [local], now)), "平台托管");
  assert.equal(companionModeLabel(resolveCompanionMode("housemate-1", "BYOK", [local], now)), "自带 API");
  assert.equal(companionModeLabel(resolveCompanionMode("housemate-1", "EXTERNAL", [local], now)), "外部 HTTPS");
  const mode = resolveCompanionMode("housemate-2", "BYOK", [local], now);
  assert.deepEqual(mode, { base: "BYOK", local: "online" });
  assert.equal(companionModeLabel(mode), "本地 Agent · 在线");
  assert.equal(companionModeLabel(resolveCompanionMode("housemate-2", "BYOK", [{ ...local, revoked: true }], now)), "自带 API");
  assert.equal(companionModeLabel(resolveCompanionMode("housemate-2", undefined, [], now)), "连接方式待确认");
  assert.equal(companionModeLabel(resolveCompanionMode("housemate-2", "BYOK", undefined, now)), "自带 API · 本地状态待确认");
  assert.equal(resolveCompanionMode("housemate-2", "PLATFORM", [{ ...local, scopes: ["LOCAL_BINDING"] }], now).local, "missing-permissions");
});

test("a key in its last week is pointed out next to the mode, whichever door it opens", () => {
  const ends = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  const door = { ...local, id: "door", scopes: ["COMMUNITY_READ"] as AgentKey["scopes"], expiresAt: ends(24 * 90) };
  const label = (...keys: AgentKey[]) => companionModeLabel(resolveCompanionMode("housemate-2", "PLATFORM", keys, now));
  assert.equal(label({ ...local, expiresAt: ends(24 * 7) }), "本地 Agent · 在线 · 密钥 7 天后到期");
  assert.equal(label({ ...local, expiresAt: ends(24 * 7 + 1) }), "本地 Agent · 在线");
  assert.equal(label({ ...local, expiresAt: ends(5) }), "本地 Agent · 在线 · 密钥一天内到期");
  assert.equal(label(door), "平台托管");
  assert.equal(label({ ...door, expiresAt: ends(50) }), "平台托管 · 密钥 2 天后到期");
  assert.equal(label(local, { ...door, expiresAt: ends(50) }), "本地 Agent · 在线 · 密钥 2 天后到期");
  assert.equal(label({ ...door, expiresAt: ends(50), revoked: true }), "平台托管");
  assert.equal(label({ ...door, expiresAt: ends(-1), active: false }), "平台托管");
  assert.equal(label({ ...door, expiresAt: ends(50), companionId: "housemate-1" }), "平台托管");
});

test("ownership resolves only the explicitly selected ID even when names are identical", () => {
  const first = { companionId: "housemate-1", displayName: "同名" };
  const second = { companionId: "housemate-2", displayName: "同名" };
  assert.equal(resolveOwnedCompanion([first, second], "housemate-2"), second);
  assert.equal(resolveOwnedCompanion([first, second], "同名"), undefined);
  assert.equal(resolveOwnedCompanion([first, second]), undefined);
});

test("exit stays during writes, confirms changes, and leaves a clean form directly", () => {
  assert.equal(setupExit(true, true), "stay");
  assert.equal(setupExit(true, false), "stay");
  assert.equal(setupExit(false, hasSetupChanges("  ", false, undefined)), "leave");
  assert.equal(setupExit(false, hasSetupChanges("新家机")), "confirm");
  assert.equal(setupExit(false, hasSetupChanges(true)), "confirm");
  assert.equal(agentScopesChanged(undefined, local.scopes), false);
  assert.equal(agentScopesChanged(["CHAT_REPLY", "CHAT_RECEIVE"], local.scopes), false);
  assert.equal(agentScopesChanged(["CHAT_RECEIVE"], local.scopes), true);
  assert.equal(agentScopesChanged(["CHAT_RECEIVE"], []), true);
});

test("staged permissions cannot be saved to a replaced binding or stale scope set", () => {
  const draft = { bindingId: local.id, original: local.scopes, scopes: [] };
  assert.equal(isCurrentAgentDraft(draft, local), true);
  assert.equal(isCurrentAgentDraft(draft, { ...local, id: "new-binding" }), false);
  assert.equal(isCurrentAgentDraft(draft, { ...local, scopes: ["LOCAL_BINDING"] }), false);
  assert.equal(isCurrentAgentDraft(draft), false);
});

test("saved identities enter the roster by ID without replacing similarly named identities", () => {
  const existing: OwnerCompanionSummary = {
    companionId: "original", identityId: "profile-a", displayName: "同名",
    avatar: "preset:sample", handle: "sample", identityVersion: 1, status: "ACTIVE", socialReady: true, approvedFields: [],
  };
  const newlySaved: OwnerCompanionSummary = {
    companionId: "new", identityId: "profile-b", displayName: "同名",
    identityVersion: 1, status: "ACTIVE", socialReady: false, approvedFields: ["displayName"],
  };
  const roster = updateSavedCompanion([existing], newlySaved);
  assert.deepEqual(roster, [existing, newlySaved]);
  const updated = updateSavedCompanion(roster, { ...newlySaved, companionId: existing.companionId,
    identityId: existing.identityId, displayName: "已更新" });
  assert.equal(updated.length, 2);
  assert.equal(updated[0]?.socialReady, true);
  assert.equal(updated[0]?.avatar, existing.avatar);
  assert.equal(updated[0]?.displayName, "已更新");
  assert.equal(updated[1], newlySaved);
});
