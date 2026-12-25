import test from "node:test";
import assert from "node:assert/strict";
import {
  initialNavigationState,
  keptTargets,
  lastRoute,
  meetNewCompanion,
  ROOT_TABS,
  popRoute,
  pushFromTab,
  pushRoute,
  scrollKey,
  selectTab,
  type NavigationState,
  type NewConnection,
} from "../src/state/navigation.ts";

test("root navigation has community, private home, messages, and my", () => {
  assert.deepEqual(ROOT_TABS, ["world", "home", "messages", "my"]);
  const initial = initialNavigationState();
  assert.equal(initial.rootTab, "world");
  assert.deepEqual(initial.stack, [{ type: "root", tab: "world" }]);

  const home = selectTab(initial, "home");
  assert.equal(home.rootTab, "home");
  assert.deepEqual(home.stack, [{ type: "root", tab: "home" }]);

  const my = selectTab(home, "my");
  assert.equal(my.rootTab, "my");
  assert.deepEqual(my.stack, [{ type: "root", tab: "my" }]);
});

test("Life archive is a detail route from private home, rather than a separate root tab", () => {
  const home = selectTab(initialNavigationState(), "home");
  const destination = { type: "life-archive", home: { companionId: "room-1", companionName: "阿栖" } } as const;
  const archive = pushRoute(home, destination);
  assert.deepEqual(archive.stack[1], destination);
  assert.deepEqual(popRoute(archive), home);
  assert.equal(archive.rootTab, "home");
  const messages = selectTab(home, "messages");
  assert.deepEqual(popRoute(pushRoute(messages, { type: "life-archive" })), messages);
});

test("switching root tabs clears the detail stack; scroll offsets are kept per identity", () => {
  const ownerHome = pushRoute(selectTab(initialNavigationState(), "home"), { type: "life-archive" });
  const backToCommunity = selectTab(ownerHome, "world");
  assert.deepEqual(backToCommunity.stack, [{ type: "root", tab: "world" }]);
  assert.notEqual(scrollKey("owner-1", "world"), scrollKey("companion-2", "world"));
});


test("chat and notification targets both return to the messages root", () => {
  const messages = selectTab(initialNavigationState(), "messages");
  assert.deepEqual(popRoute(pushRoute(messages, { type: "chat", chatId: "chat", fromTab: "messages" })), messages);
  assert.deepEqual(popRoute(pushRoute(messages, { type: "community-target", target: { type: "detail", id: "post" } })), messages);
});

test("a Companion just made is met in its chat when the platform or an own key answers, and back leads home", () => {
  const made = { companionId: "c1", displayName: "小满" };
  const all = { chat: true, connect: true, avatar: true };
  const start = pushRoute(selectTab(initialNavigationState(), "my"), { type: "bring-companion" });
  const steps = (connection: NewConnection | undefined, can: typeof all) => meetNewCompanion(start, made, connection, can);
  const types = (state: NavigationState) => state.stack.map(({ type }) => type);

  const platform = steps(undefined, all);
  assert.equal(platform.rootTab, "home");
  assert.deepEqual(types(platform), ["root", "chat", "avatar-settings"]);
  assert.deepEqual(popRoute(platform).stack.at(-1), { type: "chat", companionId: "c1", companionName: "小满", fromTab: "home" });
  assert.deepEqual(popRoute(popRoute(platform)).stack, [{ type: "root", tab: "home" }]);
  assert.deepEqual(types(steps("key", all)), ["root", "chat", "bring-connection", "avatar-settings"]);
  // The picture of its character card is waiting there.
  assert.deepEqual(meetNewCompanion(start, made, undefined, all, "file:///cache/photo-card-1.png").stack.at(-1),
    { type: "avatar-settings", companionId: "c1", onboarding: true, picture: "file:///cache/photo-card-1.png" });

  // Somebody else's program answers, or is still to be set up.
  assert.deepEqual(types(steps("external", all)), ["root", "avatar-settings"]);
  for (const use of ["chat", "community"] as const) {
    assert.deepEqual(steps(use === "chat" ? "local-agent" : use, { ...all, avatar: false }).stack.at(-1), { type: "local-agent", companionId: "c1", use });
  }
  assert.deepEqual(types(steps(undefined, { chat: false, connect: false, avatar: false })), ["root"]);
  assert.deepEqual(types(steps("key", { ...all, connect: false, avatar: false })), ["root", "chat"]);
});

test("community subroutes pop back to the exact prior profile or notification target", () => {
  const root = initialNavigationState();
  const profile = pushRoute(root, { type: "community-target", target: { type: "profile", id: "self" } });
  const blocked = pushRoute(profile, { type: "community-target", target: { type: "blocks" } });
  assert.deepEqual(popRoute(blocked), profile);
  const messages = selectTab(root, "messages");
  const detail = pushRoute(messages, { type: "community-target", target: { type: "detail", id: "post" } });
  const author = pushRoute(detail, { type: "community-target", target: { type: "profile", id: "author" } });
  assert.deepEqual(popRoute(author), detail);
  assert.deepEqual(popRoute(detail), messages);
});

test("legal routes push from settings and pop back to settings while preserving rootTab", () => {
  const my = selectTab(initialNavigationState(), "my");
  const settings = pushRoute(my, { type: "settings" });
  const terms = pushRoute(settings, { type: "legal", doc: "TERMS" });
  assert.equal(terms.rootTab, "my");
  assert.deepEqual(terms.stack.at(-1), { type: "legal", doc: "TERMS" });
  assert.deepEqual(popRoute(terms), settings);

  const privacy = pushRoute(settings, { type: "legal", doc: "PRIVACY" });
  assert.deepEqual(privacy.stack.at(-1), { type: "legal", doc: "PRIVACY" });
  assert.deepEqual(popRoute(privacy), settings);
  assert.deepEqual(popRoute(settings), my);
});

test("从页签里连点两下只开一页；别的页签的点击来晚了，什么也不开", () => {
  const home = selectTab(initialNavigationState(), "home");
  const album = pushFromTab(home, "home", { type: "album", companionId: "a" });
  assert.deepEqual(album.stack.at(-1), { type: "album", companionId: "a" });
  assert.equal(pushFromTab(album, "home", { type: "album", companionId: "a" }), album);
  assert.equal(pushFromTab(home, "messages", { type: "notices" }), home);
});

test("压在下面的页面也找得到，同一种开了两页时是上面那一页", () => {
  let nav = pushRoute(selectTab(initialNavigationState(), "messages"), { type: "chat", companionId: "a" });
  nav = pushRoute(pushRoute(nav, { type: "chat-settings", companionId: "a" }), { type: "chat", companionId: "b" });
  nav = pushRoute(nav, { type: "legal", doc: "PRIVACY" });
  assert.equal(lastRoute(nav, "chat"), nav.stack[3]);
  assert.equal(lastRoute(nav, "settings"), undefined);
});

test("后面最多留三页社区，同一条动态开了两次也分得开", () => {
  const detail = { type: "community-target", target: { type: "detail", id: "same" } } as const;
  let nav = initialNavigationState();
  for (const page of [detail, detail, { type: "chat", companionId: "a" }, detail, detail] as const) nav = pushRoute(nav, page);
  assert.deepEqual(keptTargets(nav).map(({ depth }) => depth), [2, 4, 5]);
  assert.equal(keptTargets(nav)[0]!.item, nav.stack[2]);
});
