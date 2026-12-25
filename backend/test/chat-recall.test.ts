import assert from "node:assert/strict";
import { it } from "node:test";
import { handleChatRequest } from "../src/http/routes.ts";
import { storageDropPictures } from "../src/chat/pictures.ts";
import type { ChatClaim, ChatPort } from "../src/chat/port.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { agentMessages, replyPrompt } from "../src/chat/prompt.ts";
import type { ChatReplies } from "../src/chat/replies.ts";
import type { AuthenticatedOwnerSession } from "../src/http/types.ts";
import type { MvpHttpRequest } from "../src/base/http.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import { PostgresPersistenceError, type SqlExecutor } from "../src/persistence/postgres/types.ts";

const companion = "00000000-0000-0000-0000-0000000002a1";
const chatId = "00000000-0000-0000-0000-00000000c001";
const messageId = "00000000-0000-0000-0000-00000000d001";
const picture = "chat/00000000-0000-0000-0000-00000000a001.jpg";
const avatar = "avatar/00000000-0000-0000-0000-00000000a003.webp";
const recalledMessage = { id: messageId, companionId: null, body: null, status: "RECALLED", images: [], share: null, audio: null };
const request = (path: string, method = "POST"): MvpHttpRequest => ({ method, url: `/v0/${path}`, headers: {} });
const kicked: string[] = [];
const replies = { kick: (id: string) => { kicked.push(id); } } as unknown as ChatReplies;

it("routes a recall: the message as recalled, the pictures' files deleted with the Owner's sign-in, 409 NOT_RECALLABLE", async () => {
  const calls: unknown[][] = [];
  let answer: unknown = { message: recalledMessage, droppedImages: [picture], typing: [], recording: [], replying: false };
  let refuse: Error | undefined;
  const port = { recall: async (...args: unknown[]) => { if (refuse) throw refuse; calls.push(args); return answer; }, trashPictures: async () => 1 } as unknown as ChatPort;
  const dropped: string[][] = [];
  let storageDown = false;
  const session: AuthenticatedOwnerSession = { ownerId: "00000000-0000-0000-0000-0000000001a1", owner: {} as OwnerApiPort, chat: port,
    dropPictures: async paths => { if (storageDown) throw new Error("down"); dropped.push([...paths]); } };
  const recall = (path = `chats/${chatId}/messages/${messageId.toUpperCase()}/recall`, method = "POST", as = session) =>
    handleChatRequest(request(path, method), as, "trace", replies);

  const done = await recall();
  assert.deepEqual([done!.status, done!.body], [200, { message: recalledMessage, typing: [], recording: [], replying: false }],
    "the paths of the pictures are the server's business, not the app's");
  assert.deepEqual(calls, [[chatId, messageId]]);
  assert.deepEqual(dropped, [[picture]]);
  storageDown = true;
  assert.equal((await recall())!.status, 200, "Storage not answering does not undo the recall");
  answer = { message: recalledMessage, droppedImages: [], typing: [], replying: false };
  storageDown = false;
  await recall();
  assert.equal(dropped.length, 1, "no pictures, no Storage call");
  const { dropPictures: _, ...devSession } = session;
  answer = { message: recalledMessage, droppedImages: [picture], typing: [], replying: false };
  assert.equal((await recall(undefined, undefined, devSession))!.status, 200, "the dev host has no Storage");
  answer = { message: recalledMessage, typing: [], replying: false };
  assert.equal((await recall())!.status, 200);
  assert.deepEqual(kicked, [], "nothing is waiting to be written");
  answer = { message: recalledMessage, droppedImages: [], typing: [], replying: true };
  await recall();
  assert.deepEqual(kicked, [chatId], "a reply that also answers what was said before it is written at once, not when the app next asks");

  refuse = new PostgresPersistenceError("INVALID_STATE", "message cannot be recalled");
  const late = await recall();
  assert.deepEqual([late!.status, late!.body], [409, { code: "NOT_RECALLABLE" }]);
  refuse = new PostgresPersistenceError("NOT_FOUND", "message not found");
  await assert.rejects(recall(), (error: PostgresPersistenceError) => error.code === "NOT_FOUND", "someone else's or a Companion's message: 404");
  refuse = undefined;
  await assert.rejects(recall(`chats/${chatId}/messages/nope/recall`), (error: PostgresPersistenceError) => error.code === "INVALID_INPUT");
  await assert.rejects(recall(`chats/${chatId}/messages/${messageId}/recall`, "GET"), (error: PostgresPersistenceError) => error.code === "NOT_FOUND");
  await assert.rejects(recall(`chats/${chatId}/messages/${messageId}/recall/x`), (error: PostgresPersistenceError) => error.code === "NOT_FOUND");
});

it("calls chat_recall in the Postgres adapter", async () => {
  const seen: [string, readonly unknown[]][] = [];
  const executor: SqlExecutor = { query: async (sql, values) => { seen.push([sql, values]); return { rows: [{ payload: { ok: true } }] } as never; } };
  assert.deepEqual(await new PostgresChatAdapter(executor).recall(chatId, messageId), { ok: true });
  assert.deepEqual(seen, [["select public.chat_recall($1,$2) as payload", [chatId, messageId]]]);
});

it("deletes the Owner's chat pictures from Storage in one request, only real chat and avatar paths", async () => {
  const sent: [string, RequestInit][] = [];
  let status = 200;
  const send = (async (url: URL, init: RequestInit) => { sent.push([String(url), init]); return new Response("[]", { status }); }) as unknown as typeof fetch;
  const drop = storageDropPictures(new URL("https://project.example"), "pk", "owner-token", send);
  await drop([picture, avatar, "posts/x.jpg", "chat/../secret.jpg"]);
  assert.equal(sent.length, 1);
  const [url, init] = sent[0]!;
  assert.equal(url, "https://project.example/storage/v1/object/media");
  assert.equal(init.method, "DELETE");
  assert.deepEqual(JSON.parse(init.body as string), { prefixes: [picture, avatar] });
  assert.deepEqual(init.headers, { apikey: "pk", authorization: "Bearer owner-token", "content-type": "application/json" });
  await drop(["posts/x.jpg"]);
  assert.equal(sent.length, 1, "nothing to delete: no request");
  status = 500;
  await assert.rejects(drop([picture]), /Storage answered 500/);
});

it("tells the Companion that the Owner recalled a message, without what it said", () => {
  const settings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } as const;
  const line = (body: string, companionId: string | null = null): ChatClaim["history"][number] =>
    ({ companionId, body, action: null, mentions: [], sentAt: "2026-12-10T10:00:00Z" });
  // The database hands a recalled message over in this shape (migration 0121).
  const turn: ChatClaim = {
    chatId, replyId: "reply", claimId: "claim", replyTo: "OWNER", optional: false, direct: true,
    companion: { companionId: companion, displayName: "小光", identity: {}, settings },
    members: [{ companionId: companion, displayName: "小光" }],
    history: [line("在吗"), line("在呀", companion), line("（主人撤回了一条消息）"), line("没事啦")],
  };
  assert.match(replyPrompt(turn, [], {}, new Date("2026-12-10T10:01:00Z")).user, /【主人】（主人撤回了一条消息）\n【主人】没事啦/);
  assert.deepEqual(agentMessages(turn, {}, new Date("2026-12-10T10:01:00Z")).slice(1).map(m => m.content),
    ["[12月10日 周四 18:00] 在吗", "在呀", "（主人撤回了一条消息）", "没事啦"]);
});

it("deletes the pictures' files when a chat or a Companion is deleted", async () => {
  const other = "chat/00000000-0000-0000-0000-00000000a002.png";
  const port = {
    remove: async () => ({ deleted: true, droppedImages: [picture, other] }),
    deleteCompanion: async () => ({ deleted: true, droppedImages: [picture] }),
  } as unknown as ChatPort;
  const dropped: string[][] = [];
  const session: AuthenticatedOwnerSession = { ownerId: "00000000-0000-0000-0000-0000000001a1", owner: {} as OwnerApiPort, chat: port,
    dropPictures: async paths => { dropped.push([...paths]); } };
  const chat = await handleChatRequest(request(`chats/${chatId}`, "DELETE"), session, "trace", replies);
  assert.deepEqual([chat!.status, chat!.body], [200, { deleted: true }], "the app is told what it always was");
  const gone = await handleChatRequest(request(`companions/${companion}`, "DELETE"), session, "trace", replies);
  assert.deepEqual([gone!.status, gone!.body], [200, { deleted: true }]);
  assert.deepEqual(dropped, [[picture, other], [picture]]);
  // A database from before migration 0129 names no files: nothing is asked of Storage.
  const before = { ...session, chat: { remove: async () => ({ deleted: true }) } as unknown as ChatPort };
  assert.deepEqual((await handleChatRequest(request(`chats/${chatId}`, "DELETE"), before, "trace", replies))!.body, { deleted: true });
  assert.equal(dropped.length, 2);
});

it("hands pictures Storage would not delete to the cleaner, says how many, and answers as always", async context => {
  const many = Array.from({ length: 250 }, (_, i) => `chat/00000000-0000-0000-0000-${String(i).padStart(12, "0")}.jpg`);
  const asked: number[] = [], trashed: string[][] = [], logs: string[] = [];
  context.mock.method(console, "error", (line: string) => { logs.push(line); });
  let fails = (_: number) => false, trash = async (paths: readonly string[]) => { trashed.push([...paths]); return paths.length; };
  const port = { remove: async () => ({ deleted: true, droppedImages: many }), trashPictures: (paths: readonly string[]) => trash(paths) } as unknown as ChatPort;
  const session: AuthenticatedOwnerSession = { ownerId: "00000000-0000-0000-0000-0000000001a1", owner: {} as OwnerApiPort, chat: port,
    dropPictures: async paths => { asked.push(paths.length); if (fails(asked.length)) throw new Error("down"); } };
  const remove = async () => (await handleChatRequest(request(`chats/${chatId}`, "DELETE"), session, "trace", replies))!;

  assert.deepEqual([(await remove()).body, asked, trashed, logs], [{ deleted: true }, [100, 100, 50], [], []], "in parts, and nothing left");
  asked.length = 0;
  fails = n => n === 2;
  await remove();
  assert.deepEqual([asked, trashed, logs], [[100, 100, 100, 50], [], []], "a part that failed once is tried once more");
  asked.length = 0;
  fails = n => n > 1;
  const down = await remove();
  assert.deepEqual([down.status, down.body, asked], [200, { deleted: true }, [100, 100, 100]], "failed twice: Storage is down, the rest is not tried");
  assert.deepEqual([trashed, logs], [[many.slice(100)], ['{"event":"pictures_left","count":150,"waiting":150}']], "no name in the log");
  trash = async () => { throw new Error("no database"); };
  assert.equal((await remove()).status, 200);
  assert.equal(logs.at(-1), '{"event":"pictures_left","count":250,"waiting":0}');
});
