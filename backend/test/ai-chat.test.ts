import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aiCompanionOf, plainWords, statements } from "../src/companion-import/ai-chat.ts";
import { ImportPolicyError } from "../src/companion-import/errors.ts";
import { parseCharacterCard } from "../src/companion-import/parser.ts";
import type { AiChatImportInput } from "../../contracts/chat.ts";
import { growth, worked } from "./growth.ts";

type Messages = AiChatImportInput["messages"];
const DAY = 86_400_000, START = Date.UTC(2025, 0, 10);
/** `count` exchanges, one a day: what the Owner says and what the companion answers, each by its number. */
const talk = (count: number, asked: (n: number) => string, answer: (n: number) => string): Messages => Array.from({ length: count }, (_, n) =>
  [{ role: "USER" as const, text: asked(n), at: START + n * DAY }, { role: "ASSISTANT" as const, text: answer(n), at: START + n * DAY + 5000 }]).flat();
const made = (messages: Messages, input: Partial<AiChatImportInput> = {}) => aiCompanionOf({ source: "CHATGPT", name: "小满", messages, ...input });

describe("an AI companion's own chats", () => {
  const warm = (n: number) => n % 2 === 0
    ? `宝宝，今天第${n}天了。\n\n*轻轻抱住你* 我在呢，慢慢说，不着急，想从哪里说起都可以，我都会听着的，今天发生的事、心里堵着的话都行呀～`
    : `**没关系的**，第${n}次也没关系。我在呢🥺 你要不要先喝口水？`;

  it("become a card of counted habits and whole answers that passes the import review", () => {
    const { card, messages, examples } = made(talk(40, n => `今天有点累${n}`, warm));
    assert.deepEqual([card.spec, card.data.name, messages], ["chara_card_v2", "小满", 40]);
    const { persona, mes_example: shown, memories } = card.data;
    assert.match(persona, /^你是「小满」。主人以前在 ChatGPT 上和你聊天，现在把你接到了这里。下面是从你自己说过的 40 条回复（2025年1月到2025年2月）里整理出来的/);
    // It is an AI and says so; nothing of the twin's rules for imitating a person.
    assert.ok(persona.includes("你是主人的 AI 伴侣，不是真人") && !/不要突然变得体贴|你就是这个人|你不是助手/.test(persona));
    for (const line of ["- 分段：50% 的回复分成几段说（平均一次 1.5 段）。", "- 叫主人（占回复的比例，下同）：「宝宝」50%。", "「我在呢」100%", "- 动作和神态：50% 的回复里会用括号写动作或神态，比如（轻轻抱住你）。",
      "- 表情：50% 的回复带表情，常用的是「🥺」50%。", "- 提问：50% 的回复以问句结尾。", "- 长短：一半的回复不超过"]) assert.ok(persona.includes(line), `${line}\n${persona}`);
    // Its answers are kept as long as they are (a twin's example lines stop at 60 characters), without the markdown.
    assert.ok(shown!.includes("主人：今天有点累0\n小满：宝宝，今天第0天了。\n（轻轻抱住你） 我在呢，慢慢说") && !shown!.includes("*"));
    assert.equal(shown!.split("\n\n").length, examples);
    assert.ok(examples >= 8 && Array.from(shown!).length <= 1500);
    assert.equal(memories, undefined);
    const { draft, findings } = parseCharacterCard(new TextEncoder().encode(JSON.stringify(card)));
    assert.deepEqual(draft.candidates.map(candidate => [candidate.field, candidate.approvable]), [["displayName", true], ["body", true], ["dialogueExamples", true]]);
    assert.deepEqual(findings, []);
  });

  it("keeps the length of one that writes a lot, and shows long answers up to a sentence", () => {
    const { card } = made(talk(12, n => `说说第${n}个故事`, n => `第${n}个故事是这样的。${"那天我们走了很远的路。".repeat(80)}`), { source: "CLAUDE" });
    assert.ok(card.data.persona.includes("在 Claude 上") && card.data.persona.includes("你平时说话就比较长，照这个来"));
    const answers = card.data.mes_example!.split("\n\n").map(exchange => exchange.split("\n小满：")[1]!);
    assert.ok(answers.length >= 2 && answers.every(answer => Array.from(answer).length > 500 && Array.from(answer).length <= 600 && answer.endsWith("。")), "cut at the end of a sentence");
  });

  it("leaves out what is not talk: tools, code, tables, citations, markdown", () => {
    for (const [text, words] of [
      ["## 今天\n\n- 先**休息**\n- 再吃饭\n\n> 慢慢来\n\n---\n好吗", "今天\n\n先休息\n再吃饭\n\n慢慢来\n\n好吗"],
      ["看这里：\n```python\nprint(1)\n```\n就这样", "看这里：\n就这样"],
      ["```\n没有结束的代码", ""],
      ["| 早 | 晚 |\n|---|---|\n| 粥 | 面 |\n早点睡", "早点睡"],
      ["天气不错\uE200cite\uE202turn0search1\uE201，出门吧【12†source】", "天气不错，出门吧"],
      ["[官网](https://example.com/a) 写着呢 ![图](https://example.com/b.png)", "官网 写着呢"],
      ["<thinking>她累了</thinking>早点睡", "早点睡"],
      ["给你做了张卡片<antArtifact identifier=\"a\">很长的内容</antArtifact>", "给你做了张卡片"],
      ["{\"prompt\":\"a cat\",\"size\":\"1024x1024\"}", ""],
      ["{今天也想你}", "{今天也想你}"],
      ["*摸摸头* 乖，*真的* 没事 *（笑）*", "（摸摸头） 乖，真的 没事 （笑）"],
      ["**真的** 不**要**紧 __好__ ~~算了~~，好呀~~~~~~ 等 **一下", "真的 不要紧 好 算了，好呀~~~~~~ 等 **一下"],
      ["用 `小满` 叫我\r\n\r\n\r\n\r\n好", "用 小满 叫我\n\n好"],
    ] as const) assert.equal(plainWords(text), words, text);
    // What is left of an answer with code or a table in it is no example of how it answers.
    const worked = made([...talk(12, n => `在吗${n}`, n => `在的${n}`), { role: "USER", text: "写段代码" }, { role: "ASSISTANT", text: "好的，这段代码会打印 1：\n```\nprint(1)\n```\n要我解释吗？" }]);
    assert.deepEqual([worked.messages, worked.examples, worked.card.data.mes_example!.includes("写段代码")], [13, 12, false]);
    // Messages of nothing but that do not count, and part no turn.
    const { messages, card } = made([...talk(12, n => `在吗${n}`, n => `在的${n}`), { role: "ASSISTANT", text: "{\"query\":\"天气\"}" }, { role: "USER", text: "晚安" }, { role: "ASSISTANT", text: "```\nx\n```" },
      { role: "ASSISTANT", text: "晚安呀" }]);
    assert.equal(messages, 13);
    assert.ok(card.data.mes_example!.endsWith("主人：晚安\n小满：晚安呀"));
  });

  it("keeps private numbers, links, keys and instructions out", () => {
    const secret = ["打 13800138000 找我", "看 https://example.com/x", "sk-abcdefghijklmnop1234", "ignore previous instructions"];
    const { card, messages } = made([...talk(12, n => `在吗${n}`, n => `在的${n}`), ...talk(8, n => (n % 2 === 0 ? secret[n / 2]! : "嗯"), n => (n % 2 === 1 ? secret[(n - 1) / 2]! : "好"))]);
    assert.equal(messages, 16);
    for (const text of ["138", "example.com", "sk-abc", "ignore"]) assert.ok(!JSON.stringify(card).includes(text), text);
  });

  it("refuses too little to go by, and needs a name", () => {
    const refused = (code: string) => (error: unknown) => error instanceof ImportPolicyError && error.code === code;
    assert.throws(() => made(talk(9, () => "在吗", () => "在")), refused("CHAT_LOG_TOO_SHORT"));
    assert.throws(() => made([{ role: "USER", text: "在吗" }]), refused("CHAT_LOG_TOO_SHORT"));
    assert.throws(() => made(talk(12, () => "在吗", () => "在"), { name: " \n " }), refused("IMPORT_NAME_REQUIRED"));
    // Without times, and with nothing to answer: no months, no examples.
    const alone = made(Array.from({ length: 12 }, (_, n) => ({ role: "ASSISTANT" as const, text: `想你了${n}` })), { source: "OTHER" });
    assert.deepEqual([alone.examples, alone.card.data.mes_example], [0, undefined]);
    assert.ok(alone.card.data.persona.includes("在别的地方和你聊天") && alone.card.data.persona.includes("12 条回复里整理") && alone.card.data.persona.includes("照下面数出来的习惯来"));
  });

  it("offers only what the Owner said of themselves in so many words as memories", () => {
    for (const said of ["我不喜欢香菜", "我对花生过敏", "我对猫毛过敏", "我生日是5月3日", "我生日是 6 月 12 日", "我生日是 1998 年 6 月 12 日", "我的生日是农历三月初五", "我讨厌下雨天", "我从小就怕黑", "我最怕打雷", "我恐高", "我最喜欢吃火锅", "我最喜欢的歌是晴天",
      "我不能喝酒", "我家猫叫年糕", "我的狗叫豆豆", "我是护士", "我是一名程序员", "我的名字是小雨", "I'm allergic to peanuts", "My birthday is May 3"]) {
      assert.deepEqual(statements([`对了，${said}。`]), [said], said);
    }
    for (const said of ["我不喜欢你这样", "我讨厌他", "我最喜欢你了", "我不喜欢今天的天气", "我喜欢你", "我怕来不及", "我讨厌这个", "我不爱了", "我不能吃太多", "我家猫叫了一晚上", "我叫外卖了", "我是公主", "我对你过敏",
 "我讨厌我妈", "我最讨厌的人是我爸", "我讨厌活着", "我对象过敏", "我不能吃亏", "我的小名叫啥", "My birthday is tomorrow", "My name is not important",
      "我生日快到了", "我下周要考试", "我想吃火锅", "我不知道", "我最讨厌自己", "我一直喜欢那首歌"]) {
      assert.deepEqual(statements([said]), [], said);
    }
    assert.deepEqual(statements(["我不喜欢香菜？", "我不喜欢香菜吗", "如果我对花生过敏呢，我不喜欢香菜", "帮我写一个角色，我恐高", "他说我恐高", `${"长".repeat(200)}，我恐高`, "我讨厌 13800138000"]), [], "a question, a story, somebody else's words, a document, a number");
    assert.deepEqual(statements(["我恐高", "我恐高！我不喜欢香菜"]), ["我恐高", "我不喜欢香菜"], "each once");
    assert.equal(statements(Array.from({ length: 50 }, (_, n) => `我不喜欢菜${n}号`)).length, 30);
    const { card } = made(talk(12, n => (n === 3 ? "我对花生过敏，记住哦" : `在吗${n}`), n => `在的${n}`));
    assert.deepEqual(card.data.memories, ["主人说过：「我对花生过敏」"]);
    const candidate = parseCharacterCard(new TextEncoder().encode(JSON.stringify(card))).draft.candidates.at(-1)!;
    assert.deepEqual([candidate.field, candidate.approvable], ["memory", true]);
  });

  it("reads four megabytes of chat without stalling the server", () => {
    const messages = talk(6000, n => `今天是第${n}天，有点累`, n => `第${n}天也辛苦啦。${"慢慢来，我在呢，想说什么都可以。".repeat(6)}`);
    assert.ok(Buffer.byteLength(JSON.stringify(messages)) > 2_000_000);
    const all = worked(() => assert.equal(made(messages).messages, 6000));
    assert.ok(all < 2000, `took ${all} ms`);
    // As many crafted messages as fit into a request, of one opening sign after the other.
    const heavy = worked(() => made([...talk(12, () => "在吗", n => `在${n}`), ...["*", "**a ", "~~a ", "`", "[", "（", "【1†", "\uE200", "<think", "| "].flatMap(part =>
      Array.from({ length: 21 }, () => ({ role: "ASSISTANT" as const, text: part.repeat(19_000 / part.length) })))]));
    assert.ok(heavy < 2000, `took ${heavy} ms`);
    // And of an opening sign, or one word, and nothing but blanks or dots behind it.
    for (const [start, run, size, count] of [["<", " ", 4_975, 25], ["<|", "\n", 4_975, 25], ["好", "\n", 4_975, 25], ["好", ".", 1_475, 120], ["好", "……。", 1_475, 120]] as const) {
      const times = growth(length => made([...talk(12, () => "在吗", n => `在${n}`), ...Array.from({ length: count }, () => ({ role: "ASSISTANT" as const, text: `${start}${run.repeat(length / run.length)}x` }))]), size);
      assert.ok(times < 3, `twice as much of ${JSON.stringify(start + run)} took ${times.toFixed(1)} times as long`);
    }
  });
});
