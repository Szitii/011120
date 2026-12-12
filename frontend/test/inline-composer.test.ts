import assert from "node:assert/strict";
import test from "node:test";
import { inlineToken, replaceComposerRange } from "../src/community/inline-token.ts";

test("topic suggestions replace only the token around the caret", () => {
  const text = "今天#散步旧词，保留后面 😺";
  const token = inlineToken(text, "今天#散步".length);
  assert.deepEqual(token, { marker: "#", query: "散步", start: 2, end: 7 });
  const result = replaceComposerRange(text, token!, "#城市散步", true);
  assert.equal(result.text, "今天 #城市散步，保留后面 😺");
  assert.equal(result.selection.start, "今天 #城市散步".length);
  assert.equal(inlineToken("example@example.test", 20), undefined);
  assert.equal(inlineToken("hello#", 6), undefined);
});

test("mentions preserve trailing text and place the caret after the separating space", () => {
  const text = "在这里 @小 后文";
  const token = inlineToken(text, "在这里 @小".length);
  const result = replaceComposerRange(text, token!, "@小光", true);
  assert.equal(result.text, "在这里 @小光 后文");
  assert.deepEqual(result.selection, { start: "在这里 @小光 ".length, end: "在这里 @小光 ".length });
  assert.equal(inlineToken(result.text, result.selection.end), undefined);
  assert.equal(replaceComposerRange("看这里", { start: 3, end: 3 }, "@").text, "看这里 @");
});
