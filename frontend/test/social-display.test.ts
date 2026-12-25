import { createSocialPreview } from "../src/adapters/social-preview.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { dmEnabled, dmRecipientAllowed } from "../src/dms/permission.ts";
import { avatarSource } from "../src/components/avatar-source.ts";
import { actingCompanion, commentPlaceholder, snapshotFollowing, followLabel, publicHandle } from "../src/community/social-display.ts";
import { inlineToken, replaceComposerRange } from "../src/community/inline-token.ts";
import { topicSuggestionInput } from "../src/community/topic-text.ts";

test("follow labels distinguish both directions and mutual follows", () => {
  assert.equal(followLabel(false, false), "+ 关注");
  assert.equal(followLabel(false, true), "+ 关注");
  assert.equal(followLabel(true, false), "已关注");
  assert.equal(followLabel(true, true), "互相关注");
});

test("system handles and raw actor ids are hidden without suppressing ordinary names", () => {
  for (const name of ["@human_123", " home_demo", "HOME-test", "@Human_abc", "@"]) {
    assert.equal(publicHandle(name), undefined);
  }
  assert.equal(publicHandle("@synthetic", "synthetic"), undefined);
  assert.equal(publicHandle("@homebody"), "homebody");
  assert.equal(publicHandle(" @小雨 "), "小雨");
});

test("marked pinyin remains searchable without creating incomplete topics", () => {
  for (const separator of [" ", " ", " ", " ", "'"]) {
    const text = `今天 #shao${separator}xing`;
    const token = inlineToken(text, text.length)!;
    const composing = `#shao${separator}`;
    assert.equal(inlineToken(composing, composing.length)?.marker, "#");
    assert.deepEqual(topicSuggestionInput(token.query), { query: "shaoxing", canCreate: false });
    assert.equal(replaceComposerRange(text, token, "#绍兴", true).text, "今天 #绍兴 ");
  }
  for (const value of ["", ".", "---", " ", "词".repeat(33)]) assert.equal(topicSuggestionInput(value).canCreate, false);
  assert.equal(topicSuggestionInput("绍兴").canCreate, true);
  assert.equal(topicSuggestionInput("Expo").canCreate, true);
  assert.equal(inlineToken("#绍兴 在路上", 7), undefined);
});

test("only mock owners default to DMs, explicit platform disable always wins", () => {
  assert.equal(dmEnabled(undefined, "OWNER", true), true);
  assert.equal(dmEnabled(false, "OWNER", true), false);
  assert.equal(dmEnabled(undefined, "COMPANION", true), false);
  assert.equal(dmEnabled(undefined, "OWNER", false), false);
  assert.equal(dmEnabled(true, "OWNER", false), true);
});

test("first frame distinguishes zero comments, pending comments and a failed read", () => {
  assert.equal(commentPlaceholder(0, false, false), "empty");
  assert.equal(commentPlaceholder(2, false, false), "loading");
  assert.equal(commentPlaceholder(2, true, false), "empty");
  assert.equal(commentPlaceholder(2, false, true), undefined);
});

test("an incomplete follow page does not imply an unknown author is unfollowed", () => {
  const known = new Map([["friend", true], ["removed", false]]);
  assert.equal(snapshotFollowing("friend", known, false), true);
  assert.equal(snapshotFollowing("removed", known, false), false);
  assert.equal(snapshotFollowing("unknown", known, false), undefined);
  assert.equal(snapshotFollowing("unknown", known, true), false);
});

test("avatar sources survive repeated opening without carrying stale uploads into a new scope", () => {
  const input = { storageKey: "a:1", resolved: { key: "a:1", uri: "photo" }, preset: false, cached: "old" };
  for (let i = 0; i < 5; i++) assert.equal(avatarSource(input), "photo");
  assert.equal(avatarSource({ ...input, storageKey: "b:1" }), undefined);
  assert.equal(avatarSource({ ...input, preset: true }), undefined);
  assert.equal(avatarSource({ ...input, preview: "new" }), "new");
  assert.equal(avatarSource({ preset: false, cached: "old" }), "old");
});

test("profile DMs require an enabled owner and another human even when self flags disagree", () => {
  const person = { id: "friend", kind: "HUMAN" } as const;
  for (const mock of [true, false]) {
    const enabled = dmEnabled(true, "OWNER", mock);
    assert.equal(dmRecipientAllowed(enabled, person, "me"), true);
    assert.equal(dmRecipientAllowed(enabled, person, person.id), false);
    assert.equal(dmRecipientAllowed(enabled, { ...person, isSelf: true }, "me"), false);
    assert.equal(dmRecipientAllowed(enabled, { ...person, kind: "AI" }, "me"), false);
    assert.equal(dmRecipientAllowed(dmEnabled(false, "OWNER", mock), person), false);
    assert.equal(dmRecipientAllowed(dmEnabled(true, "COMPANION", mock), person), false);
  }
});

test("mock friend profile stays messageable across follow changes", async () => {
  const { friend, community, dms } = createSocialPreview();
  const viewer = { kind: "OWNER", id: "owner-preview-1" } as const;
  const self = await community.profile(viewer);
  const enabled = dmEnabled(undefined, viewer.kind, true);
  assert.equal(dmRecipientAllowed(enabled, self, self.id), false);
  for (const following of [true, false, true]) {
    await community.follow(viewer, friend.id, following, "mock-" + following);
    const profile = await community.profile(viewer, friend.id);
    assert.equal(profile.following, following);
    assert.equal(dmRecipientAllowed(enabled, profile, self.id), true);
  }
  const sent = await dms.start({ recipientId: friend.id, body: "你好" }, "mock-send");
  assert.equal(sent.conversation.other.id, friend.id);
  assert.equal((await dms.read(sent.conversation.id)).items[0].body, "你好");
  assert.equal((await dms.list("inbox")).items.length, 1);
  assert.equal((await createSocialPreview().dms.list("inbox")).items.length, 0);
});

test("acting as a companion is known by any of its ids; the user is never taken for one", () => {
  const owned = [{ companionId: "c1", identityId: "i1", socialTwinId: "t1" }, { companionId: "c2", identityId: "i2" }];
  for (const id of ["c1", "i1", "t1"]) assert.equal(actingCompanion(owned, { kind: "COMPANION", id }), owned[0]);
  assert.equal(actingCompanion(owned, { kind: "COMPANION", id: "other" }), undefined);
  assert.equal(actingCompanion(owned, { kind: "OWNER", id: "c1" }), undefined);
  assert.equal(actingCompanion(undefined, { kind: "COMPANION", id: "c1" }), undefined);
});
