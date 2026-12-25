import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sharedDiary } from "../src/chat/ai-identity.ts";
import { createDiaryClient, mergeDiaryEntries } from "../src/diary/client.ts";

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

test("日记页、复制和分享出去的日记、聊天截图都写着是 AI 生成的", () => {
  assert.equal(sharedDiary("小光", "2026年12月24日", "今天下雨了。"), "小光的日记 · 2026年12月24日\n\n今天下雨了。\n\n（由 AI 家机生成）");
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  const diary = read("diary/DiaryScreen.tsx");
  assert.match(diary, /ds\.pageFooter[\s\S]{0,120}\{AI_TEXT_MARK\}/);
  // 复制和分享用同一段文字。
  assert.match(diary, /const text = sharedDiary\([\s\S]*setStringAsync\(text\)[\s\S]*Share\.share\(\{ message: text \}\)/);
  assert.match(read("chat/ChatExcerptSheet.tsx"), /ref=\{capture\}[\s\S]*renderChat\([\s\S]*\{AI_CHAT_MARK\}<\/Text>\}\s*<\/View>/);
});
