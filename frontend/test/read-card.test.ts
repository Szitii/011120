import assert from "node:assert/strict";
import { test } from "node:test";
import { readCardText } from "../src/onboarding/bring/read-card.ts";

const read = (value: unknown, on: Partial<Parameters<typeof readCardText>[1]> = {}) =>
  readCardText(typeof value === "string" ? value : JSON.stringify(value), { typedName: "", currentName: "", recentServer: true, ...on });
const refused = (outcome: ReturnType<typeof read>) => "refused" in outcome ? outcome.refused : assert.fail(JSON.stringify(outcome));

test("粘贴的不是角色卡：残缺的 JSON、普通文字、别的 JSON，各说各的原因", () => {
  assert.match(refused(read("{ 不完整")), /格式不完整/);
  assert.match(refused(read("你好呀")), /PNG 或 JSON 格式/);
  assert.match(refused(read([1, 2])), /包含一位家机资料/);
});

test("没有名字的卡先请人补；填了的名字盖过卡里的", () => {
  const card = { spec: "chara_card_v2", data: { description: "慢热" } };
  assert.deepEqual(read(card), { nameless: true });
  const named = read(card, { typedName: "小满" });
  assert.ok("card" in named);
  assert.equal((named.card.card as { data: { name: string } }).data.name, "小满");
  const over = read({ ...card, data: { name: "旧名", description: "慢热" } }, { typedName: "小满" });
  assert.ok("card" in over && (over.card.card as { data: { name: string } }).data.name === "小满");
  // From a file saved with a byte order mark.
  assert.ok("card" in read(`\uFEFF${JSON.stringify({ name: "小满" })}`));
});

test("单独的世界书只能带给已经在这里的家机，名字用 TA 现在的", () => {
  const book = { entries: { 0: { key: ["海"], content: "去年夏天", disable: false } } };
  assert.match(refused(read(book)), /这是世界书，不是角色卡/);
  const outcome = read(book, { currentName: "小满" });
  assert.ok("card" in outcome);
  assert.equal(outcome.card.book, true);
  assert.equal((outcome.card.card as { data: { name: string } }).data.name, "小满");
});
