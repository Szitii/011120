import test from "node:test";
import assert from "node:assert/strict";
import { excludeLoadedDirectoryPeople, resolveForwardTarget, type ForwardRecipient } from "../src/chat/forwarding.ts";
import { dmPreferenceKey, parseChatPreferences, patchChatPreferences, serializeChatPreferences } from "../src/messages/chat-preference-model.ts";
import type { CommunityActor } from "../../contracts/community.ts";

function makeActor(id: string, displayName: string): CommunityActor {
  return { id, kind: "HUMAN", displayName, handle: id, avatar: null, bio: "" };
}

test("excludeLoadedDirectoryPeople deduplicates already-loaded DM threads and preserves new searched users", () => {
  const loaded: ForwardRecipient[] = [
    { key: "dm:t1", name: "小火友", dmId: "t1", personId: "u1" },
  ];
  const directory = [makeActor("u1", "小火友"), makeActor("u2", "新朋友")];
  const result = excludeLoadedDirectoryPeople(loaded, directory);
  assert.deepEqual(result, [
    { key: "person:u2", name: "新朋友", avatar: null, personId: "u2" },
  ]);
});

test("resolveForwardTarget preserves directory user selection only when DM forwarding is enabled", () => {
  const known: ForwardRecipient[] = [{ key: "c1", name: "林屿", chatId: "c1" }];
  const directoryPick: ForwardRecipient = { key: "person:u2", name: "新朋友", personId: "u2" };
  assert.equal(resolveForwardTarget(known, directoryPick, true), directoryPick);
  assert.equal(resolveForwardTarget(known, directoryPick, false), undefined);
  assert.equal(resolveForwardTarget(known, { key: "c1", name: "林屿", chatId: "c1" }, false)?.chatId, "c1");
});

test("dmPreferenceKey persists manual unread reminder independently of companion chats", () => {
  const key = dmPreferenceKey("dm-123");
  assert.equal(key, "dm:dm-123");
  const patched = patchChatPreferences({}, key, { unreadReminder: true });
  const roundTripped = parseChatPreferences(serializeChatPreferences(patched));
  assert.equal(roundTripped[key]?.unreadReminder, true);
  const cleared = patchChatPreferences(roundTripped, key, { unreadReminder: false });
  assert.equal(cleared[key], undefined);
});
