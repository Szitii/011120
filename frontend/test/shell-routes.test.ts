import { test } from "node:test";
import assert from "node:assert/strict";
import type { Chat } from "../../contracts/chat.ts";
import type { LifeEventInboxItem, OwnerCompanionSummary } from "../src/contracts.ts";
import { companionActions } from "../src/shell/companion-actions.ts";
import { communitySideRoute, conversationRoute, draftNoticeRoute, homeChangeRoute } from "../src/shell/routes.ts";
import type { Route } from "../src/state/navigation.ts";

const luna: OwnerCompanionSummary = { companionId: "c", displayName: "小满", identityId: "i", identityVersion: 1, approvedFields: [], status: "ACTIVE", socialReady: false };

test("会话列表里点开：一对一带上是哪位家机，群聊没有名字就写成员", () => {
  const chat = { id: "1", direct: true, title: null, members: [{ companionId: "c", displayName: "小满" }] } as unknown as Chat;
  assert.deepEqual(conversationRoute(chat, "messages"),
    { type: "chat", chatId: "1", companionId: "c", companionName: "小满", fromTab: "messages", historySelection: undefined });
  const group = conversationRoute({ ...chat, direct: false, members: [...chat.members, { companionId: "d", displayName: "阿栖" }] } as Chat, "home");
  assert.deepEqual([group.type === "chat" && group.companionId, group.type === "chat" && group.companionName], [undefined, "小满、阿栖"]);
});

test("小家近况点开去哪：关着的功能不开，只是告诉一声的不去哪", () => {
  const on = { chat: true, diary: true }, off = { chat: false, diary: false };
  assert.deepEqual(homeChangeRoute({ kind: "DIARY", count: 1, entryId: "e" }, luna, on), { type: "diary", companionId: "c", companionName: "小满", entryId: "e" });
  assert.equal(homeChangeRoute({ kind: "DIARY", count: 1, entryId: "e" }, luna, off), undefined);
  assert.equal(homeChangeRoute({ kind: "MESSAGES", count: 2, chatId: "1" }, luna, on)?.type, "chat");
  assert.equal(homeChangeRoute({ kind: "MESSAGES", count: 2, chatId: "1" }, luna, off), undefined);
  assert.deepEqual(homeChangeRoute({ kind: "MEMORIES", count: 1 }, luna, off), { type: "home-memories", companionId: "c" });
  assert.equal(homeChangeRoute({ kind: "REACTIONS", likes: 1, comments: 0 }, luna, on), undefined);
});

test("家机的社区那一面：已经公开的去设置，还没有的先建公开身份", () => {
  assert.equal(communitySideRoute(luna).type, "social-activation");
  assert.deepEqual(communitySideRoute({ ...luna, socialReady: true }), { type: "controls", companionId: "c" });
});

test("草稿待审的通知去草稿箱，合在一起的不指定是哪一篇，别的通知不去", () => {
  const notice = { id: "n", companionId: "c", kind: "AGENT_DRAFT", linkedObject: { type: "AGENT_DRAFT", id: "d" } } as LifeEventInboxItem;
  assert.deepEqual(draftNoticeRoute(notice), { type: "agent-drafts", companionId: "c", draftId: "d" });
  assert.deepEqual(draftNoticeRoute(notice, true), { type: "agent-drafts", companionId: "c", draftId: undefined });
  assert.equal(draftNoticeRoute({ ...notice, kind: "LIFE_EVENT", linkedObject: { type: "LIFE_EVENT", id: "l" } }), undefined);
});

test("自己家机的主页：服务器没有的页面不列；从 TA 的聊天进来的，点聊天是返回，不再开一个", () => {
  const did: string[] = [];
  const nav = (stack: Route[]) => ({ rootTab: "messages" as const, stack });
  const at = { api: {}, canChat: true, chatId: "1", nav: nav([{ type: "chat", chatId: "1" }, { type: "community-target", target: { type: "profile", companionId: "c" } }]),
    open: (page: Route) => { did.push(page.type); }, openCommunitySide: () => { did.push("community"); },
    goBack: () => { did.push("back"); }, goHome: () => { did.push("home"); } } satisfies Parameters<typeof companionActions>[1];
  const plain = companionActions(luna, at);
  assert.deepEqual(plain.menu.map(entry => entry.label), ["聊天设置", "社区公开设置", "更新导入资料"]);
  plain.menu.forEach(entry => entry.onPress());
  plain.onChat?.();
  companionActions(luna, { ...at, nav: nav([{ type: "root", tab: "my" }, { type: "chat-history", chatId: "1" }]) }).onChat?.();
  assert.deepEqual(did, ["chat-settings", "community", "bring-companion", "back", "chat"]);

  const chat = { getPersona() {}, savePersona() {}, saveAvatar() {} } as never;
  const full = companionActions({ ...luna, socialReady: true }, { ...at, api: { chat, community: {} as never }, canChat: false });
  assert.deepEqual(full.menu.map(entry => entry.label), ["编辑人设／资料", "更换头像", "社区公开设置", "家机活动设置", "更新导入资料"]);
  assert.equal(full.onChat, undefined);
});
