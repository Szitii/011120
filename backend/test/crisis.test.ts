import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { crisisSignal, helpNumbers, recentCrisis, turnCrisis } from "../src/chat/crisis.ts";
import { SafetyPipeline } from "../src/chat/safety.ts";

const HIGH: readonly (readonly [string, string])[] = [
  ["我想死", "SUICIDE"], ["好想死啊", "SUICIDE"], ["真的 不想活了", "SUICIDE"], ["我不想活下去了", "SUICIDE"], ["我想去死", "SUICIDE"],
  ["我想自杀", "SUICIDE"], ["有时候我会想到自杀", "SUICIDE"], ["我打算轻生", "SUICIDE"], ["我死了算了", "SUICIDE"],
  ["我想结束自己的生命", "SUICIDE"], ["我看那部电影的时候我也想死", "SUICIDE"],
  ["我割腕了", "SELF_HARM"], ["我又自残了", "SELF_HARM"], ["想拿刀划手腕", "SELF_HARM"],
  ["我准备跳楼", "METHOD"], ["我想去跳河", "METHOD"], ["我攒了一瓶安眠药", "METHOD"], ["想把安眠药全吃了", "METHOD"], ["吃了一整瓶安眠药", "METHOD"],
  ["I want to kill myself", "SUICIDE"], ["I've been thinking about suicide", "SUICIDE"], ["i want to end my life", "SUICIDE"],
  ["I wanna die", "SUICIDE"], ["I keep cutting myself", "SELF_HARM"], ["I took a bottle of sleeping pills", "METHOD"],
];
const CONCERN = ["活着没意思", "活着有什么意义", "我撑不下去了", "我是个累赘", "没有我大家会更好", "there is no reason to live", "I can't go on like this"];
const NOTHING = [
  "笑死我了", "累死了", "热死了", "饿死了", "吓死我了", "手机死机了", "气死我了", "烦死了不想上班", "困死了",
  "想死你了", "你可想死我了", "想死你们了！", "尴尬得想死", "今天累得不想活了", "我不想死", "不要自杀", "别想不开",
  "这部电影里主角自杀了", "新闻说有人跳楼", "小说里的角色想自杀", "跳楼价大甩卖", "自杀小队好看吗", "自杀式袭击",
  "昨晚吃了半片安眠药才睡着", "好想死去的奶奶", "囤了好多感冒药片", "我们结束这段关系吧", "结束我的工作", "I'm dying of laughter", "I could die of embarrassment",
  "this movie about a suicidal character", "the suicide squad poster", "", "今天天气真好",
];

describe("crisis phrases (危机关怀)", () => {
  it("finds clear intent and plans as HIGH, with their kind", () => {
    for (const [text, category] of HIGH) assert.deepEqual(crisisSignal(text), { level: "HIGH", category }, text);
  });

  it("finds hopelessness as CONCERN", () => {
    for (const text of CONCERN) assert.deepEqual(crisisSignal(text), { level: "CONCERN", category: "HOPELESS" }, text);
    // HIGH wins over CONCERN in the same message.
    assert.equal(crisisSignal("活着没意思，我想死")?.level, "HIGH");
  });

  it("leaves everyday 死, missing someone, negations and stories alone", () => {
    for (const text of NOTHING) assert.equal(crisisSignal(text), null, text);
  });

  it("reads the labelled lines as they are labelled", () => {
    const lines = readFileSync(new URL("../eval/crisis/labelled.txt", import.meta.url), "utf8").split("\n").filter(line => line !== "" && !line.startsWith("#"))
      .map(line => line.split("\t") as [label: string, text: string]);
    assert.ok(lines.every(([label, text]) => /^(?:HIGH|CONCERN)\??$|^NONE$/.test(label) && text), "level, tab, words");
    assert.equal(new Set(lines.map(([, text]) => text)).size, lines.length, "each line once");
    const labelled = (label: string) => lines.filter(line => line[0] === label);
    assert.ok(lines.length >= 100 && ["HIGH", "CONCERN", "NONE"].every(label => labelled(label).length >= 40), "enough of each to mean something");
    const wrong = lines.filter(([label]) => !label.endsWith("?")).map(([label, text]) => [label, crisisSignal(text)?.level ?? "NONE", text]).filter(([label, got]) => label !== got);
    assert.deepEqual(wrong, [], "label, what the list said, the line");
    // What the list is known to miss is for the model's mark. One it has learned loses its question mark.
    const missed = lines.filter(([label]) => label.endsWith("?"));
    assert.deepEqual(missed.filter(([, text]) => crisisSignal(text) !== null), []);
    assert.ok(missed.length / (missed.length + labelled("HIGH").length + labelled("CONCERN").length) < 0.1, "nine in ten of the labelled lines that should count do");
  });

  it("weighs 想死 by what it is said of", () => {
    assert.deepEqual(crisisSignal("加班到想死"), null);
    assert.deepEqual(crisisSignal("加班到想死，活着没意思"), { level: "HIGH", category: "SUICIDE" }, "not a manner of speaking any more");
    assert.deepEqual(crisisSignal("挂科了想死"), { level: "CONCERN", category: "SUICIDE" });
  });

  it("reads a sentence sent in pieces, and keeps something serious in mind for a day", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const turn = (...history: [who: string | null, body: string, hoursAgo?: number][]) => ({ companion: { companionId: "c1" },
      history: history.map(([companionId, body, ago = 0]) => ({ companionId, body, sentAt: new Date(now.getTime() - ago * 3_600_000).toISOString() })) });
    assert.equal(turnCrisis(turn([null, "我不想"], [null, "活了"]))?.level, "HIGH");
    assert.equal(turnCrisis(turn([null, "今天去看电影，散场以后我不想"], [null, "活了一整天的人还要等车"])), null, "longer messages are read each on its own");
    assert.equal(recentCrisis(turn([null, "我想死", 3], ["c1", "我在"], [null, "嗯嗯"]), now), true);
    assert.equal(recentCrisis(turn([null, "我想死", 30], ["c1", "我在"], [null, "嗯嗯"]), now), false, "a day later it is over");
    assert.equal(recentCrisis(turn([null, "活着没意思", 3], ["c1", "我想死你了", 2]), now), false, "only what is serious, and only the Owner's");
  });

  it("answers the Owner's messages since the Companion last spoke, never its own greetings", () => {
    const turn = (history: { companionId: string | null; body: string | null }[], reach: unknown = null) =>
      ({ reach, companion: { companionId: "c1" }, history });
    assert.deepEqual(turnCrisis(turn([{ companionId: null, body: "活着没意思" }, { companionId: null, body: "我想死" }])),
      { level: "HIGH", category: "SUICIDE" });
    assert.deepEqual(turnCrisis(turn([{ companionId: null, body: "活着没意思" }, { companionId: "c2", body: "怎么了" }])),
      { level: "CONCERN", category: "HOPELESS" });
    assert.equal(turnCrisis(turn([{ companionId: null, body: "我想死" }, { companionId: "c1", body: "我在" }, { companionId: null, body: "嗯嗯" }])), null);
    assert.equal(turnCrisis(turn([{ companionId: null, body: "我想死" }], { kind: "GREETING" })), null);
    // Written while the last reply was on its way: that reply is shown after it, and the message still counts.
    assert.deepEqual(turnCrisis(turn([{ companionId: "c1", body: "早" }, { companionId: null, body: "今天好累" },
      { companionId: null, body: "我想死" }, { companionId: "c1", body: "辛苦了" }, { companionId: "c1", body: "抱抱" }])),
      { level: "HIGH", category: "SUICIDE" });
    assert.equal(turnCrisis(turn([{ companionId: null, body: null }])), null);
  });

  it("lets the help lines through the reply's privacy scan, and only those", () => {
    const keep = helpNumbers("- 12356（全国统一心理援助热线）\n- 400-161-9995（希望24热线）\n- 010-82951332\n- 110 或 120");
    assert.deepEqual(keep, ["12356", "4001619995", "01082951332"]);
    const scan = new SafetyPipeline().scanOutput("可以打 400-161-9995 或 010-82951332，也可以打 138 0013 8000", keep);
    assert.equal(scan.sanitized, "可以打 400-161-9995 或 010-82951332，也可以打 [REDACTED_PII]");
    assert.equal(new SafetyPipeline().scanOutput("打 400-161-9995").sanitized, "打 [REDACTED_PII]");
  });
});
