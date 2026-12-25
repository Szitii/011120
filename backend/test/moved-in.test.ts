import assert from "node:assert/strict";
import { it } from "node:test";
import { aiCompanionOf } from "../src/companion-import/ai-chat.ts";
import { LETTER_REQUEST, readLetter } from "../src/companion-import/letter.ts";
import type { ChatClaim, DiaryJob } from "../src/chat/port.ts";
import { agentMessages, replyPrompt } from "../src/chat/prompt.ts";
import { diaryPrompt } from "../src/chat/prompt/background.ts";
import app from "../../frontend/app.json" with { type: "json" };

// A Companion that comes from another app brings how it speaks, what it calls the Owner and a past of its
// own. What the platform says around its persona must not take that back.

const DAY = 86_400_000, NOW = new Date("2026-12-23T12:00:00Z");
const chats = (answer: (n: number) => string) => aiCompanionOf({ source: "CHATGPT", name: "阿衍", messages: Array.from({ length: 21 }, (_, n) => [
  { role: "USER" as const, text: n === 4 ? "《海边便利店》我们写到哪了？" : `下班了${n}`, at: NOW.getTime() - (90 - n) * DAY },
  { role: "ASSISTANT" as const, text: n === 4 ? "第七章。主角收到一封没有寄件人的信。" : answer(n), at: NOW.getTime() - (90 - n) * DAY + 5_000 }]).flat() }).card.data;
const letter = readLetter("【名字】阿衍\n【怎么叫我】宝贝、小鹿、小笨蛋\n【性格】慢热，嘴硬心软\n【像你说的话】\n过来，抱抱").card.data;

/** The Companion of a card, on the turn `more` makes of it. `title`: 你的称呼; `name`: what the Owner goes by in the app. */
function turn(card: { persona?: string; mes_example?: string }, more: Partial<ChatClaim> = {}, title: string | null = null, name: string | null = "夜航船"): ChatClaim {
  const companion: ChatClaim["companion"] = { companionId: "a", displayName: "阿衍", identity: { displayName: "阿衍", body: card.persona, dialogueExamples: card.mes_example },
    settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, preferredUserTitle: title, revision: 1 } };
  return { chatId: "c", replyId: "r", claimId: "l", replyTo: "OWNER", optional: false, direct: true, companion, members: [{ companionId: "a", displayName: "阿衍" }], ownerName: title ?? name,
    history: [{ companionId: null, body: "在吗", action: null, mentions: [], sentAt: NOW.toISOString() }], ...more };
}
const firstWord: Partial<ChatClaim> = { replyTo: "SELF", optional: true, reach: { kind: "GREETING" }, history: [] };
const diary = (claim: ChatClaim): string => diaryPrompt({ status: "WRITE", entryId: "e", claimId: "l", companion: claim.companion, ownerName: claim.ownerName, messages: [], posts: [] } as DiaryJob, [], {}, NOW).system;

it("lets a Companion go on calling the Owner what it always did; only the title the Owner set for it holds over that", () => {
  const everywhere = (title: string | null, name: string | null): string[] => [letter, chats(n => `宝贝，辛苦啦${n}`)].flatMap(card => [
    replyPrompt(turn(card, {}, title, name), [], {}, NOW).system, replyPrompt(turn(card, firstWord, title, name), [], {}, NOW).system,
    agentMessages(turn(card, {}, title, name), {}, NOW)[0]!.content, diary(turn(card, {}, title, name))]);
  for (const prompt of everywhere(null, "夜航船")) {
    assert.doesNotMatch(prompt, /你叫主人「夜航船」|希望你叫 TA「夜航船」|用「夜航船」这个称呼/, "a name from the community is nobody's wish to be called so by a partner");
    assert.match(prompt, /怎么叫主人，照你一直以来的叫法|你本来怎么叫 TA，就还怎么叫|用你平时对 TA 的叫法/);
    assert.match(prompt, /(?:从来没有过叫法的，才叫这个名字|没有的话，就用「夜航船」)。/, "and it is there for a Companion that has no name for them yet");
    assert.match(prompt, /「主人」只是标明是谁|^你在 011120 的小家里/, "主人, in every line about them, is not what it calls them");
  }
  for (const prompt of everywhere("阿澈", "夜航船")) {
    assert.match(prompt, /你叫主人「阿澈」（主人自己定的|主人希望你叫 TA「阿澈」|用「阿澈」这个称呼/);
    assert.doesNotMatch(prompt, /夜航船/);
  }
  for (const prompt of everywhere(null, null)) assert.doesNotMatch(prompt, /「」|undefined|null/);
});

it("tells one made from real chats that they happened, and one from a card that its examples are made up", () => {
  const real = replyPrompt(turn(chats(n => `宝贝，辛苦啦${n}`)), [], {}, NOW).system;
  assert.match(real, /「你说话的例子」是你和主人以前真聊过的话，主人提起里面的事，你是记得的。/);
  assert.match(real, /你说话的例子（[^）]*人设里没说是真聊过的，就别把里面的事当成真的发生过）：\n[^]*第七章。主角收到一封没有寄件人的信。/);
  assert.match(real, /除了这些和你记得的事，你以前和主人聊过的没有全部跟过来。/);
  assert.doesNotMatch(replyPrompt(turn(letter), [], {}, NOW).system, /真聊过的话/, "the lines of a letter are what it would say");
  assert.doesNotMatch(chats(() => "长".repeat(3_000)).persona, /undefined/);
});

it("lets the first word be as close as the two of them are, and one that writes a lot write a lot", () => {
  const first = replyPrompt(turn(letter, firstWord), [], {}, NOW).system;
  assert.match(first, /和主人有多亲近，照人设来：本来就熟的，就像熟人一样接上/);
  assert.match(first, /不记得的不要编/);
  assert.doesNotMatch(first, /装熟/);
  const long = replyPrompt(turn(chats(n => `第${n}天。${"今天我想和你慢慢说说海边的事。".repeat(8)}`)), [], {}, NOW);
  assert.match(long.system, /你平时说话就比较长，照这个来/);
  for (const [where, line] of [["system", "- 像用微信聊天"], ["user", "（像微信聊天一样回"]] as const) {
    assert.match(long[where].split("\n").find(text => text.startsWith(line))!, /短句[^]*人设里[^，]*说话就长的，?[^]*照人设/, "wherever short sentences are asked for, the persona comes first");
  }
  assert.match(long.system, /- 分段：[^\n]*[^]*通常 1 条就够，人设里习惯分几段说的照人设。/, "and one that speaks in paragraphs goes on doing so");
});

it("calls the app in the letter by the name it has on the phone", () => {
  assert.ok(LETTER_REQUEST.includes(`一个叫「${app.expo.name}」的 App`));
});
