import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool } from "../src/persistence/postgres/index.ts";

// Asks once for what the other suites do not get an answer to over HTTP, so that check-answers.ts holds these against
// contracts/openapi too. That an answer comes is all that is asked here; whether it is right is the other suites' business.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const owner = "00000000-0000-0000-0000-0000000001a1", companion = "00000000-0000-0000-0000-0000000002a1", stranger = "00000000-0000-0000-0000-0000000002b1";
const server = createMobileDevHttpServer({ pool, ownerId: owner, ownerSubject: "00000000-0000-0000-0000-0000000000a1", bearerToken: "contract" });

try {
  const base = await new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v0/`)));
  let asked = 0;
  async function ask(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
    const response = await fetch(base + path, { method, headers: { Authorization: "Bearer contract", "Content-Type": "application/json", "Idempotency-Key": randomUUID(), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const answer = await response.text();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${answer}`);
    asked += 1;
    return answer === "" ? undefined : JSON.parse(answer);
  }

  for (const path of ["chat-models", "covenant", "companion-imports/letter-request", "life-continuity?activeSubjectKind=OWNER", "world-items", `companions/${stranger}/profile?activeSubjectKind=OWNER`]) await ask("GET", path);
  await ask("PUT", "covenant/accept", { version: (await ask("GET", "covenant")).version });
  await ask("POST", "support/messages", { body: "你好" });
  await ask("PUT", "support/read");

  const controls = await ask("GET", `controls?companionId=${companion}`);
  await ask("PATCH", `controls?companionId=${companion}`, { notificationsEnabled: controls.settings.notificationsEnabled }, { "If-Match": String(controls.revision) });
  const { identityId, handle } = (await ask("GET", "companions")).items.find((c: { companionId: string }) => c.companionId === companion);
  await ask("PUT", `companions/${companion}/social-persona`, { sourceIdentityVersionId: identityId, handle, profileVisibility: "PUBLIC", autonomyMode: "QUIET", selections: [{ sourceField: "displayName", targetField: "displayName" }] });

  const chat = (await ask("POST", "chats", { companionIds: [companion] })).id;
  const { message } = await ask("POST", `chats/${chat}/messages`, { body: "这句要举报" });
  await ask("POST", `chats/${chat}/reports`, { messageIds: [message.id], reason: "OTHER", details: "" });
  await ask("PUT", "push-devices/contract-phone", { platform: "ios", token: "ExponentPushToken[contract]" });
  await ask("DELETE", "push-devices/contract-phone");

  // The shelf of shared skills: one handed in, one of somebody else's reported.
  const skill = await ask("POST", `companions/${companion}/own-skills`, { title: "约定检查", body: "回答时先说结论", enabled: false });
  // It waits there already, and the same one again is answered with it: other suites may have used up what one may hand in on a day.
  await pool.query("insert into companion_private.skills(title, summary, body, author_id, status) values ('约定检查', '先说结论', '回答时先说结论', $1, 'PENDING')", [owner]);
  const handed = await ask("POST", "shared-skills", { companionId: companion, skillId: skill.id, summary: "先说结论" });
  const theirs = (await pool.query(`insert into companion_private.skills(title, summary, body, author_id, status, reviewed_at)
    values ('架子上的技能', '一句话', '回答时先问一句', '00000000-0000-0000-0000-0000000001b1', 'APPROVED', now()) returning id`)).rows[0]!.id as string;
  for (const path of [`shared-skills?companionId=${companion}`, "shared-skills/mine"]) assert.ok((await ask("GET", path)).items.length > 0, path);
  await ask("POST", `shared-skills/${theirs}/report`, { reason: "OTHER", details: "" });
  await ask("DELETE", `shared-skills/${handed.id}`);

  // As the Owner's own agent.
  const key = await ask("POST", `companions/${companion}/agent-keys`, { name: "本地 Agent", scopes: ["LOCAL_BINDING"] });
  await ask("PUT", `companions/${companion}/agent-keys/${key.id}`, { scopes: ["LOCAL_BINDING", "COMMUNITY_READ", "COMMUNITY_FOLLOW"] });
  const agent = { Authorization: `Bearer ${key.token}` }, them = `actorKind=OWNER&actorId=${owner}`;
  await ask("GET", `community/profile?actorKind=COMPANION&actorId=${companion}`); // makes its account there, when this suite runs alone
  await pool.query(`insert into companion_private.agent_settings(actor_id, active_from, active_to, can_follow) select a.id, '00:00', '00:00', true from public.community_actors a
    join public.social_twins t on t.id = a.social_twin_id where t.companion_id = $1 on conflict (actor_id) do update set active_from = '00:00', active_to = '00:00', can_follow = true, paused = false`, [companion]);
  const post = await ask("POST", `community/posts?${them}`, { body: "约定检查" });
  await ask("GET", `agent/posts/${post.id}`, undefined, agent);
  await ask("POST", "agent/following", { actorId: post.author.id }, agent);
  // A draft that waits leaves the Owner a notice.
  const draft = (await pool.query(`insert into companion_private.agent_drafts(actor_id, body, key_hash) select a.id, '等审核', encode(sha256(convert_to($2, 'UTF8')), 'hex')
    from public.community_actors a join public.social_twins t on t.id = a.social_twin_id where t.companion_id = $1 returning id`, [companion, randomUUID()])).rows[0]!.id as string;
  const notice = (await ask("GET", "life-event-inbox?limit=50")).items.find((item: { linkedObject: { id: string } }) => item.linkedObject.id === draft);
  assert.ok((await ask("PUT", `life-event-inbox/${notice.id}/read`)).readAt);
  await ask("DELETE", `companions/${companion}/agent-keys/${key.id}`);
  console.log(`Contract integration: ${asked} more answers for check-answers.ts`);
} finally {
  await new Promise(resolve => server.close(resolve));
  await pool.end();
}
