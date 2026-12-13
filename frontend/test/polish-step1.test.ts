import test from "node:test";
import assert from "node:assert/strict";
import { SKIN_PRESET_ANCHORS, skinPresetState } from "../src/theme/skinTokens.ts";
import { mergeMixedInboxRows, splitPendingDmRequests } from "../src/messages/mixed-inbox.ts";
import type { Chat, ChatMessage } from "../../contracts/chat.ts";
import type { DmConversation } from "../../contracts/dms.ts";

test("skinPresetState resets dark custom tone back to light preset anchor", () => {
  for (const id of ["default", "glacier", "pearl"] as const) {
    const next = skinPresetState(id, "titanium", 0.92);
    assert.deepEqual(next, {
      hue: SKIN_PRESET_ANCHORS[id].hue,
      tone: SKIN_PRESET_ANCHORS[id].tone,
      enabled: false,
    });
    assert.ok(next.tone < 0.5);
  }
});

test("splitPendingDmRequests isolates unanswered incoming requests", () => {
  const mk = (id: string, state: DmConversation["state"], requestedByMe: boolean): DmConversation => ({
    id,
    state,
    requestedByMe,
    canSend: true,
    unread: 1,
    other: { id: `u-${id}`, displayName: id, handle: id, kind: "HUMAN", bio: "", avatar: null, closed: false },
    lastMessage: null,
    createdAt: "2026-12-13T10:00:00Z",
    updatedAt: "2026-12-13T10:00:00Z",
  });
  const pending = splitPendingDmRequests([
    mk("r1", "REQUEST", false),
    mk("r2", "REQUEST", true),
    mk("a1", "OPEN", false),
  ]);
  assert.deepEqual(pending.map(item => item.id), ["r1"]);
});

test("mergeMixedInboxRows interleaves active DMs with unpinned chats while keeping pinned chats first", () => {
  const msg = (id: string, sentAt: string): ChatMessage => ({
    id,
    body: id,
    sentAt,
  } as unknown as ChatMessage);

  const chats: Chat[] = [
    { id: "c-pinned", title: "置顶家机", direct: true, members: [], typing: [], replying: false, activeAt: "2026-12-13T10:00:00Z", lastMessage: msg("m1", "2026-12-13T10:00:00Z") },
    { id: "c-old", title: "普通家机", direct: true, members: [], typing: [], replying: false, activeAt: "2026-12-13T09:00:00Z", lastMessage: msg("m2", "2026-12-13T09:00:00Z") },
  ];
  const dms: DmConversation[] = [
    {
      id: "dm-new",
      state: "OPEN",
      requestedByMe: false,
      canSend: true,
      unread: 1,
      other: { id: "u1", displayName: "好友A", handle: "a", kind: "HUMAN", bio: "", avatar: null, closed: false },
      lastMessage: { id: "d1", conversationId: "dm-new", senderId: "u1", mine: false, body: "在吗", sentAt: "2026-12-13T11:00:00Z", share: null },
      createdAt: "2026-12-13T11:00:00Z",
      updatedAt: "2026-12-13T11:00:00Z",
    },
    {
      id: "dm-req",
      state: "REQUEST",
      requestedByMe: false,
      canSend: true,
      unread: 1,
      other: { id: "u2", displayName: "陌生人", handle: "b", kind: "HUMAN", bio: "", avatar: null, closed: false },
      lastMessage: { id: "d2", conversationId: "dm-req", senderId: "u2", mine: false, body: "你好", sentAt: "2026-12-13T12:00:00Z", share: null },
      createdAt: "2026-12-13T12:00:00Z",
      updatedAt: "2026-12-13T12:00:00Z",
    },
  ];
  const rows = mergeMixedInboxRows(chats, dms, { "c-pinned": { pinned: true } }, 1);
  assert.deepEqual(
    rows.map(row => row.kind === "support" ? "support" : row.kind === "dm" ? row.dm.id : row.chat.id),
    ["c-pinned", "support", "dm-new", "c-old"],
  );
});
