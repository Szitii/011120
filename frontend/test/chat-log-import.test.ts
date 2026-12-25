import assert from "node:assert/strict";
import test from "node:test";
import { ApiProblemError } from "../src/api/errors.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import {
  CHAT_LOG_BYTE_LIMIT,
  CHAT_LOG_CHAR_LIMIT,
  canSubmitChatLog,
  chatLogErrorMessage,
  formatChatLogFormatLabel,
  fromChatLog,
  importReviewDefaults,
  isOversizedChatLog,
  leftBehind,
  pickDefaultChatLogSpeaker,
} from "../src/onboarding/chat-log-import.ts";

test("RealApiAdapter sends chat-log speakers and import requests with Idempotency-Key", async t => {
  const api = new RealApiAdapter({ baseUrl: "https://chatlog.test", bearerToken: "fixture" });
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];

  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(url),
      method: String(init?.method ?? "GET"),
      headers: rawHeaders,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (String(url).endsWith("/v0/chat-logs/speakers")) {
      return Response.json({
        format: "WEFLOW_JSON",
        messages: 120,
        speakers: [
          { id: "wx_me", name: "我", messages: 70, self: true },
          { id: "wx_peer", name: "阿青", messages: 50, self: false },
        ],
      });
    }
    return Response.json({
      id: "imp-1",
      status: "REVIEWABLE",
      statusHistory: ["REVIEWABLE"],
      originalSha256: "abc",
      byteLength: 1024,
      parserVersion: "1",
      policyVersion: "1",
      sourceFormat: "UNKNOWN",
      findings: [],
      chatLog: { format: "WEFLOW_JSON", messages: 50, examples: 12 },
      draft: {
        candidates: [
          { id: "c1", field: "displayName", value: "阿青", sourcePath: "$.name", sourceTrust: "EXTERNAL_UNTRUSTED", approvable: true, blockedByFindingIds: [] },
          { id: "c2", field: "body", value: "说话简短", sourcePath: "$.body", sourceTrust: "EXTERNAL_UNTRUSTED", approvable: true, blockedByFindingIds: [] },
        ],
      },
    }, { status: 201 });
  });

  const speakers = await api.inspectChatLogSpeakers("raw-chat-log");
  assert.equal(speakers.format, "WEFLOW_JSON");
  assert.equal(speakers.speakers.length, 2);

  const review = await api.createChatLogImport(
    { text: "raw-chat-log", speaker: "wx_peer", name: "阿青分身", consent: true },
    "idem-chat-log-1",
  );
  assert.equal(review.id, "imp-1");
  assert.equal(review.chatLog?.examples, 12);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "https://chatlog.test/v0/chat-logs/speakers");
  assert.deepEqual(calls[0].body, { text: "raw-chat-log" });

  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].url, "https://chatlog.test/v0/companion-imports/chat-log");
  assert.equal(calls[1].headers["Idempotency-Key"], "idem-chat-log-1");
  assert.deepEqual(calls[1].body, { text: "raw-chat-log", speaker: "wx_peer", name: "阿青分身", consent: true });
});

test("the letter and the AI chats go to their own routes with an Idempotency-Key", async t => {
  const api = new RealApiAdapter({ baseUrl: "https://chatlog.test", bearerToken: "fixture" });
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push([init?.method, url.replace("https://chatlog.test", ""), (init?.headers as Record<string, string>)["Idempotency-Key"],
      init?.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json({ text: "请写一封搬家信" });
  });
  assert.equal((await api.letterRequest()).text, "请写一封搬家信");
  await api.createLetterImport({ text: "【名字】小满" }, "k1");
  const input = { source: "CLAUDE" as const, name: "小满", messages: [{ role: "ASSISTANT" as const, text: "早", at: 1 }] };
  await api.createAiChatImport(input, "k2");
  assert.deepEqual(calls, [
    ["GET", "/v0/companion-imports/letter-request", undefined, undefined],
    ["POST", "/v0/companion-imports/letter", "k1", { text: "【名字】小满" }],
    ["POST", "/v0/companion-imports/ai-chat", "k2", input],
  ]);
});

test("pickDefaultChatLogSpeaker prefers highest-volume non-self speaker and handles size & error mapping", () => {
  const picked = pickDefaultChatLogSpeaker([
    { id: "me", name: "我", messages: 500, self: true },
    { id: "a", name: "小甲", messages: 40, self: false },
    { id: "b", name: "小乙", messages: 120, self: false },
  ]);
  assert.equal(picked?.id, "b");

  const fallback = pickDefaultChatLogSpeaker([
    { id: "me", name: "我", messages: 500, self: true },
  ]);
  assert.equal(fallback?.id, "me");
  assert.equal(pickDefaultChatLogSpeaker([]), undefined);

  assert.equal(isOversizedChatLog("abc", CHAT_LOG_BYTE_LIMIT + 1), true);
  assert.equal(isOversizedChatLog("a".repeat(CHAT_LOG_CHAR_LIMIT + 1)), true);
  assert.equal(isOversizedChatLog("a".repeat(100), 100), false);

  assert.equal(formatChatLogFormatLabel("WECHATMSG_CSV"), "留痕 CSV");
  assert.match(chatLogErrorMessage(new ApiProblemError(400, "CHAT_LOG_TOO_SHORT", "VALIDATION", "DO_NOT_RETRY", "short"), "limit"), /30 条/);
  assert.match(chatLogErrorMessage(new ApiProblemError(400, "CHAT_LOG_UNREADABLE", "VALIDATION", "DO_NOT_RETRY", "bad"), "limit"), /无法识别/);
  assert.match(chatLogErrorMessage(new ApiProblemError(400, "CHAT_LOG_SPEAKER_UNKNOWN", "VALIDATION", "DO_NOT_RETRY", "who"), "limit"), /说话人/);
  assert.match(chatLogErrorMessage(new ApiProblemError(413, "PAYLOAD_TOO_LARGE", "VALIDATION", "DO_NOT_RETRY", "big"), "limit"), /4\.5 MB/);
});

test("speaker eligibility starts at 30 messages per speaker", () => {
  const peer = { id: "peer", name: "甲", messages: 29, self: false };
  assert.equal(canSubmitChatLog(true, undefined, "阿青"), false);
  assert.equal(canSubmitChatLog(true, peer, "阿青"), false);
  assert.equal(canSubmitChatLog(false, { ...peer, messages: 30 }, "阿青"), false);
  assert.equal(canSubmitChatLog(true, { ...peer, messages: 30 }, " "), false);
  assert.equal(canSubmitChatLog(true, { ...peer, messages: 30 }, "阿青"), true);
  assert.equal(pickDefaultChatLogSpeaker([peer, { ...peer, id: "other" }]), undefined);
  assert.equal(pickDefaultChatLogSpeaker([{ ...peer, messages: 30 }])?.id, peer.id);
});

test("escaped JSON body includes the envelope, speaker and UTF-8 name", () => {
  const fields = { speaker: 'a"b', name: "小甲" };
  for (const extra of [undefined, fields]) {
    const space = CHAT_LOG_BYTE_LIMIT - Buffer.byteLength(JSON.stringify({ text: "", ...extra }));
    const text = "\0".repeat(Math.floor(space / 6)) + "a".repeat(space % 6);
    assert.equal(isOversizedChatLog(text, undefined, extra), false);
    assert.equal(isOversizedChatLog(text + "a", undefined, extra), true);
  }
  assert.equal(isOversizedChatLog('"\\\n'.repeat(800_000)), true);
});

test("chat review detection covers restored reviews without chatLog metadata", () => {
  assert.equal(fromChatLog({ parserVersion: "1", chatLog: { format: "PLAIN_JSON", messages: 30, examples: 1 } }), true);
  assert.equal(fromChatLog({ parserVersion: "chat-log/1" }), true);
  assert.equal(fromChatLog({ parserVersion: "card/1" }), false);
});

test("review notice and defaults agree for direct imports, restored drafts and cards", () => {
  const candidates = ["displayName", "body", "dialogueExamples", "dialogueExamples", "memory"].map((field, i) => ({
    id: String(i), field, value: "示例", sourcePath: "$", sourceTrust: "EXTERNAL_UNTRUSTED" as const,
    approvable: true, blockedByFindingIds: [],
  }));
  const review = { parserVersion: "1", sourceFormat: "UNKNOWN" as const, draft: { candidates: [
    ...candidates, { ...candidates[1], id: "blocked", approvable: false },
    { ...candidates[1], id: "empty", value: null },
  ] } };
  const expected = { confirmExamples: true, selected: ["0", "1"] };
  assert.deepEqual(importReviewDefaults(review, false, "chat-log"), expected);
  assert.deepEqual(importReviewDefaults(review, false, "resume"), expected);
  for (const sourceFormat of ["CHARACTER_CARD_JSON_V2", "LEGACY_CHARACTER_JSON"] as const) {
    assert.deepEqual(importReviewDefaults({ ...review, sourceFormat }, false, "resume"),
      importReviewDefaults(review, false, "card"));
  }
  assert.deepEqual(importReviewDefaults({ ...review, parserVersion: "chat-log/1" }, false, "resume"), expected);
  assert.deepEqual(importReviewDefaults(review, false, "card"), { confirmExamples: false, selected: ["0", "1", "2", "3"] });
  assert.deepEqual(importReviewDefaults(review, true, "chat-log"), { confirmExamples: true, selected: ["0"] });
});

test("a letter's memories start ticked, also in an update, where nothing else but the name is; a card's and an AI chat's wait", () => {
  const review = { parserVersion: "letter/0.1.0", sourceFormat: "CHARACTER_CARD_JSON_V2" as const, draft: { candidates: ["displayName", "body", "dialogueExamples", "memory"].map(field => ({
    id: field, field, value: "一起看过海", sourcePath: "$", sourceTrust: "EXTERNAL_UNTRUSTED" as const, approvable: true, blockedByFindingIds: [],
  })) } };
  const chat = { ...review, parserVersion: "ai-chat/0.1.0" };
  const all = ["displayName", "body", "dialogueExamples", "memory"];
  assert.deepEqual(importReviewDefaults(review, false, "letter"), { confirmExamples: false, selected: all });
  assert.deepEqual(importReviewDefaults(review, false, "resume").selected, all);
  // Memories are only added. A persona part would take the place of the one TA has.
  assert.deepEqual(importReviewDefaults(review, true, "letter").selected, ["displayName", "memory"]);
  assert.deepEqual(importReviewDefaults(review, true, "resume").selected, ["displayName", "memory"]);
  assert.deepEqual(importReviewDefaults({ ...review, parserVersion: "character-card-json/0.4.0" }, true, "card").selected, ["displayName"]);
  assert.deepEqual(importReviewDefaults(chat, false, "ai-chat").selected, all.slice(0, 3));
  assert.deepEqual(importReviewDefaults(chat, false, "resume").selected, all.slice(0, 3));
});

test("a card's world book comes along to a new Companion, and what stays behind is counted", () => {
  const item = (id: string, field: string, approvable = true) => ({ id, field, value: field === "worldEntry" ? { keys: ["豆豆"], body: "店里的猫" } : "示例",
    sourcePath: "$", sourceTrust: "EXTERNAL_UNTRUSTED" as const, approvable, blockedByFindingIds: [] });
  const candidates = [item("name", "displayName"), item("body", "body"), item("m1", "memory"), item("w1", "worldEntry"), item("w2", "worldEntry"), item("w3", "worldEntry", false)];
  const card = { parserVersion: "character-card-json/0.4.0", sourceFormat: "CHARACTER_CARD_JSON_V2" as const, draft: { candidates } };
  for (const source of ["card", "resume"] as const) {
    assert.deepEqual(importReviewDefaults(card, false, source).selected, ["name", "body", "w1", "w2"]);
    assert.deepEqual(importReviewDefaults(card, true, source).selected, ["name"]);
  }
  // The blocked entry says so itself: nobody can tick it.
  assert.equal(leftBehind(candidates, ["name", "body", "w1", "w2"]), 1);
  assert.equal(leftBehind(candidates, ["name"]), 4);
  assert.equal(leftBehind(candidates, ["name", "body", "m1", "w1", "w2"]), 0);
});

test("chunked JSON sizing matches the wire body across emoji and lone surrogates", () => {
  const fields = { speaker: "甲", name: "名字" };
  const prefix = "a".repeat(65535) + "😀" + "\ud800\n\udc00";
  const free = CHAT_LOG_BYTE_LIMIT - Buffer.byteLength(JSON.stringify({ text: prefix, ...fields }));
  const text = prefix + "中".repeat(Math.floor(free / 3)) + "a".repeat(free % 3);
  assert.equal(isOversizedChatLog(text, undefined, fields), false);
  assert.equal(isOversizedChatLog(text + "a", undefined, fields), true);
});
