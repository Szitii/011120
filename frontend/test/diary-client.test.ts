import assert from "node:assert/strict";
import test from "node:test";
import { sharedDiary } from "../src/chat/ai-identity.ts";
import { createDiaryClient, mergeDiaryEntries } from "../src/diary/client.ts";
import { shelfMetaOf, writeNotice } from "../src/diary/diary-status.ts";
import { screen } from "./screen-source.ts";

test("diary requests use owner routes, opaque cursors, and a bodyless generation request", async () => {
  const calls: unknown[][] = [];
  const client = createDiaryClient(async <T>(...request: unknown[]) => {
    calls.push(request);
    return {} as T;
  });
  const settings = { frequency: "RARE", revision: 4 } as const;
  await client.list("companion/1", "time|entry+1");
  await client.writeIfDue("companion/1");
  await client.remove("companion/1", "entry/1");
  await client.getSettings("companion/1");
  await client.saveSettings("companion/1", settings);
  assert.deepEqual(calls, [
    ["GET", "/v0/companions/companion%2F1/diary?cursor=time%7Centry%2B1"],
    ["POST", "/v0/companions/companion%2F1/diary"],
    ["DELETE", "/v0/companions/companion%2F1/diary/entry%2F1"],
    ["GET", "/v0/companions/companion%2F1/diary-settings"],
    ["PUT", "/v0/companions/companion%2F1/diary-settings", settings],
  ]);
});

test("saving background diary keeps the existing frequency and sends the revision with an explicit switch value", async () => {
  const calls: unknown[][] = [];
  const client = createDiaryClient(async <T>(...request: unknown[]) => {
    calls.push(request);
    return { frequency: "DAILY", autoWrite: false, revision: 8 } as T;
  });
  const values = { frequency: "DAILY", autoWrite: false, revision: 7 } as const;
  const settings = await client.saveSettings("home", values);
  assert.deepEqual(calls, [["PUT", "/v0/companions/home/diary-settings", values]]);
  assert.equal(settings.autoWrite, false);
  assert.equal(settings.revision, 8);
});

test("日记分页与生成结果合并时隔离家机，迟到页不复活已删除正文", () => {
  const entry = { id: "a", companionId: "one", writtenAt: "2026-12-01", body: "第一篇" };
  const latest = { ...entry, id: "b", writtenAt: "2026-12-02" };
  const foreign = { ...entry, companionId: "two" };
  const removed = new Set(["c"]);
  const incoming = [latest, foreign, { ...entry, id: "c" }];
  assert.deepEqual(mergeDiaryEntries("one", [entry, latest], incoming, removed), [latest, entry]);
  assert.deepEqual(mergeDiaryEntries("one", [foreign], incoming, removed), [latest]);
});

test("检查能不能写：没到时间只在用户自己点了才说，关着和没写成总是说", () => {
  const answer = (status: Parameters<typeof writeNotice>[0]["status"], failure: Parameters<typeof writeNotice>[0]["failure"] = null) => ({ status, failure });
  assert.equal(writeNotice(answer("NOT_DUE"), false), undefined);
  assert.equal(writeNotice(answer("NOTHING_NEW"), false), undefined);
  assert.match(writeNotice(answer("NOT_DUE"), true)!, /还没到/);
  assert.match(writeNotice(answer("NOTHING_NEW"), true)!, /还没有新内容/);
  for (const asked of [true, false]) {
    assert.match(writeNotice(answer("OFF"), asked)!, /已关闭/);
    assert.match(writeNotice(answer("FAILED", "QUOTA"), asked)!, /额度已用完/);
    for (const status of ["WRITTEN", "WRITING"] as const) assert.equal(writeNotice(answer(status), asked), undefined);
  }
  // A reason that a newer server gives is not made up here.
  assert.equal(writeNotice(answer("FAILED", "NEW" as never), true), undefined);
});

test("书架上的篇数：只算这位家机的、没删掉的，日期取最新一篇", () => {
  const entry = { id: "a", companionId: "one", writtenAt: "2026-12-01", body: "" };
  const items = [entry, { ...entry, id: "b", writtenAt: "2026-12-03" }, { ...entry, id: "c", writtenAt: "2026-12-05" }, { ...entry, id: "d", companionId: "two", writtenAt: "2026-12-06" }];
  assert.deepEqual(shelfMetaOf({ items, nextCursor: "older" }, "one", new Set(["c"])), { count: 2, hasMore: true, latestAt: "2026-12-03", loading: false });
  assert.deepEqual(shelfMetaOf({ items: [], nextCursor: null }, "one", new Set()), { count: 0, hasMore: false, latestAt: undefined, loading: false });
});

test("日记页、复制和分享出去的日记、聊天截图都写着是 AI 生成的", () => {
  assert.equal(sharedDiary("小光", "2026年12月24日", "今天下雨了。"), "小光的日记 · 2026年12月24日\n\n今天下雨了。\n\n（由 AI 家机生成）");
  const diary = screen("src/diary/DiaryScreen.tsx");
  assert.match(diary, /ds\.pageFooter[\s\S]{0,120}\{AI_TEXT_MARK\}/);
  // 复制和分享用同一段文字。
  assert.match(diary, /const text = sharedDiary\([\s\S]*setStringAsync\(text\)[\s\S]*Share\.share\(\{ message: text \}\)/);
  assert.match(screen("src/chat/ChatExcerptSheet.tsx"), /ref=\{capture\}[\s\S]*renderChat\([\s\S]*\{AI_CHAT_MARK\}<\/Text>\}\s*<\/View>/);
});
