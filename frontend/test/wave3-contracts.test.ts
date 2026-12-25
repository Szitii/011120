import assert from "node:assert/strict";
import test from "node:test";
import type { DmConversation } from "../../contracts/dms.ts";
import { birthDateInput, checkBirthDate } from "../src/auth/birth-date.ts";
import { createChatClient } from "../src/chat/client.ts";
import { createDmClient } from "../src/dms/client.ts";
import { dmEnabled, dmErrorMessage, dmPermission, dmRecipientAllowed } from "../src/dms/permission.ts";
import { openPushDestination, pushDestination } from "../src/push/destination.ts";
import { initialNavigationState, popRoute } from "../src/state/navigation.ts";
import { decodePreferences } from "../src/push/preferences.ts";

const id = "00000000-0000-0000-0000-000000000001";
const other = "00000000-0000-0000-0000-000000000002";

test("registration age follows the Shanghai calendar and the backend leap-day anniversary", () => {
  assert.equal(birthDateInput("2008年02月29日"), "2008-02-29");
  assert.equal(checkBirthDate("2008-01-10", new Date("2026-01-09T15:59:59Z")), "minor");
  assert.equal(checkBirthDate("2008-01-10", new Date("2026-01-09T16:00:00Z")), "adult");
  assert.equal(checkBirthDate("2008-02-29", new Date("2026-02-27T16:00:00Z")), "adult");
  assert.equal(checkBirthDate("2009-02-29", new Date("2026-12-11T00:00:00Z")), "invalid");
  assert.equal(checkBirthDate("1899-12-31", new Date("2026-12-11T00:00:00Z")), "invalid");
  assert.equal(checkBirthDate("2030-01-01", new Date("2026-12-11T00:00:00Z")), "invalid");
  assert.equal(checkBirthDate("2008-02", new Date("2026-12-11T00:00:00Z")), "invalid");
});

test("push destinations validate contract ids, respect flags and use tab-scoped back stacks", () => {
  const flags = { push: true, userDms: true };
  const reply = { kind: "REMINDER", chatId: id, companionId: other, messageId: id };
  const destination = pushDestination(reply, flags);
  assert.ok(destination);
  assert.equal(destination.route.type, "chat");
  const state = openPushDestination(initialNavigationState(), destination);
  assert.deepEqual(popRoute(state).stack, [{ type: "root", tab: "messages" }]);
  assert.equal(pushDestination({ ...reply, chatId: "/device/settings" }, flags), undefined);
  assert.equal(pushDestination(reply, { ...flags, push: false }), undefined);
  const dm = { kind: "DM_REQUEST", conversationId: id, messageId: other };
  assert.deepEqual(pushDestination(dm, flags)?.route, { type: "dm-thread", conversationId: id, messageId: other });
  assert.equal(pushDestination(dm, { ...flags, userDms: false }), undefined);
  assert.deepEqual(pushDestination({ kind: "MENTION", postId: id, commentId: other }, flags), {
    tab: "world", route: { type: "community-target", target: { type: "detail", id, commentId: other, parentCommentId: undefined } },
  });
  assert.equal(pushDestination({ kind: "REPLY", url: "https://fixture.invalid" }, flags), undefined);
  assert.deepEqual(pushDestination({ kind: "SUPPORT" }, flags), { tab: "messages", route: { type: "feedback" } });
  assert.equal(pushDestination({ kind: "SUPPORT" }, { ...flags, push: false }), undefined);
});

test("private messages gate on owner scope and server-projected reachability, including waiting requests", () => {
  assert.equal(dmEnabled(true, "OWNER"), true);
  assert.equal(dmEnabled(true, "COMPANION"), false);
  assert.equal(dmEnabled(undefined, "OWNER"), false);
  assert.equal(dmRecipientAllowed(true, { kind: "HUMAN", id }, id), false);
  assert.equal(dmRecipientAllowed(true, { kind: "AI", id }, other), false);
  assert.equal(dmRecipientAllowed(true, { kind: "HUMAN", id }, other), true);
  const conversation: DmConversation = {
    id, other: { id: other, kind: "HUMAN", displayName: "合成测试", avatar: null, handle: "", bio: "", closed: false },
    state: "REQUEST", requestedByMe: true, canSend: false, unread: 0,
    lastMessage: null, createdAt: "", updatedAt: "",
  };
  assert.equal(dmPermission(true, conversation).reason, "等待对方接受私信请求。");
  assert.equal(dmPermission(true, { ...conversation, requestedByMe: false, canSend: false }).canRespond, false);
  assert.equal(dmPermission(true, { ...conversation, requestedByMe: false, canSend: true }).canRespond, true);
  assert.equal(dmPermission(false, { ...conversation, canSend: true }).canWrite, false);
  const shut = { ...conversation, requestedByMe: false, state: "OPEN" } as const;
  assert.match(dmPermission(true, { ...shut, blockedByMe: true }).reason!, /你已屏蔽 TA/);
  // Whoever is blocked is not told so, and an older server does not say who did it.
  for (const blockedByMe of [false, undefined]) assert.equal(dmPermission(true, { ...shut, blockedByMe }).reason, "当前无法向这位用户发送私信。");
  assert.equal(dmErrorMessage("DM_MINOR_PROTECTED"), "根据年龄保护规则，仅互关用户可以私信。");
});

test("birth, push-device and direct-message adapters use separate typed endpoints", async () => {
  const calls: unknown[][] = [];
  const send = async <T>(...args: unknown[]) => {
    calls.push(args);
    return { push: true, userDms: true } as T;
  };
  const chat = createChatClient(send);
  const features = await chat.features!();
  assert.equal(features.push, true);
  assert.equal(features.userDms, true);
  await chat.saveOwnerBirthDate!("2001-01-01");
  await chat.savePushDevice!("installation-fixture", { platform: "ios", token: "ExpoPushToken[fixture]" });
  const dm = createDmClient(send);
  await dm.list("requests", { at: "2026-12-11T00:00:00Z", id });
  await dm.start({ recipientId: other, share: { kind: "POST", postId: id } }, "fixture-unique-key");
  await dm.send(id, { body: "合成样例" }, "fixture-unique-key-2");
  await dm.markRead(id, other);
  await dm.respond(id, "accept");
  assert.deepEqual(calls, [
    ["GET", "/v0/features"], ["PUT", "/v0/owner/birth-date", { birthDate: "2001-01-01" }],
    ["PUT", "/v0/push-devices/installation-fixture", { platform: "ios", token: "ExpoPushToken[fixture]" }],
    ["GET", `/v0/dms?box=requests&cursor=2026-12-11T00%3A00%3A00Z%7C${id}`],
    ["POST", "/v0/dms", { recipientId: other, share: { kind: "POST", postId: id } }, "fixture-unique-key"],
    ["POST", `/v0/dms/${id}/messages`, { body: "合成样例" }, "fixture-unique-key-2"],
    ["PUT", `/v0/dms/${id}/read`, { messageId: other }], ["POST", `/v0/dms/${id}/accept`],
  ]);
});

test("the three notification preferences travel with the phone's registration, unset ones as on", async () => {
  const sent: unknown[] = [];
  const chat = createChatClient(async <T>(_method: string, _path: string, body?: unknown) => { sent.push(body); return undefined as T; });
  const register = (saved: string | null) =>
    chat.savePushDevice!("installation-fixture", { platform: "android", token: "ExponentPushToken[fixture]", preferences: decodePreferences(saved) });
  await register(null);
  await register('{"messages":false,"companionActivity":false}');
  assert.deepEqual(sent.map(body => (body as { preferences: unknown }).preferences), [
    { messages: true, communityInteractions: true, companionActivity: true },
    { messages: false, communityInteractions: true, companionActivity: false },
  ]);
});
