import assert from "node:assert/strict";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import {
  AI_CHAT_BODY_BYTES, AiExportError, JsonObjectSplitter, aiChatInput, aiExportMessage, readAiExport, readConversation, searchConversations,
  type AiConversation, type ExportFile,
} from "../src/onboarding/ai-export.ts";

// Every export here is made up for the test.
function file(name: string, content: Uint8Array | string): ExportFile & { reads: number } {
  const bytes = typeof content === "string" ? strToU8(content) : content;
  return { name, size: bytes.length, reads: 0, async read(offset, length) {
    this.reads += length;
    return bytes.slice(offset, offset + length);
  } };
}
const problem = (name: AiExportError["problem"]) => (error: unknown) => error instanceof AiExportError && error.problem === name;

type Node = { id: string; parent: string | null; children: string[]; message: unknown };
let at = 1_760_000_000;
function node(id: string, parent: string | null, role?: string, parts?: unknown[], extra: Record<string, unknown> = {}): Node {
  return { id, parent, children: [], message: role ? {
    id, author: { role }, create_time: at++, recipient: "all", metadata: {},
    content: { content_type: "text", parts }, ...extra,
  } : null };
}
function chatGpt(nodes: Node[], current: string | undefined = nodes.at(-1)!.id, title = "睡前聊天") {
  const mapping = Object.fromEntries(nodes.map(item => [item.id, item]));
  for (const item of nodes) if (item.parent) mapping[item.parent].children.push(item.id);
  return { title, create_time: at, update_time: at, conversation_id: `c-${title}`, current_node: current, mapping };
}

test("ChatGPT: only the branch on screen, without system, tool, hidden and picture-only messages", () => {
  const conversation = readConversation(chatGpt([
    node("root", null),
    node("system", "root", "system", [""], { metadata: { is_visually_hidden_from_conversation: true } }),
    node("about", "system", "user", ["我的资料"], { content: { content_type: "user_editable_context", user_profile: "x" } }),
    node("q1", "about", "user", ["今天好累"]),
    node("old", "q1", "assistant", ["第一次的回答"]),
    node("a1", "q1", "assistant", ["先坐下，", { content_type: "image_asset_pointer", asset_pointer: "file-service://x" }, "喝口水。"],
      { content: { content_type: "multimodal_text", parts: ["先坐下，", { content_type: "image_asset_pointer" }, "喝口水。"] } }),
    node("photo", "a1", "user", [], { content: { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer" }] } }),
    node("voice", "photo", "user", [], { content: { content_type: "multimodal_text", parts: [
      { content_type: "audio_transcription", text: "我到家了", direction: "in" }, { content_type: "real_time_user_audio_video_asset_pointer" }] } }),
    node("think", "voice", "assistant", ["想一想"], { content: { content_type: "thoughts", thoughts: [] } }),
    node("inner", "think", "assistant", ["自言自语"], { channel: "analysis" }),
    node("call", "inner", "assistant", ["search()"], { recipient: "web" }),
    node("tool", "call", "tool", ["结果"]),
    node("hidden", "tool", "assistant", ["看不见"], { metadata: { is_visually_hidden_from_conversation: true } }),
    node("a2", "hidden", "assistant", ["欢迎回来\ue200cite\ue202turn0search0\ue201。\ud83c"]),
  ]))!;
  assert.deepEqual(conversation.messages.map(({ role, text }) => [role, text]), [
    ["USER", "今天好累"], ["ASSISTANT", "先坐下，\n喝口水。"], ["USER", "我到家了"], ["ASSISTANT", "欢迎回来。"],
  ]);
  assert.equal(conversation.source, "CHATGPT");
  assert.equal(conversation.total, 4);
  assert.equal(conversation.from, conversation.messages[0].at);
  assert.equal(conversation.to, conversation.messages[3].at);
  assert.ok(conversation.to! > 1e12, "milliseconds");
});

test("ChatGPT: a missing current node follows the newest leaf, and a loop in the tree ends", () => {
  const raw = chatGpt([node("root", null), node("q", "root", "user", ["问"]), node("a", "q", "assistant", ["旧"]), node("b", "q", "assistant", ["新"])], "gone");
  assert.deepEqual(readConversation(raw)!.messages.map(item => item.text), ["问", "新"]);
  raw.mapping.root.parent = "b";
  raw.current_node = "b";
  assert.equal(readConversation(raw)!.total, 2);
});

test("Claude: text blocks over the placeholder text, older exports with text only", () => {
  const message = (sender: string, text: string, content?: unknown[]) => ({ uuid: "m", sender, text, content, created_at: "2026-03-01T08:00:00.000000Z" });
  const conversation = readConversation({ uuid: "u1", name: "  ", chat_messages: [
    message("human", "你在吗"),
    message("assistant", "This block is not supported on your current device yet.\n在的", [
      { type: "thinking", thinking: "他好像不开心" }, { type: "tool_use", name: "x", input: {} }, { type: "text", text: "在的" }]),
    message("assistant", "This block is not supported on your current device yet.", [{ type: "tool_use", name: "x" }]),
    message("human", "", []),
  ] })!;
  assert.deepEqual(conversation.messages.map(item => [item.role, item.text]), [["USER", "你在吗"], ["ASSISTANT", "在的"]]);
  assert.equal(conversation.source, "CLAUDE");
  assert.equal(conversation.title, "未命名对话");
  assert.equal(conversation.to, Date.UTC(2026, 2, 1, 8));
});

test("what is not a conversation, or has no answer in it, is not one", () => {
  for (const raw of [null, [], { mapping: [] }, { users: [] }, { chat_messages: [] },
    chatGpt([node("q", null, "user", ["没有回答"])])]) assert.equal(readConversation(raw), undefined);
});

test("the splitter finds the same objects wherever the file is cut", () => {
  const items = [{ a: '括号 } ] " 和 \\' }, { b: [{ c: "\\\"" }, "🌙"] }, { d: {} }];
  const bytes = strToU8(` ${JSON.stringify(items, null, 1)} `);
  for (let size = 1; size <= bytes.length; size++) {
    const splitter = new JsonObjectSplitter();
    const found: unknown[] = [];
    for (let i = 0; i < bytes.length; i += size) {
      for (const part of splitter.push(bytes.subarray(i, i + size))) found.push(JSON.parse(new TextDecoder().decode(part)));
    }
    assert.deepEqual(found, items, `pieces of ${size}`);
    assert.equal(splitter.unfinished, false);
  }
  const single = new JsonObjectSplitter();
  assert.equal(single.push(strToU8('{"a":[{"b":1}]}')).length, 1);
  const small = new JsonObjectSplitter(12);
  assert.equal(small.push(strToU8('[{"a":"' + "x".repeat(50) + '"},{"b":1}]')).length, 1);
  assert.equal(small.skipped, 1);
});

const claude = (id: string, day: number, texts: string[]) => ({ uuid: id, name: id, chat_messages: texts.map((text, index) => ({
  sender: index % 2 ? "assistant" : "human", text, content: [{ type: "text", text }], created_at: new Date(Date.UTC(2026, 0, day, 0, index)).toISOString() })) });

test("a zip gives the conversations of all its parts, newest first, without reading its pictures", async () => {
  const picture = new Uint8Array(3_000_000).map((_, index) => index * 7919);
  const zip = file("export.zip", zipSync({
    "photo.png": [picture, { level: 0 }],
    "export/conversations-001.json": strToU8(JSON.stringify([claude("later", 9, ["早", "早安"])])),
    "export/conversations-000.json": [strToU8(JSON.stringify([claude("first", 1, ["嗨", "你好"])])), { level: 0 }],
    "shared_conversations.json": strToU8(JSON.stringify([claude("shared", 20, ["别人", "看过的"])])),
    "user.json": strToU8("{}"),
  }));
  const { conversations, skipped } = await readAiExport([zip]);
  assert.deepEqual(conversations.map(item => item.id), ["later", "first"]);
  assert.equal(skipped, 0);
  assert.ok(zip.reads < 200_000, `read ${zip.reads} bytes`);
});

test("an export in several files is one list, and the longer copy of a conversation stays", async () => {
  const { conversations } = await readAiExport([
    file("batch-0000.zip", zipSync({ "conversations.json": strToU8(JSON.stringify([claude("a", 1, ["嗨", "你好", "再见", "晚安"])])) })),
    file("batch-0001.zip", zipSync({ "conversations.json": strToU8(JSON.stringify([claude("a", 1, ["嗨", "你好"]), claude("b", 2, ["在？", "在"])])) })),
    file("conversations.json", "\uFEFF" + JSON.stringify([claude("c", 3, ["一", "二"])])),
  ]);
  assert.deepEqual(conversations.map(item => [item.id, item.total]), [["c", 2], ["b", 2], ["a", 4]]);
});

/** A zip of one stored file whose sizes and place are all in Zip64 fields, as some writers do whatever the size. */
function zip64(name: string, content: Uint8Array): Uint8Array {
  const label = strToU8(name), max = 0xffffffff;
  const record = (size: number, ...fields: [at: number, bytes: 2 | 4 | 8, value: number][]) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [at, bytes, value] of fields) {
      if (bytes === 2) view.setUint16(at, value, true);
      else if (bytes === 4) view.setUint32(at, value, true);
      else view.setBigUint64(at, BigInt(value), true);
    }
    return new Uint8Array(view.buffer);
  };
  const { length } = content;
  const local = [record(30, [0, 4, 0x04034b50], [26, 2, label.length], [28, 2, 20]), label, record(20, [0, 2, 1], [2, 2, 16], [4, 8, length], [12, 8, length]), content];
  const start = local.reduce((sum, part) => sum + part.length, 0);
  // Another extra field stands before the one that counts.
  const extra = record(34, [0, 2, 0x5455], [2, 2, 2], [6, 2, 1], [8, 2, 24], [10, 8, length], [18, 8, length], [26, 8, 0]);
  const entry = [record(46, [0, 4, 0x02014b50], [20, 4, max], [24, 4, max], [28, 2, label.length], [30, 2, extra.length], [42, 4, max]), label, extra];
  const size = entry.reduce((sum, part) => sum + part.length, 0);
  return new Uint8Array(Buffer.concat([...local, ...entry,
    record(56, [0, 4, 0x06064b50], [4, 8, 44], [24, 8, 1], [32, 8, 1], [40, 8, size], [48, 8, start]),
    record(20, [0, 4, 0x07064b50], [8, 8, start + size], [16, 4, 1]),
    record(22, [0, 4, 0x06054b50], [8, 2, 0xffff], [10, 2, 0xffff], [12, 4, max], [16, 4, max])]));
}

test("a Zip64 archive is read, and a damaged one is not taken for a large one", async () => {
  const bytes = zip64("conversations.json", strToU8(JSON.stringify([claude("a", 1, ["嗨", "你好"])])));
  assert.deepEqual((await readAiExport([file("export.zip", bytes)])).conversations.map(item => item.id), ["a"]);
  const hurt = bytes.slice();
  hurt[bytes.length - 22 - 20 - 56] = 0;
  await assert.rejects(readAiExport([file("export.zip", hurt)]), problem("DAMAGED"));
});

test("a date no calendar has is left out and the chat stays", () => {
  for (const time of [1e300, Infinity, -5, 0, null, "soon"]) {
    const conversation = readConversation(chatGpt([node("q", null, "user", ["在吗"], { create_time: time }), node("a", "q", "assistant", ["在"], { create_time: time })]))!;
    assert.deepEqual(conversation.messages, [{ role: "USER", text: "在吗" }, { role: "ASSISTANT", text: "在" }], String(time));
    assert.equal(conversation.to, undefined);
  }
  const old = readConversation({ uuid: "u", chat_messages: [{ sender: "assistant", text: "在", created_at: "1960-01-01T00:00:00Z" }] })!;
  assert.deepEqual(old.messages, [{ role: "ASSISTANT", text: "在" }]);
});

test("wrong, damaged, locked and oversized files each say so", async () => {
  await assert.rejects(readAiExport([file("chat.html", "<html>{}</html>")]), problem("NO_CHATS"));
  await assert.rejects(readAiExport([file("a.zip", zipSync({ "a.txt": strToU8("hi") }))]), problem("NO_CHATS"));
  await assert.rejects(readAiExport([file("user.json", '{"name":"x"}')]), problem("NO_CHATS"));
  await assert.rejects(readAiExport([file("conversations.json", '[{"mapping":')]), problem("DAMAGED"));
  await assert.rejects(readAiExport([file("conversations.json", "[{broken}]")]), problem("DAMAGED"));
  const noise = Array.from({ length: 4000 }, (_, index) => (index * 2654435761 % 2 ** 32).toString(36)).join("");
  const whole = zipSync({ "conversations.json": strToU8(JSON.stringify([claude("a", 1, ["嗨", noise])])) });
  await assert.rejects(readAiExport([file("half.zip", whole.slice(0, whole.length / 2))]), problem("DAMAGED"));
  // The directory at the end is whole, the packed bytes before it are not.
  const hurt = whole.slice();
  hurt.fill(0xff, 200, 6000);
  await assert.rejects(readAiExport([file("hurt.zip", hurt)]), problem("DAMAGED"));
  const locked = whole.slice();
  const directory = locked.findIndex((_, i) => locked[i] === 0x50 && locked[i + 1] === 0x4b && locked[i + 2] === 1 && locked[i + 3] === 2);
  locked[directory + 8] |= 1;
  await assert.rejects(readAiExport([file("locked.zip", locked)]), problem("LOCKED"));
  await assert.rejects(readAiExport([file("big.zip", whole)], { maxBytes: 1000 }), problem("TOO_LARGE"));
  // A zip whose directory understates what is inside.
  const liar = whole.slice();
  new DataView(liar.buffer).setUint32(directory + 24, 10, true);
  await assert.rejects(readAiExport([file("liar.zip", liar)], { maxBytes: 1000 }), problem("TOO_LARGE"));
  assert.match(aiExportMessage(new AiExportError("TOO_LARGE")), /搬家信/);
  assert.match(aiExportMessage(new Error("anything")), /不完整/);
});

test("reading lets the screen draw, reports progress and can be stopped", async () => {
  const many = Array.from({ length: 30_000 }, (_, index) => claude(`c${index}`, 1, ["嗨", "你好呀".repeat(20)]));
  const big = file("conversations.json", JSON.stringify(many));
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const seen: number[] = [];
  const { conversations } = await readAiExport([big], { onProgress: ({ percent }) => seen.push(percent) });
  clearInterval(timer);
  assert.equal(conversations.length, many.length);
  assert.ok(ticks > 2, "timers ran while reading");
  assert.ok(seen.length > 2 && seen.every((value, index) => value <= 99 && value >= (seen[index - 1] ?? 0)));
  await assert.rejects(readAiExport([big], { stopped: () => true }), problem("STOPPED"));
});

const talk = (id: string, to: number, count: number, size: number): AiConversation => readConversation(
  { uuid: id, name: id, chat_messages: Array.from({ length: count }, (_, index) => ({ sender: index % 2 ? "assistant" : "human",
    text: `${id}${index}${"字".repeat(size)}`, created_at: new Date(to - (count - index) * 1000).toISOString() })) })!;

test("the request keeps the newest that fit, oldest first, each conversation in one piece", () => {
  const old = talk("旧", 1_000_000, 10, 5), recent = talk("新", 2_000_000, 10, 5);
  const all = aiChatInput(" 小满 ", [recent, old]);
  assert.equal(all.source, "CLAUDE");
  assert.equal(all.name, "小满");
  assert.deepEqual(all.messages, [...old.messages, ...recent.messages]);
  const some = aiChatInput("小满", [old, recent], recent.bytes + Math.floor(old.bytes / 2));
  assert.deepEqual(some.messages, [...old.messages.slice(-4), ...recent.messages]);
  assert.equal(aiChatInput("小满", [old, { ...recent, source: "CHATGPT" }]).source, "OTHER");
});

test("the whole body stays within 4 MB whatever is picked", () => {
  const input = aiChatInput("名".repeat(200), [talk("甲", 3_000_000, 900, 1000), talk("乙", 2_000_000, 900, 1000), talk("\"\n", 1_000_000, 900, 1000)]);
  const size = Buffer.byteLength(JSON.stringify(input));
  assert.ok(size <= 4_000_000 && size > 3_900_000, String(size));
  assert.equal(input.messages.at(-1)!.text.startsWith("甲899"), true);
  const one = talk("长", 1_000_000, 2000, 1000);
  assert.ok(one.bytes <= AI_CHAT_BODY_BYTES);
  assert.equal(one.total, 2000);
  assert.ok(one.messages.length < 2000);
});

test("search looks into what was said, because titles rarely name the companion", () => {
  const list = [talk("小满", 1, 2, 1), talk("work", 2, 2, 1)];
  assert.deepEqual(searchConversations(list, "小满1").map(item => item.id), ["小满"]);
  assert.deepEqual(searchConversations(list, " WORK ").map(item => item.id), ["work"]);
  assert.equal(searchConversations(list, " ").length, 2);
  // A phone writes the first letter large.
  assert.deepEqual(searchConversations([talk("I play piano (badly)", 1, 2, 1), ...list], "Piano (").length, 1);
});
