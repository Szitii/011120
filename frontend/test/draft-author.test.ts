import assert from "node:assert/strict";
import test from "node:test";
import { indexDraftAuthors, resolveDraftAuthor } from "../src/community/draft-author.ts";

const authors = indexDraftAuthors([
  {
    companionId: "companion-1", identityId: "identity-1", socialTwinId: "twin-1",
    displayName: "暮雨", avatar: "preset:muyu",
  },
  {
    companionId: "companion-2", identityId: "identity-2",
    displayName: "青禾", avatar: null,
  },
], [{ members: [
  { companionId: "companion-2", displayName: "旧昵称", avatar: "preset:qinghe" },
  { companionId: "chat-only", displayName: "白露", avatar: "preset:bailu" },
] }]);

test("draft author uses embedded or flat attribution ahead of roster data", () => {
  assert.deepEqual(resolveDraftAuthor({
    author: { id: "twin-1", displayName: " 读信的暮雨 ", avatar: "preset:letter" },
  }, authors), { name: "读信的暮雨", avatar: "preset:letter", entityId: "companion-1" });
  assert.deepEqual(resolveDraftAuthor({
    authorId: "identity-1", agentName: "小雨", agentAvatar: " ",
  }, authors), { name: "小雨", avatar: "preset:muyu", entityId: "companion-1" });
  assert.deepEqual(resolveDraftAuthor({
    companion: { nickname: "晚风", avatarUrl: "https://example.invalid/avatar.jpg" },
  }, authors), { name: "晚风", avatar: "https://example.invalid/avatar.jpg", entityId: undefined });
});

test("draft author maps roster aliases and chat members to names and avatars", () => {
  assert.deepEqual(resolveDraftAuthor({ agentId: "twin-1" }, authors), {
    name: "暮雨", avatar: "preset:muyu", entityId: "companion-1",
  });
  assert.deepEqual(resolveDraftAuthor({ authorId: "identity-2" }, authors), {
    name: "青禾", avatar: "preset:qinghe", entityId: "companion-2",
  });
  assert.deepEqual(resolveDraftAuthor({ agentId: "chat-only" }, authors), {
    name: "白露", avatar: "preset:bailu", entityId: "chat-only",
  });
});

test("legacy drafts inherit the scoped housemate, including the active social identity", () => {
  assert.deepEqual(resolveDraftAuthor({ id: "draft-1", body: "草稿正文" }, authors, "companion-1"), {
    name: "暮雨", avatar: "preset:muyu", entityId: "companion-1",
  });
  const active = indexDraftAuthors([], [], {
    kind: "SOCIAL_TWIN", id: "active-twin", presentation: { displayName: "云舒", avatar: "preset:yunshu" },
  });
  assert.deepEqual(resolveDraftAuthor({ id: "draft-2" }, active, "active-twin"), {
    name: "云舒", avatar: "preset:yunshu", entityId: "active-twin",
  });
});

test("unresolved or malformed attribution never displays system IDs or borrows a different housemate", () => {
  const fallback = { name: "家机", avatar: undefined, entityId: undefined };
  assert.deepEqual(resolveDraftAuthor({ authorId: "unlisted", authorName: "UNLISTED" }, authors, "companion-1"), fallback);
  assert.deepEqual(resolveDraftAuthor({ author: { displayName: "7012662e-9780-4d80-ac16-9823b685ab64" } }, authors), fallback);
  assert.deepEqual(resolveDraftAuthor({ agent: { name: 123, avatar: {} } }, authors), fallback);
  assert.deepEqual(resolveDraftAuthor(null, authors), fallback);
});
