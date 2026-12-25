import { test } from "node:test";
import assert from "node:assert/strict";
import type { Chat, ChatMessage, ChatPage } from "../../contracts/chat.ts";
import { FAVORITE_STICKER_BODY } from "../src/chat/chat-content.ts";
import { jumpTo, tryJumpAgain } from "../src/chat/chat-viewport.ts";
import type { MediaRow } from "../src/chat/mediaOutbox.ts";
import { favoriteDeliveries, localDeliveries, readBack, timelineKey, timelineRows } from "../src/chat/screen/timeline.ts";
import type { TextOutboxRow } from "../src/chat/textOutbox.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 4, minute)).toISOString();
const said = (minute: number, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${String(minute).padStart(3, "0")}`, companionId: "c", body: `第 ${minute} 句`, action: null, mentions: [], status: "SENT",
  failure: null, retryable: false, sentAt: at(minute), ...more });
const written = (key: string, minute: number): TextOutboxRow => ({ key, body: key, text: key, mentions: [], createdAt: at(minute), state: "queued" });
const sticker = (key: string, minute: number, path: string): MediaRow => ({ state: "sending", createdAt: at(minute), request: { kind: "favorite", key,
  body: FAVORITE_STICKER_BODY, text: "", mentions: [], sentAt: at(minute), images: [{ input: { path, width: 9, height: 9 }, previewUri: "file:///x", contentType: "image/png" }] } });
const never = () => false;

test("还没发出去的按写的时间排进记录里；服务器已经有的那条不再多显示一份", () => {
  const messages = [said(9), said(5), said(1)];
  const rows = [written("early", 3), written("late", 10), written("m005", 5), written("lost answer", 9)];
  const local = localDeliveries(messages, rows, [], row => row.key === "lost answer");
  assert.deepEqual([...local.keys()], ["early", "late"]);
  assert.deepEqual(timelineRows(messages, [], local).map(row => row.id), ["late", "m009", "m005", "early", "m001"]);
});

test("收藏表情从发出去到确认，一直是同一行，不闪也不变成两份", () => {
  const path = "chat/one.png", media = [sticker("key", 9, path)];
  const sending = timelineRows([said(1)], favoriteDeliveries(media), localDeliveries([said(1)], [], media, never));
  assert.deepEqual(sending.map(timelineKey), [path, "m001"]);
  const confirmed = said(9, { companionId: null, body: FAVORITE_STICKER_BODY, images: [{ path, width: 9, height: 9, seen: true }] });
  const both = timelineRows([confirmed, said(1)], favoriteDeliveries(media), new Map());
  assert.deepEqual(both.map(timelineKey), [path, "m001"]);
  assert.equal(both[0]!.id, confirmed.id);
});

test("用户连着做的几个动作只留最后一个，家机的动作都留着", () => {
  const act = (minute: number, companionId: string | null) => said(minute, { companionId, action: "WAVE", body: null });
  const rows = timelineRows([act(6, null), act(5, null), act(4, "c"), act(3, "c"), act(2, null), said(1)], [], new Map());
  assert.deepEqual(rows.map(row => row.id), ["m006", "m004", "m003", "m002", "m001"]);
});

/** A server with `count` messages, one a minute, that gives them `size` at a time. */
function server(count: number, chat: Partial<Chat> = {}, size = 10) {
  const all = Array.from({ length: count }, (_, index) => said(count - index)), asked: (string | undefined)[] = [];
  const read = async (cursor?: string): Promise<ChatPage> => {
    asked.push(cursor);
    const from = cursor ? all.findIndex(item => item.id === cursor) + 1 : 0, items = all.slice(from, from + size);
    return { chat: { id: "chat", unreadCount: 0, readUpTo: all[0]!.id, ...chat } as Chat, items, nextCursor: from + size < count ? items.at(-1)!.id : null };
  };
  return { all, asked, read };
}
const wanted = () => true;

test("打开时一直往前读到第一句没看过的为止，都看过就只读一页", async () => {
  const seen = server(60);
  assert.equal((await readBack(await seen.read(), seen.read, { repeated: false, wanted }))!.items.length, 10);
  assert.equal(seen.asked.length, 1);
  const behind = server(60, { unreadCount: 25, readUpTo: "m035" });
  const found = (await readBack(await behind.read(), behind.read, { repeated: false, wanted }))!;
  assert.equal(found.firstUnread, "m036");
  assert.deepEqual([found.items.length, found.cursor, behind.asked.length], [30, "m031", 3]);
});

test("隔了很久再读：接到手上最新的那句为止，中间不留空", async () => {
  const { read, asked } = server(60);
  const found = (await readBack(await read(), read, { repeated: true, since: said(32), wanted }))!;
  assert.deepEqual(found.items.map(item => item.id).slice(-3), ["m033", "m032", "m031"]);
  assert.deepEqual([asked.length, found.firstUnread], [3, undefined]);
  const nothingNew = server(60);
  await readBack(await nothingNew.read(), nothingNew.read, { repeated: true, since: said(60), wanted });
  assert.equal(nothingNew.asked.length, 1);
});

test("点开查找的结果：读到那一句为止，查找时读过的几句接着用", async () => {
  const { read, all } = server(60);
  const target = all.find(item => item.id === "m022")!;
  const near = (await readBack(await read(), read, { repeated: false, wanted, selection: { id: target.id, target, items: [target], nextCursor: "m022" } }))!;
  assert.ok(near.items.some(item => item.id === "m022"));
  assert.deepEqual([near.items.length, near.cursor], [40, "m021"]);
  // The search has read further back than the page: its own cursor goes on from there.
  const older = all.filter(item => item.id <= "m030" && item.id >= "m011");
  const far = (await readBack(await read(), read, { repeated: false, wanted, selection: { id: "m015", items: older, nextCursor: "m011" } }))!;
  assert.deepEqual([far.items.at(-1)!.id, far.cursor], ["m011", "m011"]);
  assert.equal(new Set(far.items.map(item => item.id)).size, far.items.length);
});

test("没人等了就停；服务器给回同一个位置时不会一直读下去", async () => {
  const { read, asked } = server(60, { unreadCount: 60, readUpTo: null });
  assert.equal(await readBack(await read(), read, { repeated: false, wanted: () => asked.length < 3 }), undefined);
  assert.equal(asked.length, 3);
  const page: ChatPage = { chat: { id: "chat", unreadCount: 99, readUpTo: null } as Chat, items: [said(9)], nextCursor: "again" };
  let reads = 0;
  const stuck = (await readBack(page, async () => { reads++; return page; }, { repeated: false, wanted }))!;
  assert.deepEqual([reads, stuck.cursor], [1, null]);
});

test("翻到很远的一句：只要还在往前就接着翻，连着五次没有进展才放弃", () => {
  const far = jumpTo("m001", "search");
  for (let measured = 10; measured < 500; measured += 10) assert.equal(tryJumpAgain(far, measured), true);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => tryJumpAgain(far, 490)), [true, true, true, true, false]);
  assert.equal(far.attempts, 53);
});
