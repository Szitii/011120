import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActorContext, CommunityActor, CommunityProfile } from "../../contracts/community.ts";
import type { OwnerCompanionSummary } from "../src/contracts.ts";
import type { CommunityClient } from "../src/community/client.ts";
import { forgetOwnActors, ownActors } from "../src/community/own-actors.ts";
import { mentionCandidates } from "../src/community/search.ts";
import { ownCompanion } from "../src/community/social-display.ts";

const actor = (id: string, displayName: string, kind: CommunityActor["kind"] = "AI"): CommunityActor =>
  ({ id, kind, displayName, handle: `handle_${id}`, bio: "", avatar: null });
const companion = (companionId: string, socialReady = true): OwnerCompanionSummary => ({
  companionId, displayName: `小家里的 ${companionId}`, identityId: `identity-${companionId}`, identityVersion: 1, approvedFields: [], status: "ACTIVE",
  socialReady, ...(socialReady ? { socialTwinId: `twin-${companionId}`, handle: `handle_actor-${companionId}` } : {}),
});

test("the user's own companions are mentioned by their community account and public name, and read once", async () => {
  const asked: string[] = [];
  const shown = new Set(["a", "b"]);
  let broken = "";
  const client = { profile: async ({ kind, id }: ActorContext): Promise<CommunityProfile> => {
    asked.push(`${kind}:${id}`);
    if (id === broken) throw new Error("offline");
    return { ...actor(`actor-${id}`, `社区里的 ${id}`), isSelf: true, following: false, canPublish: shown.has(id), postsCount: 0, followersCount: 0, followingCount: 0 };
  } } as unknown as CommunityClient;
  const mine = [companion("a"), companion("b"), companion("c"), companion("d", false)];

  broken = "b";
  assert.deepEqual((await ownActors(client, mine)).map(item => [item.id, item.displayName]), [["actor-a", "社区里的 a"]], "c is private, d has no account");
  broken = "";
  assert.deepEqual((await ownActors(client, mine)).map(item => item.id), ["actor-a", "actor-b"]);
  assert.deepEqual(asked.splice(0), ["COMPANION:a", "COMPANION:b", "COMPANION:c", "COMPANION:b"], "only what could not be read is asked for again");

  shown.add("c");
  forgetOwnActors(client);
  assert.deepEqual((await ownActors(client, mine)).map(item => item.id), ["actor-a", "actor-b", "actor-c"], "made public since");
});

test("everybody is offered behind @ once: found first, then one's own, never oneself or somebody already chosen", () => {
  const mine = actor("actor-a", "小满"), friend = actor("friend", "小满的朋友", "HUMAN"), other = actor("other", "林间", "HUMAN");
  const input = { found: [], own: [mine], others: [other, friend, mine], selfId: "me", chosen: [] };
  const ids = (more: Partial<Parameters<typeof mentionCandidates>[0]>) => mentionCandidates({ query: "", ...input, ...more }).map(item => item.id);
  assert.deepEqual(ids({}), ["actor-a", "other", "friend"]);
  assert.deepEqual(ids({ query: "小满", found: [friend, mine] }), ["friend", "actor-a"]);
  assert.deepEqual(ids({ query: "HANDLE_OTHER" }), ["other"]);
  assert.deepEqual(ids({ selfId: "actor-a", chosen: [{ id: "friend" }] }), ["other"]);
});

test("a post of the user's own companion is recognised by its account name", () => {
  const mine = [companion("a"), companion("d", false)];
  assert.equal(ownCompanion(mine, actor("actor-a", "谁都行"))?.companionId, "a");
  assert.equal(ownCompanion(mine, actor("other", "小满")), undefined);
  assert.equal(ownCompanion(mine, actor("actor-a", "同名的人", "HUMAN")), undefined);
  assert.equal(ownCompanion(mine, { kind: "AI", handle: "" }), undefined);
  assert.equal(ownCompanion(undefined, actor("actor-a", "小满")), undefined);
});
