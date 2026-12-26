import test from "node:test";
import assert from "node:assert/strict";
import type { HomeChanges, HomeWeek } from "../../contracts/chat.ts";
import { createChatClient } from "../src/chat/client.ts";
import { addDiaryRead, readDiaryMarks, relationshipChanges, homeChangeLabel, hasWeekActivity, recapIsVisible, withoutReadDiary } from "../src/home/recap.ts";
import { initialNavigationState, popRoute, pushRoute, selectTab } from "../src/state/navigation.ts";

const week: HomeWeek = {
  from: "2026-11-16", to: "2026-11-22", ownerMessages: 0, chatDays: 0,
  diaryEntries: 0, memoriesAdded: 0, posts: 0, likesReceived: 0, commentsReceived: 0,
  togetherDays: 7, diaryOpening: null,
};

test("home life requests retain the companion scope, methods and write payloads", async () => {
  const calls: unknown[][] = [];
  const client = createChatClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return {} as T;
  });
  const id = "room/one";
  const day = { date: "2026-11-30", title: "一起散步" };
  const marriage = { date: day.date };
  const secret = { phrase: null };
  await client.homeChanges!(id);
  await client.markHomeChangesSeen!(id);
  await client.homeWeek!(id);
  await client.companionMood!("room/two");
  await client.companionDays!(id);
  await client.addCompanionDay!(id, day, "add-once");
  await client.updateCompanionDay!(id, "day/1", { title: "改名" });
  await client.deleteCompanionDay!(id, "day/1");
  await client.marry!(id, marriage);
  await client.divorce!(id);
  await client.companionSecret!(id);
  await client.saveCompanionSecret!(id, secret);
  const base = "/v0/companions/room%2Fone";
  assert.deepEqual(calls, [
    ["GET", base + "/home-changes"], ["PUT", base + "/home-changes/seen"], ["GET", base + "/week"],
    ["GET", "/v0/companions/room%2Ftwo/mood"], ["GET", base + "/days"], ["POST", base + "/days", day, "add-once"],
    ["PATCH", base + "/days/day%2F1", { title: "改名" }],
    ["DELETE", base + "/days/day%2F1"], ["PUT", base + "/marriage", marriage], ["DELETE", base + "/marriage"],
    ["GET", base + "/secret"], ["PUT", base + "/secret", secret],
  ]);
});

test("the changes card must fit within the visible viewport before acknowledgement", () => {
  assert.equal(recapIsVisible(500, 120, 0, 600), false);
  assert.equal(recapIsVisible(500, 120, 20, 600), true);
  assert.equal(recapIsVisible(500, 120, 510, 600), false);
  assert.equal(recapIsVisible(500, 120, 500, 0), false);
  assert.equal(recapIsVisible(500, 0, 20, 600), false);
});

test("weekly details require activity and return to the originating home tab", () => {
  assert.equal(hasWeekActivity(week), false);
  assert.equal(hasWeekActivity({ ...week, memoriesAdded: 1 }), true);
  assert.equal(hasWeekActivity({ ...week, diaryOpening: "今天下雨了。" }), true);
  const home = selectTab(initialNavigationState(), "home");
  const detail = pushRoute(home, { type: "home-week", companionId: "room/one", week });
  assert.equal(detail.rootTab, "home");
  assert.deepEqual(popRoute(detail), home);
});

test("历史小结请求保留家机范围并按服务端周一跨年", async () => {
  const { offsetDay } = await import("../src/home/important-days.ts");
  const previous = offsetDay("2026-01-05", -7);
  assert.equal(previous, "2025-12-29");
  assert.equal(offsetDay(previous, 7), "2026-01-05");
  const client = createChatClient(async <T>(...args: unknown[]) => {
    assert.deepEqual(args, ["GET", "/v0/companions/room%2Fone/week?from=2025-12-29"]);
    return week as T;
  });
  await client.homeWeek!("room/one", previous);
});

test("自动纪念日可隐藏、恢复，保留未知类型且损坏时拒绝覆盖", async () => {
  const { readHiddenFirsts, setFirstHidden } = await import("../src/home/important-days.ts");
  assert.deepEqual(readHiddenFirsts(null), []);
  assert.throws(() => readHiddenFirsts("[1]"));
  assert.throws(() => readHiddenFirsts("{"));
  const old = ["FUTURE"];
  const hidden = setFirstHidden(old, "FIRST_MESSAGE", true);
  assert.deepEqual(old, ["FUTURE"]);
  assert.deepEqual(setFirstHidden(hidden, "FIRST_MESSAGE", true), hidden);
  assert.deepEqual(setFirstHidden(readHiddenFirsts(JSON.stringify(hidden)), "FIRST_MESSAGE", false), old);
});

test("小家近况与周回顾只展示关系动态", () => {
  assert.equal(homeChangeLabel({ kind: "DRAFTS", count: 14 }), undefined);
  assert.equal(homeChangeLabel({ kind: "POSTS", count: 1, postId: "p" }), undefined);
  assert.equal(homeChangeLabel({ kind: "REACTIONS", likes: 1, comments: 2 }), undefined);
  assert.equal(hasWeekActivity({ ...week, posts: 1, likesReceived: 1, commentsReceived: 1 }), false);
  assert.ok(homeChangeLabel({ kind: "MESSAGES", count: 1, chatId: "c" }));
  assert.ok(homeChangeLabel({ kind: "DIARY", count: 1, entryId: "d" }));
  assert.ok(homeChangeLabel({ kind: "MEMORIES", count: 1 }));
});

test("审核提醒不占用日记入口或增加小家待阅数", () => {
  const diary = { kind: "DIARY", count: 1, entryId: "d" } as const;
  assert.deepEqual(relationshipChanges([
    { kind: "DRAFTS", count: 14 }, diary, { kind: "MESSAGES", count: 2, chatId: "" },
    { kind: "MEMORIES", count: 0 }, { kind: "POSTS", postId: "p", count: 3 },
  ]), [diary]);
});

test("在日记本里读过的日记，小家和近况都不再当成新的；还有没读的，只报没读的那几篇", () => {
  const changes = (count: number, entryId = "new"): HomeChanges => ({ since: "2026-12-24T08:00:00.123456+00:00", weeklyDue: false,
    items: [{ kind: "MESSAGES", count: 7, chatId: "c" }, { kind: "DIARY", count, entryId }] });
  const marks = addDiaryRead([{ id: "old", writtenAt: "2026-12-23T21:00:00+00:00" }], { id: "new", writtenAt: "2026-12-24T09:00:00+00:00" });
  const left = (count: number, entryId?: string) => withoutReadDiary(changes(count, entryId), marks).items.map(item => [item.kind, "count" in item && item.count]);
  assert.deepEqual(left(1), [["MESSAGES", 7]]);
  assert.deepEqual(left(2), [["MESSAGES", 7], ["DIARY", 1]]);
  // 读过的那篇后来删掉了：新写的一篇还是新的。
  assert.deepEqual(left(1, "newer"), [["MESSAGES", 7], ["DIARY", 1]]);
  assert.deepEqual(withoutReadDiary(changes(3), []).items, changes(3).items);
});

test("读过的日记只记最近的，存坏了就当没有", () => {
  let marks = readDiaryMarks(null);
  for (let day = 1; day <= 31; day++) marks = addDiaryRead(marks, { id: `d${day}`, writtenAt: `2026-10-${String(day).padStart(2, "0")}T09:00:00Z` });
  assert.equal(marks.length, 30);
  assert.equal(marks[0].id, "d31");
  assert.ok(!marks.some(mark => mark.id === "d1"));
  assert.equal(addDiaryRead(marks, marks[5]).length, 30);
  assert.deepEqual(readDiaryMarks(JSON.stringify(marks)), marks);
  for (const raw of ["{", "null", "[1]", '[{"id":1}]']) assert.deepEqual(readDiaryMarks(raw), []);
});
