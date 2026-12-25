import assert from "node:assert/strict";
import { test } from "node:test";
import type { OwnSkill, SharedSkill, SharedSkillMine } from "../../contracts/chat.ts";
import { createChatClient } from "../src/chat/client.ts";
import {
  enabledSkillCount, mergeSharedSkills, skillSubmissionLabels, skillSubmissionLimit, skillSubmissionRefusal, supportsSkillHall, validSkillSummary,
} from "../src/community/skill-hall.ts";
import { initialNavigationState, popRoute, pushRoute, ROOT_TABS } from "../src/state/navigation.ts";

test("uses the exact shared-skill endpoints and reuses the companion skill toggle", async () => {
  const calls: unknown[][] = [];
  const chat = createChatClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return {} as T;
  });
  assert.equal(supportsSkillHall(undefined), false);
  assert.ok(supportsSkillHall(chat));
  await chat.listSharedSkills();
  await chat.listSharedSkills({ companionId: "companion/a", q: " 晚 霞 ", cursor: "page|2" });
  await chat.listSkills("companion/a");
  await chat.toggleOfficialSkill("companion/a", "skill/b", true);
  await chat.toggleOfficialSkill("companion/a", "skill/b", false);
  await chat.submitSharedSkill({ companionId: "companion/a", skillId: "skill/self", summary: "介绍" });
  await chat.listOwnSubmissions();
  await chat.withdrawSharedSkill("skill/mine");
  await chat.reportSharedSkill("skill/b", { reason: "PRIVACY" });
  await chat.reportSharedSkill("skill/b", { reason: "OTHER", details: "需要复核" });
  assert.deepEqual(calls, [
    ["GET", "/v0/shared-skills"],
    ["GET", "/v0/shared-skills?companionId=companion%2Fa&q=%E6%99%9A+%E9%9C%9E&cursor=page%7C2"],
    ["GET", "/v0/companions/companion%2Fa/skills"],
    ["PUT", "/v0/companions/companion%2Fa/skills/skill%2Fb", { enabled: true }],
    ["PUT", "/v0/companions/companion%2Fa/skills/skill%2Fb", { enabled: false }],
    ["POST", "/v0/shared-skills", { companionId: "companion/a", skillId: "skill/self", summary: "介绍" }],
    ["GET", "/v0/shared-skills/mine"],
    ["DELETE", "/v0/shared-skills/skill%2Fmine"],
    ["POST", "/v0/shared-skills/skill%2Fb/report", { reason: "PRIVACY" }],
    ["POST", "/v0/shared-skills/skill%2Fb/report", { reason: "OTHER", details: "需要复核" }],
  ]);
});

test("validates the submission summary, shows server quota limits and labels all review states", () => {
  const quotas: SharedSkillMine = { items: [], waiting: 2, maxWaiting: 3, shared: 19, maxShared: 20, todayLeft: 1 };
  assert.equal(skillSubmissionLimit(quotas), undefined);
  assert.match(skillSubmissionLimit({ ...quotas, waiting: 3 }) ?? "", /待审核/);
  assert.match(skillSubmissionLimit({ ...quotas, shared: 20 }) ?? "", /总数/);
  assert.match(skillSubmissionLimit({ ...quotas, todayLeft: 0 }) ?? "", /24 小时/);
  assert.equal(validSkillSummary("🌙".repeat(100)), true);
  assert.equal(validSkillSummary("🌙".repeat(101)), false);
  assert.equal(validSkillSummary("一\n句话"), false);
  assert.equal(validSkillSummary("一\t句话"), false);
  assert.equal(validSkillSummary(" "), false);
  assert.deepEqual(Object.values(skillSubmissionLabels), ["等待审核", "已上架", "被退回", "已下架"]);
  assert.match(skillSubmissionRefusal("body", "CREDENTIAL"), /技能正文.*密钥/);
  assert.match(skillSubmissionRefusal("summary", "PRIVATE_DATA"), /投稿介绍.*私密信息/);
});

test("deduplicates paginated skills while preserving server order and status", () => {
  const sample: SharedSkill = {
    id: "first", title: "技能", summary: "介绍", body: "全文", author: null,
    enabled: false, mine: false, usedBy: 0, sharedAt: "2026-11-29T00:00:00Z",
  };
  const second = { ...sample, id: "second" };
  const refreshed = { ...sample, enabled: true, usedBy: 1 };
  assert.deepEqual(mergeSharedSkills([sample], [second, refreshed]), [refreshed, second]);
});

test("skill hall uses the existing return stack and adds no root tab", () => {
  const hall = pushRoute(initialNavigationState(), { type: "skill-hall", companionId: "companion", skillId: "skill" });
  const author = pushRoute(hall, { type: "community-target", target: { type: "profile", id: "author" } });
  assert.deepEqual(popRoute(author), hall);
  assert.equal(popRoute(hall).rootTab, "world");
  assert.deepEqual(ROOT_TABS, ["world", "home", "messages", "my"]);
});

test("official, shelf and own skills count towards the same limit", () => {
  const shared = { id: "s", title: "技能", summary: "介绍", body: "全文", author: null, usedBy: 1, enabled: true, mine: false } as SharedSkill;
  const own = { id: "o", title: "自写", summary: "", body: "", enabled: true, createdAt: "2026-12-24T00:00:00Z", updatedAt: "2026-12-24T00:00:00Z" } as unknown as OwnSkill;
  const official = (enabled: boolean) => ({ id: String(enabled), title: "官方", summary: "", enabled });
  assert.equal(enabledSkillCount({ maxEnabled: 5, official: [official(true), official(false)], shared: [shared], own: [own, { ...own, enabled: false }] }), 3);
  assert.equal(enabledSkillCount({ maxEnabled: 5, official: [], shared: [], own: [] }), 0);
});
