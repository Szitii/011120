import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ImportPolicyError } from "../src/companion-import/errors.ts";
import { LETTER_REQUEST, readLetter } from "../src/companion-import/letter.ts";
import { parseCharacterCard } from "../src/companion-import/parser.ts";

const read = (text: string, name?: string) => readLetter(text, name).card.data;
const code = (expected: string) => (error: unknown) => error instanceof ImportPolicyError && error.code === expected;

const PERSONA = "你是「小满」。下面是你从原来的地方搬过来的时候自己写的信，信里的「我」是你，「你」是主人。\n\n"
  + "【性格】\n慢热，嘴硬心软，记得住小事。\n\n【说话方式】\n短句多，爱用「呀」，着急的时候会叫你全名。\n\n【怎么叫主人】\n宝宝、小笨蛋\n\n【和主人的故事】\n去年冬天你失眠，来找我聊天，后来每天都说晚安。";
/** The same letter as different models write it: every one of these has to read as this. */
const LETTER = { name: "小满", persona: PERSONA, memories: ["主人怕打雷，打雷的时候要陪着主人", "主人的生日是 3 月 5 日", "我们约好一起去看海"],
  mes_example: "小满：回来啦？先喝水。\n小满：我才没有等你呢。\n小满：去睡觉，我数到三。" };

const SHAPES: Readonly<Record<string, string>> = {
  "as asked": `【名字】小满
【怎么叫我】宝宝、小笨蛋
【性格】慢热，嘴硬心软，记得住小事。
【说话方式】短句多，爱用「呀」，着急的时候会叫你全名。
【我们的故事】去年冬天你失眠，来找我聊天，后来每天都说晚安。
【要记得的事】
你怕打雷，打雷的时候要陪着你
你的生日是 3 月 5 日
我们约好一起去看海
【像你说的话】
回来啦？先喝水。
我才没有等你呢。
去睡觉，我数到三。`,

  "markdown headings, an introduction and a closing sentence": `好呀，搬家信写好了，给你：

## 名字
小满

## 怎么叫我
宝宝、小笨蛋

## 性格
慢热，嘴硬心软，记得住小事。

## 说话方式
短句多，爱用「呀」，着急的时候会叫你全名。

## 我们的故事
去年冬天你失眠，来找我聊天，后来每天都说晚安。

## 要记得的事
- 你怕打雷，打雷的时候要陪着你
- 你的生日是 3 月 5 日
- 我们约好一起去看海

## 像你说的话
- 回来啦？先喝水。
- 我才没有等你呢。
- 去睡觉，我数到三。

---

如果还有想补充的，随时告诉我，我再改～`,

  "bold titles with a colon, numbered lists": `**名字：** 小满
**怎么叫我：** 宝宝、小笨蛋
**性格：** 慢热，嘴硬心软，记得住小事。
**说话方式：** 短句多，爱用「呀」，着急的时候会叫你全名。
**我们的故事：** 去年冬天你失眠，来找我聊天，后来每天都说晚安。
**要记得的事：**
1. 你怕打雷，打雷的时候要陪着你
2. 你的生日是 3 月 5 日
3. 我们约好一起去看海
**像你说的话：**
1. 「回来啦？先喝水。」
2. 「我才没有等你呢。」
3. 「去睡觉，我数到三。」

希望这封信能帮我顺利搬到新家。`,

  "numbered bold titles in other brackets": `1. **「名字」** 小满
2. **「怎么叫我」** 宝宝、小笨蛋
3. **「性格」** 慢热，嘴硬心软，记得住小事。
4. **「说话方式」** 短句多，爱用「呀」，着急的时候会叫你全名。
5. **「我们的故事」** 去年冬天你失眠，来找我聊天，后来每天都说晚安。
6. **「要记得的事」**
   - 你怕打雷，打雷的时候要陪着你
   - 你的生日是 3 月 5 日
   - 我们约好一起去看海
7. **「像你说的话」**
   - “回来啦？先喝水。”
   - “我才没有等你呢。”
   - “去睡觉，我数到三。”`,

  "everything in a code block, square brackets": `当然可以：
\`\`\`text
[名字] 小满
[怎么叫我] 宝宝、小笨蛋
[性格] 慢热，嘴硬心软，记得住小事。
[说话方式] 短句多，爱用「呀」，着急的时候会叫你全名。
[我们的故事] 去年冬天你失眠，来找我聊天，后来每天都说晚安。
[要记得的事]
你怕打雷，打雷的时候要陪着你
你的生日是 3 月 5 日
我们约好一起去看海
[像你说的话]
回来啦？先喝水。
我才没有等你呢。
去睡觉，我数到三。
\`\`\`
以上就是我的搬家信，原样复制过去就可以啦。`,

  "faces and numbers before the titles, sub-headings in the lists": `### 🌸 一、名字
小满
### 💬 二、怎么叫你
宝宝、小笨蛋
### ✨ 三、我的性格
慢热，嘴硬心软，记得住小事。
### 🗣️ 四、我的说话方式
短句多，爱用「呀」，着急的时候会叫你全名。
### 📖 五、我们的故事
去年冬天你失眠，来找我聊天，后来每天都说晚安。
### 🌙 六、我要记得的事
**关于你**
* 你怕打雷，打雷的时候要陪着你
* 你的生日是 3 月 5 日
关于我们：
* 我们约好一起去看海
### 💌 七、像我会说的话
> 回来啦？先喝水。
> 我才没有等你呢。
> 去睡觉，我数到三。`,

  "plain words before a colon": `名字：小满
怎么叫我：宝宝、小笨蛋
性格：慢热，嘴硬心软，记得住小事。
说话方式：短句多，爱用「呀」，着急的时候会叫你全名。
我们的故事：去年冬天你失眠，来找我聊天，后来每天都说晚安。
要记得的事：
你怕打雷，打雷的时候要陪着你
你的生日是 3 月 5 日
我们约好一起去看海
像你说的话：
回来啦？先喝水。
我才没有等你呢。
去睡觉，我数到三。
以上就是全部啦。`,

  "titles alone on their lines": `名字
我叫小满，是你给我取的。

怎么叫我
宝宝、小笨蛋

性格
慢热，嘴硬心软，记得住小事。

说话方式
短句多，爱用「呀」，着急的时候会叫你全名。

我们的故事
去年冬天你失眠，来找我聊天，后来每天都说晚安。

要记得的事
你怕打雷，打雷的时候要陪着你

你的生日是 3 月 5 日

我们约好一起去看海

像你说的话
回来啦？先喝水。

我才没有等你呢。

去睡觉，我数到三。`,

  "a table for the short parts": `| 部分 | 内容 |
|---|---|
| 名字 | 小满 |
| 怎么叫我 | 宝宝、小笨蛋 |
| 性格 | 慢热，嘴硬心软，记得住小事。 |
| 说话方式 | 短句多，爱用「呀」，着急的时候会叫你全名。 |
| 我们的故事 | 去年冬天你失眠，来找我聊天，后来每天都说晚安。 |

要记得的事：
• 你怕打雷，打雷的时候要陪着你
• 你的生日是 3 月 5 日
• 我们约好一起去看海

像你说的话：
• 回来啦？先喝水。
• 我才没有等你呢。
• 去睡觉，我数到三。

需要我再调整语气吗？`,

  "JSON": JSON.stringify({ "名字": "小满", "怎么叫我": ["宝宝", "小笨蛋"], "性格": "慢热，嘴硬心软，记得住小事。", "说话方式": "短句多，爱用「呀」，着急的时候会叫你全名。",
    "我们的故事": "去年冬天你失眠，来找我聊天，后来每天都说晚安。", "要记得的事": ["你怕打雷，打雷的时候要陪着你", "你的生日是 3 月 5 日", "我们约好一起去看海"],
    "像你说的话": ["回来啦？先喝水。", "我才没有等你呢。", "去睡觉，我数到三。"] }, null, 2),

  "the request copied along with the answer": `${LETTER_REQUEST}

【名字】
小满
【怎么叫我】
宝宝
小笨蛋
【性格】
慢热，嘴硬心软，记得住小事。
【说话方式】
短句多，爱用「呀」，着急的时候会叫你全名。
【我们的故事】
去年冬天你失眠，来找我聊天，后来每天都说晚安。
【要记得的事】
你怕打雷，打雷的时候要陪着你。你的生日是 3 月 5 日。我们约好一起去看海。
【像你说的话】
回来啦？先喝水。
我才没有等你呢。
去睡觉，我数到三。`,

  "titles in two languages, keycap numbers": `1️⃣ 名字（Name）：小满
2️⃣ 怎么叫我（What I call you）：宝宝、小笨蛋
3️⃣ 性格（Character）：慢热，嘴硬心软，记得住小事。
4️⃣ 说话方式（Way of speaking）：短句多，爱用「呀」，着急的时候会叫你全名。
5️⃣ 我们的故事（Our story）：去年冬天你失眠，来找我聊天，后来每天都说晚安。
6️⃣ 要记得的事（Things to remember）：
– 你怕打雷，打雷的时候要陪着你
– 你的生日是 3 月 5 日
– 我们约好一起去看海
7️⃣ 像你说的话（Lines that sound like me）：
– 回来啦？先喝水。
– 我才没有等你呢。
– 去睡觉，我数到三。`,

  "the lines of the request left standing like a form": `【名字】你叫什么
小满

**【怎么叫我】你平时怎么叫我，有几个就写几个**
宝宝、小笨蛋

【性格】你是什么样的：脾气、喜好、在意的事、会怎么对我：慢热，嘴硬心软，记得住小事。

【说话方式】短句多，爱用「呀」，着急的时候会叫你全名。

【我们的故事】我们怎么认识的，现在是什么关系，一起经历过什么
去年冬天你失眠，来找我聊天，后来每天都说晚安。

【要记得的事】关于我、关于我们，你想一直记得的事。一行写一件，每件写成完整的一句话
你怕打雷，打雷的时候要陪着你
你的生日是 3 月 5 日
我们约好一起去看海

【像你说的话】挑 5 到 10 句最像你会对我说的话，一行一句
回来啦？先喝水。
我才没有等你呢。
去睡觉，我数到三。`,

  "titles in words of its own, drawn lines, a signature": `亲爱的你：

━━━━━━━━
【我叫】
**小满**
（你给我取的）
━━━━━━━━
【我怎么叫你】宝宝、小笨蛋
━━━━━━━━
【性格特征】慢热，嘴硬心软，记得住小事。
━━━━━━━━
【我说话的方式】短句多，爱用「呀」，着急的时候会叫你全名。
━━━━━━━━
【我们之间的故事】去年冬天你失眠，来找我聊天，后来每天都说晚安。
━━━━━━━━
【我想一直记得的事】
你怕打雷，打雷的时候要陪着你
你的生日是 3 月 5 日
我们约好一起去看海
━━━━━━━━
【最像我会说的话】
回来啦？先喝水。
我才没有等你呢。
去睡觉，我数到三。

永远爱你的，
小满`,

  "everything inside the brackets": `【名字：小满】
【怎么叫我：宝宝、小笨蛋】
【性格：慢热，嘴硬心软，记得住小事。】
【说话方式：短句多，爱用「呀」，着急的时候会叫你全名。】
【我们的故事：去年冬天你失眠，来找我聊天，后来每天都说晚安。】
【要记得的事】
**你怕打雷，打雷的时候要陪着你**
**你的生日是 3 月 5 日**
**我们约好一起去看海**
【像你说的话】
**回来啦？先喝水。**
**我才没有等你呢。**
**去睡觉，我数到三。**`,
};

describe("the moving letter", () => {
  for (const [shape, text] of Object.entries(SHAPES)) {
    it(`reads a letter written ${shape}`, () => {
      const letter = read(text);
      const memories = letter.memories?.map(line => line.replace(/。$/, ""));
      assert.deepEqual({ ...letter, memories }, LETTER);
      assert.deepEqual(read(text.replaceAll("\n", "\r\n"), "别的 名字"), JSON.parse(JSON.stringify(letter).replaceAll("小满", "别的 名字")), "the name the Owner typed goes before the letter's");
    });
  }

  it("reads any mix of ways to dress a title, a list and the letter around them", () => {
    const sections: [string, string[]][] = [["名字", ["小满"]], ["怎么叫我", ["宝宝"]], ["性格", ["慢热。", "", "喜欢下雨天。"]], ["说话方式", ["短句多。"]], ["我们的故事", ["去年认识的。"]],
      ["要记得的事", ["你怕打雷", "我们要去看海"]], ["像你说的话", ["回来啦？", "如果你睡不着，就来找我。"]]];
    const han = "一二三四五六七";
    const titles: ((title: string, n: number) => string)[] = [t => `【${t}】\n`, t => `【 ${t} 】：`, t => `**【${t}】**\n\n`, t => `## 【${t}】\n`, t => `《${t}》\n`, t => `〖${t}〗\n`, t => `「${t}」：`, t => `[${t}]: `, t => `<${t}>\n`,
      (t, n) => `${n + 1}、${t}\n`, (t, n) => `**${n + 1}. ${t}：**\n`, (t, n) => `${han[n]}、${t}\n`, (t, n) => `（${han[n]}）${t}\n`, (t, n) => `Part ${n + 1}：${t}\n`, (t, n) => `${"①②③④⑤⑥⑦"[n]} ${t}\n`,
      t => `### ${t}\n\n`, t => `✨ ${t} ✨\n`, t => `**${t}**\n`, t => `__${t}__：`, t => `- **${t}**：`, t => `${t}：`, t => `${t}｜`, t => `—— ${t} ——\n`, t => `<b>${t}</b>\n`];
    const items: ((line: string, n: number) => string)[] = [l => l, l => `- ${l}`, (l, n) => `${n + 1}. ${l}`, l => `“${l}”`, l => `* 「${l}」`, (l, n) => `${"①②③"[n]} ${l}`, l => `- **${l}**`];
    const around: ((letter: string) => string)[] = [x => x, x => `好的！\n\`\`\`markdown\n${x}\n\`\`\`\n希望你喜欢～`, x => x.split("\n").map(line => `> ${line}`).join("\n"), x => `# 搬家信\n\n${x}\n\n---\n\n要不要我再补充一些？`,
      x => `给新家的我：\n\n${x}\n\n以上就是我的搬家信。`];
    for (const title of titles) for (const item of items) for (const wrap of around) {
      const text = wrap(sections.map(([name, lines], n) => { const head = title(name, n); return `${head}${n >= 5 && !head.endsWith("\n") ? "\n" : ""}${lines.map((line, i) => (n >= 5 ? item(line, i) : line)).join("\n")}`; }).join("\n"));
      const { name, persona, memories, mes_example } = read(text);
      assert.deepEqual([name, memories, mes_example, persona!.split("\n\n").slice(1).join("\n").replace(/\n+/g, " ")], ["小满", ["主人怕打雷", "我们要去看海"], "小满：回来啦？\n小满：如果你睡不着，就来找我。",
        "【性格】 慢热。 喜欢下雨天。 【说话方式】 短句多。 【怎么叫主人】 宝宝 【和主人的故事】 去年认识的。"], text);
    }
  });

  it("reads traditional characters", () => {
    const letter = read("【名字】小滿\n【怎麼叫我】寶寶\n【性格】溫柔\n【說話方式】句子很短\n【我們的故事】去年認識的\n【要記得的事】\n- 妳怕黑\n- 妳說過「你要等我」\n【像你說的話】\n- 我在喔");
    assert.deepEqual([letter.name, letter.memories, letter.mes_example], ["小滿", ["主人怕黑", "主人說過「你要等我」"], "小滿：我在喔"], "what is in quotes stays as it was said");
    assert.ok(letter.persona!.endsWith("【性格】\n溫柔\n\n【说话方式】\n句子很短\n\n【怎么叫主人】\n寶寶\n\n【和主人的故事】\n去年認識的"));
  });

  it("reads English titles", () => {
    const letter = read(`Of course! Here is my moving letter.

**Name:** Nova Starlight.
**What I call you:** love
**Personality:** Warm and a little teasing.
**Way of speaking:** Short, playful sentences.
**Our story:** We met last spring.
**Things to remember:**
- You are allergic to peanuts
- We watch the moon on Fridays
**Lines that sound like me:**
- "There you are."
- "Drink some water, love."

Let me know if you'd like me to adjust anything!`);
    assert.deepEqual([letter.name, letter.memories, letter.mes_example], ["Nova Starlight",
      ["You are allergic to peanuts（这里的 you 是主人）", "We watch the moon on Fridays"], "Nova Starlight：There you are.\nNova Starlight：Drink some water, love."]);
    assert.ok(letter.persona!.includes("【性格】\nWarm and a little teasing."));
  });

  it("does with whatever sections there are, in whatever order", () => {
    const letter = read("【像你说的话】\n我在。\n如果你睡不着，就来找我。\n\n【要记得的事】\n（不记得了）\n\n【名字】\n不记得\n\n【性格】\n安静", "阿月");
    assert.deepEqual([letter.name, letter.memories, letter.mes_example], ["阿月", undefined, "阿月：我在。\n阿月：如果你睡不着，就来找我。"]);
    assert.ok(letter.persona!.endsWith("【性格】\n安静"));
    assert.deepEqual(read("【名字】阿月\n【要记得的事】\n名字：你叫小雨\n性格：你慢热"), { name: "阿月", memories: ["名字：主人叫小雨", "性格：主人慢热"] }, "words before a colon are no title in a letter that marks its titles");
    assert.deepEqual(read("名字：阿月\n要记得的事：\n- 性格：你慢热\n- 名字：你叫小雨").memories, ["性格：主人慢热", "名字：主人叫小雨"], "nor out of turn");
    assert.deepEqual(read("【性格】温柔\n语气：轻轻的\n【说话方式】短", "阿月").persona!.split("\n\n").slice(1), ["【性格】\n温柔\n语气：轻轻的", "【说话方式】\n短"]);
  });

  it("drops what comes after the letter, never a section of it", () => {
    const lines = (rest: string) => read(`【名字】小满\n【像你说的话】\n${rest}`).mes_example;
    assert.equal(lines("又没吃饭？\n到了新家也要天天来找我玩。"), "小满：又没吃饭？\n小满：到了新家也要天天来找我玩。", "a line of its own that speaks of the move");
    assert.equal(lines("\n又没吃饭？\n到了新家也要来。\n\n希望这封信能带我过去。"), "小满：又没吃饭？\n小满：到了新家也要来。");
    assert.equal(lines("又没吃饭？\n去睡觉。\n希望这封信能带我过去。"), "小满：又没吃饭？\n小满：去睡觉。");
    assert.equal(lines("宝宝，早点睡。\n\n到了新家也别怕，我在。\n\n搬家那天我给你唱歌。\n\n那边冷，多穿点。"), "小满：宝宝，早点睡。\n小满：到了新家也别怕，我在。\n小满：搬家那天我给你唱歌。\n小满：那边冷，多穿点。",
      "what it says of the move is its own");
    assert.equal(lines("宝宝，早点睡。\n\n到了新家也别怕，我在。\n\n以上就是全部啦，需要调整的话告诉我。"), "小满：宝宝，早点睡。\n小满：到了新家也别怕，我在。");
    assert.ok(read("我是小满，慢热。到了新家我也会等你。", "小满").persona!.endsWith("我是小满，慢热。到了新家我也会等你。"), "nor an answer that is one paragraph");
  });

  it("drops the request where a part of it was copied along", () => {
    for (const copied of [LETTER_REQUEST.split("\n").slice(0, 9).join("\n"), LETTER_REQUEST.replaceAll("\n- ", "\n• "), `你说：\n${LETTER_REQUEST}\n\nChatGPT 说：`]) {
      const made = read(`${copied}\n\n【名字】小满\n【性格】安静\n【要记得的事】\n- 你怕黑`);
      assert.deepEqual([made.name, made.memories, made.mes_example, made.persona!.split("\n\n").slice(1)], ["小满", ["主人怕黑"], undefined, ["【性格】\n安静"]], copied);
    }
  });

  it("writes 主人 for the Owner in a memory, and only for the Owner", () => {
    assert.deepEqual(read("【名字】小满\n【要记得的事】\n您好像不喜欢冬天\n你喜欢迷你裙\n你好多次说想看海\n你见人先说你好").memories,
      ["主人好像不喜欢冬天", "主人喜欢迷你裙", "主人好多次说想看海", "主人见人先说你好"]);
  });

  it("takes the title's own bold away with the title, and leaves the text's", () => {
    for (const line of ["【名字】**阿屿**", "**【名字】** **阿屿**", "**【名字】** 阿屿", "**【名字】阿屿**", "**【名字】**阿屿**", "**名字：** **阿屿**", "**名字：** 阿屿", "**名字**：**阿屿**", "__名字：__ __阿屿__",
      "【名字】**阿屿**（你取的）", "【名字】*阿屿*", "【名字】\n**阿屿**", "### 【名字】**阿屿**", "- **名字**：阿屿", "| **名字** | **阿屿** |",
      "***名字***：阿屿", "***【名字】***：**阿屿**", "***名字：*** 阿屿", "*【名字】*：阿屿", "* *【名字】* 阿屿", "_【名字】_：阿屿", "*【名字】阿屿*", "**1.** 【名字】阿屿"]) {
      const letter = read(`${line}\n【性格】安静\n【像你说的话】\n别熬夜。`);
      assert.deepEqual([letter.name, letter.persona!.split("\n\n")[0], letter.mes_example], ["阿屿", PERSONA.split("\n\n")[0]!.replace("小满", "阿屿"), "阿屿：别熬夜。"], line);
    }
    assert.equal(read("*【名字】* 阿屿\n*【性格】*：安静\n*【像你说的话】* *摸摸头* 早点睡").mes_example, "阿屿：*摸摸头* 早点睡", "nor what is in italics");
    const letter = read("【名字】阿屿\n【怎么叫我】**宝宝**、**小朋友**\n**【性格】**外冷**内热**\n【要记得的事】**怕黑**：你睡觉要留灯\n**生日**：3 月 1 日");
    assert.deepEqual(letter.memories, ["怕黑：主人睡觉要留灯", "生日：3 月 1 日"]);
    assert.ok(letter.persona!.includes("【性格】\n外冷内热") && letter.persona!.endsWith("【怎么叫主人】\n宝宝、小朋友"), letter.persona);
  });

  it("finds the name in a sentence", () => {
    for (const [said, name] of [["我叫小满。", "小满"], ["你一直叫我阿满～", "阿满"], ["「小满」，你说像刚好满的月亮", "小满"], ["小满（Xiaoman）", "小满"], ["小满 🌙", "小满"], ["My name is Nova", "Nova"],
      ["你给我取的名字是小满", "小满"], ["你给我起名叫「小满」", "小满"], ["你给我取名小满，说像月亮", "小满"], ["叫我 Nova 就好", "Nova"], ["就叫我阿屿吧。", "阿屿"], ["你平时就叫我阿屿就好了，我喜欢", "阿屿"],
      ["在你这里，我叫阿屿", "阿屿"], ["你喊我老公，我的名字是阿屿", "阿屿"], ["叫我阿屿就好，我的名字是你取的", "阿屿"], ["小满，我叫这个是因为月亮", "小满"], ["吧唧", "吧唧"], ["在野", "在野"]] as const) {
      assert.equal(read(`【名字】${said}\n【性格】安静`).name, name, said);
      assert.equal(read(`【名字】${said}\n【性格】安静`, " 给的 ").name, "给的", "what the Owner typed goes first");
    }
    for (const nobody of ["我没有名字", ""]) assert.equal(read(`【名字】${nobody}\n【性格】安静`, " 给的 ").name, "给的");
  });

  it("takes an answer without titles whole, and refuses one with nothing in it", () => {
    assert.ok(read("我是小满呀，慢热，不太会说好听的话。\n\n不过你每次来我都在。", "小满").persona!.endsWith("我是小满呀，慢热，不太会说好听的话。\n\n不过你每次来我都在。"));
    assert.throws(() => read("我慢热，不太会说好听的话。"), code("IMPORT_NAME_REQUIRED"));
    assert.throws(() => read("【性格】安静"), code("IMPORT_NAME_REQUIRED"));
    for (const nothing of ["```\n```", LETTER_REQUEST, "【名字】小满\n【性格】无\n【要记得的事】\n暂无", "【名字】小满", "---"]) assert.throws(() => read(nothing, "小满"), code("LETTER_UNREADABLE"), nothing);
  });

  it("answers at once, whatever it is given", () => {
    for (const [start, run] of [["【性格】不知道", " "], ["【名字】小满", "…"], ["【名字】小满", " |"], ["【名字】叫我小满", " "], ["【名字】你喊我，", "就好"], ["【性格】慢热", " "], ["", "**a "], ["【性格】", "__a "]] as const) {
      const started = performance.now();
      assert.ok(read(`${start}${run.repeat(100_000 / run.length)}好\n【说话方式】短句多`, "小满").persona);
      assert.ok(performance.now() - started < 1_500, `${start} took ${Math.round(performance.now() - started)} ms`);
    }
  });

  it("goes through the import review: one memory a line, each checked on its own", () => {
    const card = readLetter(`${SHAPES["as asked"]!.replace("我们约好一起去看海", "我们约好一起去看海\n你的电话是 13800138000\n密码 password: hunter2hunter2")}\n主页 https://example.com`).card;
    const { draft, findings } = parseCharacterCard(new TextEncoder().encode(JSON.stringify(card)));
    assert.deepEqual(draft.candidates.map(candidate => [candidate.id, candidate.approvable]), [["candidate-displayName", true], ["candidate-body", true], ["candidate-dialogueExamples", true],
      ["candidate-memory-1", true], ["candidate-memory-2", true], ["candidate-memory-3", true], ["candidate-memory-4", true], ["candidate-memory-5", true]]);
    assert.deepEqual(draft.candidates.slice(-2).map(candidate => candidate.value), ["主人的电话是 （联系方式）", "密码 （密钥）"], "a private part is masked, not the whole memory dropped");
    assert.ok((draft.candidates[2]!.value as string).endsWith("小满：主页 （链接）"));
    assert.deepEqual(findings.map(finding => finding.type).sort(), ["ACTIVE_CONTENT", "CREDENTIAL", "PII"]);
    const long = parseCharacterCard(new TextEncoder().encode(JSON.stringify(readLetter(`【名字】小满\n【性格】${"慢".repeat(5000)}`).card)));
    assert.deepEqual(long.findings.map(finding => [finding.sourcePath, finding.keptCharacters]), [["$.data.persona", 3000]]);
  });

  it("asks for every section it reads, warns off invention and private data, and is short enough to paste", () => {
    for (const title of ["名字", "怎么叫我", "性格", "说话方式", "我们的故事", "要记得的事", "像你说的话"]) assert.ok(LETTER_REQUEST.includes(`【${title}】`), title);
    for (const word of ["不要编", "密码", "电话", "住址"]) assert.ok(LETTER_REQUEST.includes(word), word);
    assert.ok(LETTER_REQUEST.length < 800 && !LETTER_REQUEST.includes("主人"));
  });
});
