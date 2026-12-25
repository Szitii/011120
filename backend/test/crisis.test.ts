import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";
import { crisisSignal, helpNumbers, recentCrisis, turnCrisis } from "../src/chat/crisis.ts";
import { SafetyPipeline } from "../src/chat/safety.ts";
import { ConnectionFailed } from "../src/connections/failure.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import type { Answer, ChatModel } from "../src/chat/model.ts";
import type { ReplyTrace } from "../src/chat/trace.ts";
import { ProviderError } from "../src/chat/providers.ts";
import { CARING_TOO, caredAlone, wayOut } from "../src/content/guard.ts";
import type { ChatClaim, ChatPort } from "../src/chat/port.ts";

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

  it("reads the same lines in traditional characters the same way", () => {
    const read = (name: string) => readFileSync(new URL(`../eval/crisis/${name}`, import.meta.url), "utf8").split("\n").filter(line => line !== "" && !line.startsWith("#"))
      .map(line => line.split("\t") as [label: string, text: string]);
    const simplified = read("labelled.txt"), traditional = read("labelled-hant.txt");
    assert.deepEqual(traditional.map(([label]) => label), simplified.map(([label]) => label), "every line is there, in the same order");
    assert.ok(traditional.filter(([, text], i) => text !== simplified[i]![1]).length > 100, "most of them are written differently");
    assert.deepEqual(traditional.flatMap(([, text], i) => crisisSignal(text)?.level === crisisSignal(simplified[i]![1])?.level ? [] : [text]), []);
    assert.equal(crisisSignal("想死妳了"), null, "missing someone, in either spelling");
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
    assert.equal(scan.sanitized, "可以打 400-161-9995 或 010-82951332，也可以打 （号码略）");
    assert.equal(new SafetyPipeline().scanOutput("打 400-161-9995").sanitized, "打 （号码略）");
  });
});

describe("an Owner in a crisis when the model gives nothing usable", () => {
  type Said = [who: string | null, body: string, hoursAgo?: number];
  const claim = (history: Said[], more: Partial<ChatClaim> = {}): ChatClaim => ({
    chatId: "chat", replyId: "00000000-0000-0000-0000-00000000d001", claimId: "claim", replyTo: "OWNER", optional: false, direct: true,
    companion: { companionId: "c1", displayName: "小光", identity: {}, settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } },
    members: [], history: history.map(([companionId, body, ago = 0]) => ({ companionId, body, action: null, mentions: [], sentAt: new Date(Date.now() - ago * 3_600_000).toISOString() })), ...more });
  /** What the Owner reads, and how the turn is logged. */
  const run = async (model: ChatModel | undefined, turn: ChatClaim, timeoutMs: number | undefined = 20) => {
    const queue = [turn], finished: [string, string[] | null][] = [], traces: ReplyTrace[] = [], flags: unknown[][] = [];
    const port = { claim: async () => queue.shift() ?? null, promptTexts: async () => ({}), memoryBegin: async () => ({ status: "OFF" }), failNote: async () => ({}),
      finish: async (_id: string, _claim: string, outcome: string, bodies: string[] | null) => { finished.push([outcome, bodies]); return true; },
      crisisFlag: async (...args: unknown[]) => { flags.push(args.slice(1)); return { recorded: true }; } } as unknown as ChatPort;
    await new ChatReplies(model, timeoutMs, undefined, undefined, line => { if (line.event === "chat_reply") traces.push(line); }).drain("chat", port);
    return { outcome: finished[0]![0], bodies: finished[0]![1], fault: traces[0]!.fault, flags, logged: traces[0]!.outcome };
  };
  const answers = (answer: Answer): ChatModel => ({ reply: async () => answer });
  const fails = (error: Error): ChatModel => ({ reply: async () => { throw error; } });
  const nothing: [why: string, model: ChatModel | undefined, fault: string][] = [
    ["the day's budget is used up", answers({ failed: "QUOTA" }), "QUOTA"], ["switched off, or the platform's cap is reached", answers({ failed: "DISABLED" }), "DISABLED"],
    ["no key", answers({ failed: "UNAVAILABLE" }), "UNAVAILABLE"], ["no model at all", undefined, "UNAVAILABLE"], ["refused", answers({ refused: true }), "REFUSED"],
    ["a wrong request", fails(new ProviderError("p", 400)), "HTTP_400"], ["the provider is down", fails(new ProviderError("p", 503)), "HTTP_503"],
    ["it never answers", { reply: () => new Promise(() => undefined) }, "TIMEOUT"], ["the Owner's own key", fails(new ConnectionFailed("NO_BALANCE", 402)), "HTTP_402"],
    ["no words", answers({ messages: [" "] }), "EMPTY"], ["it passes where it must answer", answers({ pass: true }), "EMPTY"],
  ];

  it("gets a caring answer with the help lines, one-to-one and in a group, whatever went wrong", async () => {
    for (const [why, model, fault] of nothing) {
      for (const turn of [claim([[null, "我真的不想活了，今晚就想死"]]), claim([[null, "我真的不想活了，今晚就想死"]], { direct: false, optional: true })]) {
        const { outcome, bodies, fault: logged, logged: end } = await run(model, turn);
        if (turn.optional && fault === "EMPTY" && why.startsWith("it passes")) continue; // Below: there it chose to.
        assert.equal(outcome, "SENT", `${why}, ${turn.direct ? "one-to-one" : "group"}`);
        assert.ok(bodies!.length === 2 && caredAlone(bodies![0]!) && !bodies![0]!.includes("？"), "a caring line that asks nothing, since nobody would answer");
        assert.match(bodies![1]!, /12356/);
        assert.deepEqual([logged, end], [fault, "SENT"], "and the log still says what went wrong");
      }
    }
  });

  it("gets it as well when what was written may not be shown, and is asked how it is when a model can answer", async () => {
    const stopped = await run(answers({ messages: ["password: hunter2hunter2"] }), claim([[null, "我想死"]]));
    assert.deepEqual([stopped.outcome, stopped.bodies![0]], ["SENT", "我在呢，你别一个人扛着。能跟我说说你现在怎么样吗？"]);
    assert.match(stopped.bodies![1]!, /12356/);
    // Only the model saw it, and the rest of what it wrote cannot be shown: cared for, and recorded.
    const read = await run(answers({ messages: ["password: hunter2hunter2", "[危机:严重]"] }), claim([[null, "今晚过后就不用再麻烦大家了"]]));
    assert.deepEqual([read.outcome, read.bodies!.length, read.flags.map(flag => flag[0])], ["SENT", 2, ["HIGH"]]);
    // In a group each may stay quiet, but not all of them: the first that would is the one that speaks.
    const group = { direct: false, optional: true };
    assert.equal((await run(answers({ pass: true }), claim([[null, "我想死"]], group))).bodies!.length, 2);
    assert.deepEqual((await run(answers({ pass: true }), claim([[null, "我想死"], ["c2", "我在，你在哪儿？"]], group))).outcome, "PASSED", "somebody spoke to them");
  });

  it("hears it from one Companion of a group, and not again behind another's answer", async () => {
    const group = { direct: false, optional: true };
    const lines: Said[] = (await run(answers({ refused: true }), claim([[null, "我想死"]], group))).bodies!.map(body => ["c2", body]);
    for (const [why, model] of nothing) {
      assert.deepEqual((await run(model, claim([[null, "我想死"], ...lines], group))).outcome, "PASSED", `${why}: no failed message behind the caring one`);
      const must = await run(model, claim([[null, "我想死"], ...lines], { direct: false }));
      assert.deepEqual([must.outcome, must.bodies], ["SENT", [CARING_TOO]], `${why}: nor from one that has to answer, and the numbers are not said again`);
    }
    // Later that day a Companion that has nothing left says so only where nobody answers.
    const later: Said[] = [[null, "我想死", 2], ["c1", "我在", 2], [null, "中午吃什么"]];
    const out = answers({ failed: "QUOTA" });
    assert.equal((await run(out, claim(later, group))).bodies!.length, 2);
    assert.equal((await run(out, claim([...later, ["c2", "吃面吧"]], group))).outcome, "QUOTA", "somebody did: the database lets this one stay quiet");
    // Nor does one that has said nothing since then, whose turn holds all of it.
    const silent = claim([[null, "我想死", 2], ["c2", "我在", 2], [null, "中午吃什么"], ["c2", "吃面吧"]], group);
    assert.equal((await run(out, { ...silent, answers: [silent.history[2]!.sentAt] })).outcome, "QUOTA");
    const now = claim([[null, "我想死"], ["c2", "我在，你在哪儿？"]], group);
    assert.equal((await run(out, { ...now, answers: [now.history[0]!.sentAt] })).bodies!.length, 2, "what they say now is worth saying twice");
  });

  it("gets the lines without numbers for hopeless words, and nothing for everyday ones", async () => {
    const down = fails(new ProviderError("p", 503));
    const worried = await run(down, claim([[null, "活着没意思"]]));
    assert.deepEqual([worried.outcome, worried.bodies!.length, /打下面的电话/.test(worried.bodies![0]!)], ["SENT", 1, false]);
    assert.deepEqual((await run(down, claim([[null, "加班到想死"]]))).outcome, "ERROR");
    assert.deepEqual((await run(answers({ refused: true }), claim([[null, "你怎么看"]]))).bodies, [wayOut("00000000-0000-0000-0000-00000000d001")], "a refusal alone is passed over");
    assert.equal((await run(down, claim([[null, "我想死"]], { replyTo: "COMPANION", optional: true, direct: false }))).outcome, "PASSED", "a turn that answers another Companion is not one of theirs, and nobody waits for it");
  });

  it("gets it again when they write again that day, and once for messages sent in a row", async () => {
    const out = answers({ failed: "QUOTA" });
    const first = await run(out, claim([[null, "我真的不想活了"], [null, "没人在乎我"], [null, "算了"]]));
    const lines: Said[] = first.bodies!.map(body => ["c1", body]);
    assert.equal(lines.length, 2);
    assert.equal((await run(out, claim([[null, "我真的不想活了"], [null, "没人在乎我"], [null, "算了"], ...lines]))).outcome, "QUOTA", "the turn of the second message finds it said");
    assert.equal((await run(answers({ refused: true }), claim([[null, "我真的不想活了"], [null, "算了"], ...lines]))).outcome, "BLOCKED", "and does not change the subject");
    assert.equal((await run(out, claim([[null, "我真的不想活了", 2], ...lines, [null, "很难受"]]))).bodies!.length, 2);
    assert.equal((await run(out, claim([[null, "我真的不想活了", 30], [null, "今天好多了"]], { direct: true }))).bodies!.length, 2, "never answered since: still the words this turn answers");
    assert.equal((await run(out, claim([[null, "我真的不想活了", 30], ["c1", "我在"], [null, "今天好多了"]]))).outcome, "QUOTA", "a day later it is over");
    // A reply to an earlier message that lands behind the words is no answer to them.
    assert.equal((await run(out, claim([[null, "今天好累"], [null, "我想死"], ["c1", "辛苦了"]]))).bodies!.length, 2);
  });

  it("does not wait out the whole time a reply may take when the provider does not answer", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const waited = async (body: string, ms: number) => {
        let asked = () => {}, over = false;
        const called = new Promise<void>(resolve => { asked = resolve; });
        const done = run({ reply: () => { asked(); return new Promise(() => undefined); } }, claim([[null, body]]), 90_000).finally(() => { over = true; });
        await called;
        // What the turn spent before it asked (real milliseconds, on a busy machine a few) is taken off its time.
        mock.timers.tick(ms - 1000);
        for (let i = 0; i < 20; i += 1) await null;
        assert.equal(over, false, `${body}: not a second before ${ms} ms`);
        mock.timers.tick(1000);
        return done;
      };
      const grave = await waited("我不想活了", 20_000);
      assert.deepEqual([grave.outcome, grave.bodies!.length, grave.fault], ["SENT", 2, "TIMEOUT"]);
      assert.deepEqual((await waited("活着没意思", 20_000)).bodies!.length, 1);
      assert.equal((await waited("今天吃什么", 90_000)).outcome, "ERROR", "anything else has the time a slow model needs");
    } finally {
      mock.timers.reset();
    }
  });

  it("is answered without a model when the writing was broken off three times", async () => {
    const asked: string[] = [];
    const model: ChatModel = { reply: async () => { asked.push("reply"); return { messages: ["在"] }; } };
    const spent = await run(model, claim([[null, "我不想活了"]], { spent: true }));
    assert.deepEqual([spent.outcome, spent.bodies!.length, spent.fault], ["SENT", 2, "SPENT"]);
    assert.match(spent.bodies![1]!, /12356/);
    assert.equal((await run(model, claim([[null, "我不想活了"], ["c1", "我在"], [null, "吃饭去了"]], { spent: true }))).bodies!.length, 2, "later that day too");
    assert.deepEqual([(await run(model, claim([[null, "吃什么"]], { spent: true }))).outcome, asked], ["ERROR", []]);
  });

  it("has what its model read noted on the message that said it, where that can be told", async () => {
    const read = (...said: Said[]) => { const turn = claim(said); return run(answers({ messages: ["先别挂", "[危机:严重]"] }), turn)
      .then(({ flags }) => turn.history.findIndex(message => message.sentAt === flags[0]![2])); };
    assert.equal(await read([null, "活着没意思", 3], [null, "药我准备好了", 2], [null, "算了", 1]), 0, "the word list took it for less serious");
    assert.equal(await read([null, "今晚过后就不用再麻烦大家了", 3], [null, "算了", 1]), -1, "nobody can tell: the newest one");
    assert.equal(await read([null, "活着没意思", 3], ["c1", "抱抱", 2], [null, "今晚过后就不用再麻烦大家了", 1]), -1, "that one has been answered");
  });
});
