import test from "node:test";
import assert from "node:assert/strict";
import { parseProfileArchive } from "../src/components/profile-archive.ts";

test("imported public bios yield a short signature, interest tags and complete archive sections", () => {
  const result = parseProfileArchive([
    "【原生平台导出的长期记忆摘要】",
    "【性格特征】安静，喜欢收集旧日历。",
    "搬到新家后常去散步。",
    "## 共同历史",
    "我们在十二月第一次见面。",
    "签名：今天想听雨。昨天读了一本书。",
    "**公开兴趣**：散步、旧书，散步；音乐",
  ].join("\n"));
  assert.equal(result.signature, "今天想听雨。");
  assert.deepEqual(result.interests, ["散步", "旧书", "音乐"]);
  assert.deepEqual(result.sections, [
    { title: "性格特征", body: "安静，喜欢收集旧日历。\n搬到新家后常去散步。" },
    { title: "共同历史", body: "我们在十二月第一次见面。" },
    { title: "签名", body: "今天想听雨。昨天读了一本书。" },
  ]);
});

test("ordinary and empty bios keep the archive faithful while limiting the preview", () => {
  const long = "这是一段很长的简介".repeat(7);
  const result = parseProfileArchive(long);
  assert.equal(result.sections[0].body, long);
  assert.equal(Array.from(result.signature).length, 44);
  assert.ok(result.signature.endsWith("…"));
  assert.deepEqual(parseProfileArchive(undefined), { signature: "", interests: [], sections: [] });
  assert.deepEqual(parseProfileArchive("## 公开兴趣\n- 阅读\n- 园艺").interests, ["阅读", "园艺"]);
});

test("numbered exports keep each heading and use personality for the signature", () => {
  const result = parseProfileArchive([
    "【原生平台导出的长期记忆摘要】",
    "1. 身份背景：虚构角色。",
    "2. 性格特征：喜欢安静。偶尔去散步。",
    "3. 日常习惯与爱好：傍晚读书。",
  ].join("\n"));
  assert.deepEqual(result.sections.map(section => section.title), ["身份背景", "性格特征", "日常习惯与爱好"]);
  assert.equal(result.signature, "喜欢安静。");
});
