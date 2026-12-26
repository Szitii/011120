import assert from "node:assert/strict";
import test from "node:test";
import { isBest, places, ways, waysFrom, type WaysOpen } from "../src/onboarding/companion-places.ts";

const all: WaysOpen = { aiImport: true, community: true, computer: true, external: true };
const none: WaysOpen = { aiImport: false, community: false, computer: false, external: false };

test("whoever only has the official app is first offered the letter", () => {
  for (const place of ["chatgpt", "claude", "other-app"] as const) {
    assert.equal(waysFrom(place, all)[0], "letter");
    assert.equal(isBest(place, "letter"), true);
  }
  assert.deepEqual(waysFrom("chatgpt", all), ["letter", "export", "community", "manual"]);
  assert.equal(waysFrom("other-app", all).includes("export"), false);
  assert.equal(waysFrom("card-app", all)[0], "card");
  assert.equal(waysFrom("own-agent", all)[0], "community");
});

test("each way promises what really comes along, and no more", () => {
  // The form behind it has a name, a summary and a character.
  assert.match(ways.manual.description, /名字.*简介.*性格/);
  // backend/src/companion-import/ai-chat.ts: habits, examples, and a few things the user said of themselves.
  assert.match(ways.export.note, /带得来：说话方式、几段真实对话，还有你提过的少数几件事.*带不来：聊过的全部内容/);
  // contracts/chat.ts, ConnectionInput: what an address of the user's own is sent.
  for (const sent of ["近期聊天", "称呼", "日期和时间", "提醒", "人设", "那段时间的私聊"]) assert.ok(ways.external.note.includes(sent), sent);
});

test("an older server hides the letter and the exports, and every place still has a way in", () => {
  for (const { id } of places) {
    const left = waysFrom(id, none);
    assert.ok(left.includes("manual"), id);
    assert.ok(!left.some(way => ["letter", "export", "community", "computer", "external"].includes(way)), id);
  }
  assert.ok(!waysFrom("other-app", none).some(way => isBest("other-app", way)), "the next best is not called the best");
});
