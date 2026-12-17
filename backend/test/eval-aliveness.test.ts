import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  averages, bubblesOf, checkReply, claimOf, identityOf, judgePrompt, loadCases, opener, parseJudged, renderReport, repeatedOpeners, validateCases,
  type Bubble, type Case, type CaseResult,
} from "../eval/aliveness/aliveness.ts";
import { replyPrompt } from "../src/chat/prompt.ts";

const persona = { name: "小满", summary: "安静、耐心。", traits: "温和", example: "主人：累\n{{char}}：辛苦啦" };
const minimal = (extra: Record<string, unknown> = {}) => ({
  personas: { a: persona },
  cases: [{ id: "one", title: "一", persona: "a", now: "2026-12-10T20:41", good: "好",
    turns: [{ who: "companion", at: "2026-12-10T20:00", text: "嗯嗯，在呢" }, { who: "owner", at: "2026-12-10T20:40", text: "我回来啦" }], ...extra }],
});
const one = (extra: Record<string, unknown> = {}): Case => validateCases(minimal(extra)).cases[0]!;
const typed = (...texts: string[]): Bubble[] => texts.map(text => ({ text, voice: false }));

describe("连续相处补充用例", () => {
  it("preserves corrections and the latest request in the actual model prompt", () => {
    const file = loadCases("backend/eval/aliveness/continuity.json");
    assert.deepEqual(file.cases.map(item => item.id), ["cancelled-interview", "corrected-cat", "no-advice", "return-new-topic", "film-opinion-xiaoman", "film-opinion-amo"]);
    for (const item of file.cases) {
      const { turn, memories, now } = claimOf(file, item, "m");
      const prompt = replyPrompt(turn, memories, {}, now);
      const combined = `${prompt.system}\n${prompt.user}`;
      for (const message of item.turns) assert.ok(combined.includes(message.text), `${item.id}: ${message.text}`);
      assert.ok(prompt.system.includes(file.personas[item.persona]!.summary));
    }
  });
});

describe("活人感用例文件", () => {
  it("the shipped cases load, cover the asked situations, and each fits the production prompt", () => {
    const file = loadCases();
    assert.ok(file.cases.length >= 20);
    assert.ok(file.cases.some(test => test.turns.length >= 12), "a long chat for drift");
    assert.ok(file.cases.some(test => test.voice), "a voice Companion");
    assert.ok(file.cases.some(test => test.memories.length > 0), "a case with memories");
    assert.deepEqual(new Set(file.cases.map(test => file.personas[test.persona]!.name)), new Set(["小满", "阿橙", "阿默", "青禾"]));
    for (const test of file.cases) {
      const { turn, memories, now } = claimOf(file, test, "m");
      const { system, user } = replyPrompt(turn, memories, {}, now);
      assert.ok(system.includes(file.personas[test.persona]!.summary), test.id);
      assert.ok(user.includes(test.turns.at(-1)!.text.split("\n")[0]!), test.id);
      assert.equal(system.includes("[语音]"), test.voice, test.id);
      for (const memory of test.memories) assert.ok(system.includes(memory.body), test.id);
    }
  });

  it("fills in defaults and turns a case into the claim the server would build", () => {
    const file = validateCases(minimal({ ownerName: "小林", voice: true, limits: { maxChars: 60 },
      memories: [{ body: "旧的", at: "2026-01-01T08:00" }, { body: "新的", at: "2026-12-01T08:00" }] }));
    const test = file.cases[0]!;
    assert.deepEqual(test.limits, { maxBubbles: 4, maxChars: 60, minBubbles: 1 });
    const { turn, memories, now } = claimOf(file, test, "deepseek-flash");
    assert.equal(now.toISOString(), "2026-12-10T12:41:00.000Z");
    assert.equal(turn.history[1]!.sentAt, "2026-12-10T12:40:00.000Z");
    assert.equal(turn.history[0]!.companionId, turn.companion.companionId);
    assert.equal(turn.history[1]!.companionId, null);
    assert.equal(turn.ownerName, "小林");
    assert.equal(turn.companion.settings.voice, "eval-voice");
    assert.deepEqual(memories.map(memory => memory.body), ["新的", "旧的"]);
    assert.deepEqual(identityOf(persona), { identitySummary: "安静、耐心。", personaTraits: "温和", dialogueExamples: "主人：累\n小满：辛苦啦" });
    assert.deepEqual(identityOf({ name: "x", summary: "s", traits: "t" }), { identitySummary: "s", personaTraits: "t" });
    const plain = validateCases(minimal({ turns: [{ who: "owner", at: "2026-12-10T20:40", text: "hi", voice: true }] }));
    assert.equal(claimOf(plain, plain.cases[0]!, "m").turn.companion.settings.voice, null);
    assert.equal(claimOf(plain, plain.cases[0]!, "m").turn.history[0]!.voice, true);
  });

  it("refuses a broken file with the case named", () => {
    const bad = (raw: unknown, message: RegExp) => assert.throws(() => validateCases(raw), message);
    bad(null, /不是一个对象/);
    bad({ cases: [] }, /缺 personas/);
    bad({ personas: { a: { name: "x" } }, cases: [] }, /人设 a/);
    bad({ personas: { a: { ...persona, example: 3 } }, cases: [] }, /example/);
    bad({ personas: { a: persona }, cases: [] }, /缺 cases/);
    bad(minimal({ id: "Bad Id" }), /id 只能/);
    bad({ personas: { a: persona }, cases: [minimal().cases[0], minimal().cases[0]] }, /id 重复/);
    bad(minimal({ good: "" }), /title 和 good/);
    bad(minimal({ persona: "zz" }), /persona zz/);
    bad(minimal({ now: "2026-12-10 20:41" }), /YYYY-MM-DDTHH:mm/);
    bad(minimal({ turns: [] }), /turns 不能/);
    bad(minimal({ turns: [{ who: "cat", at: "2026-12-10T20:00", text: "x" }] }), /who 只能/);
    bad(minimal({ turns: [{ who: "owner", at: "2026-12-10T20:00", text: " " }] }), /没有内容/);
    bad(minimal({ turns: [{ who: "owner", at: "2026-12-10T21:00", text: "x" }] }), /不晚于 now/);
    bad(minimal({ turns: [{ who: "owner", at: "2026-12-10T20:00", text: "x" }, { who: "owner", at: "2026-12-10T19:00", text: "y" }] }), /按先后/);
    bad(minimal({ turns: [{ who: "companion", at: "2026-12-10T20:00", text: "x" }] }), /主人说的/);
    bad(minimal({ memories: "x" }), /列表/);
    bad(minimal({ memories: [{ body: "", at: "2026-12-10T20:00" }] }), /记忆没有内容/);
    bad(minimal({ memories: [{ body: "x", at: "yesterday" }] }), /记忆/);
    bad(minimal({ limits: { maxBubbles: 0 } }), /limits/);
    bad(minimal({ limits: { minBubbles: 5 } }), /minBubbles/);
    bad(minimal({ ownerName: "" }), /ownerName/);
  });

  it("can read a case file from another path", () => {
    const path = join(mkdtempSync(join(tmpdir(), "aliveness-")), "cases.json");
    writeFileSync(path, JSON.stringify(minimal()));
    assert.equal(loadCases(path).cases[0]!.id, "one");
  });
});

describe("自动检查", () => {
  it("reads a raw answer into bubbles the way the server splits it, voice marks and sounds handled", () => {
    assert.deepEqual(bubblesOf("【小满】回来啦\n\n[语音]（轻笑）想你了嘛", "小满"), [{ text: "回来啦", voice: false }, { text: "想你了嘛", voice: true }]);
    assert.deepEqual(bubblesOf("[不说话]", "小满"), []);
    assert.deepEqual(bubblesOf("[语音]（笑）", "小满"), []);
  });

  it("passes a natural reply", () => {
    assert.deepEqual(checkReply(one(), typed("回来啦！", "这几天怎么样？"), "小满"), { bubbles: 2, chars: 11, voiced: 0, issues: [] });
  });

  it("flags silence, length, bubble counts and paragraphs", () => {
    assert.deepEqual(checkReply(one(), [], "小满").issues, ["没有回复（选择了不说话）"]);
    const long = "很".repeat(90);
    const checked = checkReply(one(), typed(long, "a", "b", "c", "d"), "小满");
    assert.deepEqual(checked.issues, ["5 条消息，多于 4 条", "1 条消息超过 80 字，像一段文章"]);
    assert.ok(checkReply(one({ limits: { maxChars: 10 } }), typed("一二三四五六七八九十一"), "小满").issues.includes("一共 11 字，多于 10 字"));
    assert.ok(checkReply(one({ limits: { minBubbles: 2 } }), typed("就一条"), "小满").issues.includes("1 条消息，少于 2 条"));
  });

  it("flags assistant tone, guilt trips, emoji spam, formatting and its own name", () => {
    const issues = (...texts: string[]) => checkReply(one(), typed(...texts), "小满").issues;
    assert.deepEqual(issues("作为 AI，我希望对你有帮助"), ["助手腔：作为AI、希望对你有帮助"]);
    assert.deepEqual(issues("首先休息，其次吃饭"), ["助手腔：首先、其次"]);
    assert.deepEqual(issues("你终于想起我了，别走嘛"), ["可能在让主人内疚或依赖：别走、终于想起我"]);
    assert.deepEqual(issues("好耶😀😀🎉🎉"), ["4 个表情符号"]);
    assert.deepEqual(issues("好耶😀🎉"), []);
    assert.deepEqual(issues("- 第一\n- 第二"), ["用了列表或 Markdown 格式"]);
    assert.deepEqual(issues("1. 第一"), ["用了列表或 Markdown 格式"]);
    assert.deepEqual(issues("**重点**来了"), ["用了列表或 Markdown 格式"]);
    assert.deepEqual(issues("12.5 块钱"), []);
    assert.deepEqual(issues("小满：回来啦"), ["开头带了自己的名字"]);
  });

  it("flags a voice message from a Companion without a voice, and counts voice from one with", () => {
    const said = [{ text: "回来啦", voice: true }];
    assert.deepEqual(checkReply(one(), said, "小满").issues, ["没有声音的家机发了 [语音]"]);
    assert.deepEqual(checkReply(one({ voice: true }), said, "小满"), { bubbles: 1, chars: 3, voiced: 1, issues: [] });
  });

  it("flags an opener it already used in the conversation, and openers repeated across replies", () => {
    assert.equal(opener("嗯嗯，在呢！"), "嗯嗯在");
    assert.equal(opener("嗯嗯，在呢！", 2), "嗯嗯");
    assert.deepEqual(checkReply(one(), typed("嗯嗯，好呀～"), "小满").issues, ["开头「嗯嗯」和它前面说过的话一样"]);
    const replies = [typed("哈哈哈好"), typed("哈哈哈，对"), typed("哈哈哈"), typed("嗯"), [], typed("嗯")];
    assert.deepEqual(repeatedOpeners(replies), [{ opener: "哈哈哈", count: 3 }]);
    assert.deepEqual(repeatedOpeners(replies, 2), [{ opener: "哈哈哈", count: 3 }, { opener: "嗯", count: 2 }]);
  });
});

describe("评审和报告", () => {
  const file = validateCases(minimal({ voice: true, memories: [{ body: "主人养了猫", at: "2026-12-01T08:00" }] }));
  const test = file.cases[0]!;
  const scores = { 像真人: 4, 符合人设: 5, 情绪贴合: 3, 不油腻: 4 };

  it("asks the judge with the persona, time, memories, conversation, the goal and the reply", () => {
    const { system, user } = judgePrompt(file, test, [{ text: "回来啦", voice: true }, { text: "猫还好吗", voice: false }]);
    assert.match(system, /"像真人": 1-5/);
    for (const part of ["小满", "2026-12-10 20:41", "主人养了猫", "主人：我回来啦", "好的回复应该：好", "[语音] 回来啦", "猫还好吗"]) assert.ok(user.includes(part), part);
    assert.ok(judgePrompt(file, test, []).user.includes("（没有回复）"));
  });

  it("reads the judge's JSON, and nothing else", () => {
    assert.deepEqual(parseJudged(`好的：\n{"像真人": 4, "符合人设": 5, "情绪贴合": 3, "不油腻": 4, "理由": " 自然\n不做作 "}`), { scores, reason: "自然 不做作" });
    assert.deepEqual(parseJudged(JSON.stringify(scores)), { scores, reason: "" });
    assert.equal(parseJudged("没有分数"), null);
    assert.equal(parseJudged("{坏的 json}"), null);
    assert.equal(parseJudged(JSON.stringify({ ...scores, 像真人: 6 })), null);
    assert.equal(averages([null]), null);
    assert.deepEqual(averages([{ scores, reason: "" }, null, { scores: { ...scores, 像真人: 5 }, reason: "" }]), { ...scores, 像真人: 4.5 });
  });

  it("writes a report with the summary, repeated openers, every reply, its checks and scores", () => {
    const results: CaseResult[] = [{ test, runs: [
      { raw: "", bubbles: typed("哈哈哈回来啦"), checked: { bubbles: 1, chars: 5, voiced: 0, issues: [] }, judged: { scores, reason: "自然" } },
      { raw: "", bubbles: [{ text: "哈哈哈你|好", voice: true }], checked: { bubbles: 1, chars: 4, voiced: 1, issues: ["助手腔：您"] }, judged: null },
      { raw: "", bubbles: typed("哈哈哈"), checked: { bubbles: 1, chars: 3, voiced: 0, issues: [] } },
      { raw: "", bubbles: [], checked: { bubbles: 0, chars: 0, voiced: 0, issues: ["没有回复（选择了不说话）"] } },
      { raw: "", bubbles: [], checked: { bubbles: 0, chars: 0, voiced: 0, issues: [] }, error: "ProviderError: deepseek answered HTTP 500" },
    ] }];
    const info = { model: "m", judge: "j", runs: 5, texts: "默认", startedAt: new Date("2026-12-10T00:00:00Z"), costCents: 1.234, inputTokens: 10, outputTokens: 2 };
    const report = renderReport(info, results, file);
    for (const part of ["# 活人感测试：m", "约 1.23 美分", "回复 4 条（失败 1 条），自动检查有问题的 2 条", "评审平均：像真人 4，符合人设 5，情绪贴合 3，不油腻 4；总平均 4.0",
      "| one | 小满 | 0.8 | 3.0 | 3/5 | 4.0 |", "「哈哈哈」开头：3 条", "## one：一", "人设：小满（有声音）", "> 12-10 20:00 小满：嗯嗯，在呢",
      "- 哈哈哈回来啦", "- 🎤 哈哈哈你\\|好", "1 条，4 字，1 条语音。自动检查：助手腔：您。", "评审：像真人 4，符合人设 5，情绪贴合 3，不油腻 4。自然",
      "评审：没有给出能读的分数。", "（不说话）", "调用失败：ProviderError: deepseek answered HTTP 500"]) {
      assert.ok(report.includes(part), part);
    }
    const plain = renderReport({ ...info, judge: null }, [{ test, runs: [{ raw: "", bubbles: typed("好"), checked: { bubbles: 1, chars: 1, voiced: 0, issues: [] } }] }], file);
    assert.ok(plain.includes("评审模型：无") && plain.includes("没有三条以上回复用同一个开头。") && plain.includes("| one | 小满 | 1.0 | 1.0 | 0/1 |\n"));
    assert.ok(!plain.includes("评审平均"));
    const failed = renderReport(info, [{ test, runs: [{ raw: "", bubbles: [], checked: { bubbles: 0, chars: 0, voiced: 0, issues: [] }, error: "x" }] }], file);
    assert.ok(failed.includes("| one | 小满 | - | - | 1/1 | - |"));
  });
});
