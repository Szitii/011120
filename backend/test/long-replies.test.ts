import assert from "node:assert/strict";
import { it } from "node:test";
import { parseFollowUps, parseLife, parseMemories, parseSummary } from "../src/chat/prompt/background.ts";
import { parseReply } from "../src/chat/prompt/answer.ts";
import { parseSeenAll } from "../src/chat/prompt.ts";
import { splitAction, splitCrisis, splitFollowUps, splitMood, splitReminders, splitShare, splitVoice, unvoiced } from "../src/chat/prompt/marks.ts";

/** What becomes of an answer on its way to the Owner, each step as replies.ts takes it, and what is read out of an answer to the memory look. */
const steps: Record<string, (text: string) => unknown> = {
  parseReply: text => parseReply(text, "小光", true), splitCrisis: text => splitCrisis([text]), splitAction: text => splitAction([text]), splitShare: text => splitShare([text]),
  splitReminders: text => splitReminders([text]), splitMood: text => splitMood([text]), splitFollowUps: text => splitFollowUps([text]), splitVoice, unvoiced,
  parseMemories, parseSummary, parseFollowUps, parseLife, parseSeenAll: text => parseSeenAll(text, 1),
};
const opened = ["[动作", "[动作:", "[分享", "[分享:", "[取消提醒", "[取消提醒:1", "[提醒", "[提醒:1", "[提醒:2026-11-27 08:00", "[心情", "[心情:", "[问过", "[问过:", "[语音", "[语音:", "[危机", "[危机:", "（危机:严重",
  "危机:严重", "[危机:严重]（", "[[", "[[/", "[[LONG]]字", "（", "`", "*", "_", ">", "-", "#", "1.", "小结", "小结（", "待问", "待问 2026年1月1日", "改1", "重要：", "<", "<|", "字", " ", "图片", "第", "第1"];

/** Milliseconds, the better of two when the first is slow: the machine may have been busy. */
function took(step: () => unknown): number {
  const once = (): number => { const began = performance.now(); step(); return performance.now() - began; };
  const first = once();
  return first < 300 ? first : Math.min(first, once());
}

it("reads any answer in the time its length takes", () => {
  // An Owner's own agent may answer half a megabyte. The sizes grow, so that a pattern that goes over its
  // text again and again fails here before it takes minutes.
  for (const size of [500, 2_000, 8_000, 48_000]) {
    for (const start of opened) {
      for (const filler of [" ", "　", "\n", "[", "字", start]) {
        const text = `${start}${filler.repeat(Math.ceil(size / filler.length))}字`;
        for (const [name, step] of Object.entries(steps)) {
          const ms = took(() => step(text));
          assert.ok(ms < 300, `${name} took ${Math.round(ms)} ms on ${JSON.stringify(start)} and ${size} characters of ${JSON.stringify(filler)}`);
        }
      }
    }
  }
});
