import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { Chat, ChatMessage, PersonaTemplate } from "../../contracts/chat.ts";
import type { DmConversation } from "../../contracts/dms.ts";
import {
  dmPreferenceKey,
  isConversationHidden,
  parseChatPreferences,
  patchChatPreferences,
  serializeChatPreferences,
  SUPPORT_PREFERENCE_KEY,
} from "../src/messages/chat-preference-model.ts";
import { mergeMixedInboxRows } from "../src/messages/mixed-inbox.ts";
import {
  formatChineseShortDate,
} from "../src/utils/dateFormat.ts";
import {
  buildTemplatePersonaPayload,
  formatCompactSourceTag,
  formatCreationSourceLabel,
  parseCompanionProvenanceMap,
  resolveCompanionProvenance,
  serializeCompanionProvenanceMap,
  provenanceOfImport,
} from "../src/onboarding/companion-provenance.ts";
import { screen } from "./screen-source.ts";

test("DM and support preferences support pinning and local hide with new-message wake-up", () => {
  const dmKey = dmPreferenceKey("dm-1");
  let prefs = patchChatPreferences({}, dmKey, {
    pinned: true,
    muted: true,
    hiddenAt: "2026-12-18T00:00:00.000Z",
  });
  prefs = patchChatPreferences(prefs, SUPPORT_PREFERENCE_KEY, {
    pinned: true,
    hiddenAt: "2026-12-18T00:00:00.000Z",
  });
  const roundTripped = parseChatPreferences(serializeChatPreferences(prefs));
  assert.deepEqual(roundTripped, prefs);

  assert.equal(isConversationHidden(roundTripped[dmKey], "2026-12-18T00:00:00.000Z", 0), true);
  assert.equal(isConversationHidden(roundTripped[dmKey], "2026-12-18T00:00:00.000Z", 1), false);
  assert.equal(isConversationHidden(roundTripped[dmKey], "2026-12-18T00:01:00.000Z", 0), false);
});

test("mergeMixedInboxRows unifies pinned, hidden, and resurfaced DMs and support rows", () => {
  const msg = (id: string, sentAt: string): ChatMessage => ({
    id,
    body: id,
    sentAt,
  } as unknown as ChatMessage);
  const mkDm = (id: string, sentAt: string, unread = 0): DmConversation => ({
    id,
    state: "OPEN",
    requestedByMe: false,
    canSend: true,
    unread,
    other: { id: `u-${id}`, displayName: id, handle: id, kind: "HUMAN", bio: "", avatar: null, closed: false },
    lastMessage: { id: `m-${id}`, conversationId: id, senderId: `u-${id}`, mine: false, body: "hi", sentAt, share: null },
    createdAt: sentAt,
    updatedAt: sentAt,
  });

  const chats: Chat[] = [
    { id: "chat-pinned", title: "置顶家机", direct: true, members: [], typing: [], replying: false, activeAt: "2026-12-18T00:10:00Z", lastMessage: msg("c1", "2026-12-18T00:10:00Z") },
    { id: "chat-plain", title: "普通家机", direct: true, members: [], typing: [], replying: false, activeAt: "2026-12-18T00:05:00Z", lastMessage: msg("c2", "2026-12-18T00:05:00Z") },
  ];
  const dms: DmConversation[] = [
    mkDm("dm-pinned", "2026-12-18T00:20:00Z"),
    mkDm("dm-hidden", "2026-12-18T00:15:00Z", 0),
    mkDm("dm-woken", "2026-12-18T00:25:00Z", 0),
  ];

  const prefs = {
    "chat-pinned": { pinned: true },
    [dmPreferenceKey("dm-pinned")]: { pinned: true },
    [dmPreferenceKey("dm-hidden")]: { hiddenAt: "2026-12-18T00:15:00Z" },
    [dmPreferenceKey("dm-woken")]: { hiddenAt: "2026-12-18T00:20:00Z" },
    [SUPPORT_PREFERENCE_KEY]: { pinned: true },
  };

  const rows = mergeMixedInboxRows(chats, dms, prefs, 2, undefined, { latestAt: "2026-12-18T00:01:00Z", unread: 0 });
  assert.deepEqual(
    rows.map(row => (row.kind === "support" ? "support" : row.kind === "dm" ? row.dm.id : row.chat.id)),
    ["support", "dm-pinned", "chat-pinned", "dm-woken", "chat-plain"],
  );

  const hiddenSupportRows = mergeMixedInboxRows(
    chats,
    dms,
    { [SUPPORT_PREFERENCE_KEY]: { hiddenAt: "2026-12-18T00:10:00Z" } },
    0,
    undefined,
    { latestAt: "2026-12-18T00:01:00Z", unread: 0 },
  );
  assert.equal(hiddenSupportRows.some(row => row.kind === "support"), false);
});

test("companion provenance builds template persona payloads and formats creation labels cleanly", () => {
  const template: PersonaTemplate = {
    id: "tpl-1",
    title: "温柔的倾听者",
    summary: "安静耐心",
    card: {
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: "小满",
        description: "喜欢听{{user}}和主人分享日常。",
        personality: "温和、细心",
        mes_example: "<START>\n{{user}}：好累\n{{char}}：先歇会儿。",
      },
    },
  };

  const payload = buildTemplatePersonaPayload(template, "小火");
  assert.equal(payload.body, "【简介】\n喜欢听用户和用户分享日常。\n\n【性格】\n温和、细心");
  assert.equal(payload.dialogueExamples, "用户：好累\n小火：先歇会儿。");

  const encoded = serializeCompanionProvenanceMap({
    c1: {
      kind: "template",
      createdAt: "2026-12-18T01:40:00Z",
      templateId: template.id,
      templateTitle: template.title,
      templateBody: payload.body,
      templateDialogueExamples: payload.dialogueExamples,
    },
  });
  const decoded = parseCompanionProvenanceMap(encoded);
  assert.equal(formatCreationSourceLabel(decoded.c1), "平台模板「温柔的倾听者」");
  assert.equal(formatCompactSourceTag(decoded.c1), "模板「温柔的倾听者」");
  assert.equal(formatCreationSourceLabel(resolveCompanionProvenance(undefined, { base: "EXTERNAL" })), "外部 HTTPS 服务");
  assert.equal(formatCreationSourceLabel(resolveCompanionProvenance(undefined, { base: "PLATFORM", local: "online" })), "本地 Agent 接入");
  assert.equal(formatCreationSourceLabel(resolveCompanionProvenance(undefined, { base: "PLATFORM" })), "这台手机上没有记录");
});

test("新家机是从哪来的：看走的是哪条路，也看读出来的资料自己怎么说", () => {
  const plain = { parserVersion: "character-card-json/0.4.0" }, record = (review: Parameters<typeof provenanceOfImport>[0], method: string) => provenanceOfImport(review, { method }, "小满");
  assert.equal(record(plain, "card").kind, "card");
  assert.equal(record(plain, "manual").kind, "manual");
  assert.equal(record({ parserVersion: "letter/0.2.0" }, "manual").kind, "letter");
  assert.equal(record({ parserVersion: "ai-chat/0.1.0" }, "manual").kind, "ai-chat");
  // Taken up again another day, nothing says any more which way it was: the import does.
  const log = record({ parserVersion: "chat-log/0.1.0", chatLog: { format: "TELEGRAM_JSON", messages: 40, examples: 2 } }, "manual");
  assert.deepEqual([log.kind, log.chatLogFormatLabel], ["chat-log", "Telegram JSON"]);

  const template = { id: "t1", title: "安静的书虫", summary: "先听完再说", card: { spec: "chara_card_v2", spec_version: "2.0", data: { name: "小满", description: "{{char}}慢热", personality: "", mes_example: "" } } };
  const made = provenanceOfImport(plain, { template: template as never, method: "card" }, "阿满");
  assert.equal(made.kind, "template");
  assert.equal(made.templateBody, "【简介】\n阿满慢热");
  assert.equal("templateDialogueExamples" in made, false);
});

test("forward and share sheets use 用户私信, remove 真人 copy, and format Chinese short dates", () => {
  const forwardSheet = fs.readFileSync(path.resolve("src/chat/ForwardSheet.tsx"), "utf8");
  const shareSheet = fs.readFileSync(path.resolve("src/community/CommunityShareSheet.tsx"), "utf8");
  assert.match(forwardSheet, /用户私信/);
  assert.match(shareSheet, /用户私信/);
  assert.doesNotMatch(forwardSheet, /真人/);

  const now = new Date(2026, 11, 18, 12, 0, 0);
  const sameDay = new Date(2026, 11, 18, 8, 5, 0).toISOString();
  const yesterday = new Date(2026, 11, 17, 21, 30, 0).toISOString();
  const earlierSameYear = new Date(2026, 11, 10, 9, 0, 0).toISOString();
  const lastYear = new Date(2025, 10, 3, 9, 0, 0).toISOString();
  assert.equal(formatChineseShortDate(sameDay, now), "08:05");
  assert.equal(formatChineseShortDate(yesterday, now), "昨天");
  assert.equal(formatChineseShortDate(earlierSameYear, now), "12月10日");
  assert.equal(formatChineseShortDate(lastYear, now), "2025年11月3日");
});

test("auth screen keeps full-width submit wrapper and unified password well", () => {
  const accountGate = screen("src/auth/AccountGate.tsx");
  assert.match(accountGate, /width:\s*"100%",\s*transform:\s*\[\{\s*translateX:\s*btnShakeAnim\s*\}\]/);
  assert.match(accountGate, /<NeumorphicWell borderRadius=\{RADIUS\.cardInner\} style=\{styles\.passwordRow\}>/);
});
