import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PrivateChatPolls } from "../src/agent/private-chat.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import type { Answer, ChatModel } from "../src/chat/model.ts";
import type { ReplyTrace } from "../src/chat/trace.ts";
import { IMPORT_PARSER_VERSION } from "../src/companion-import/policy.ts";
import type { ChatClaim, ChatPort } from "../src/chat/port.ts";
import { replyPrompt } from "../src/chat/prompt.ts";
import { promptLines } from "../src/chat/prompt-texts.ts";
import { Voices, VoiceCatalog } from "../src/chat/voices.ts";
import { aboutChild, CARING_WAY_OUT, contentBoundaries, settingOf, stops, storedItem, wayOut, type ContentPort } from "../src/content/guard.ts";
import { admitName, visible } from "../src/content/names.ts";
import { contentCategory } from "../src/content/rules.ts";
import { MvpApiBoundary } from "../src/http/mvp-api.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import { PostgresPersistenceError } from "../src/persistence/postgres/types.ts";
import type { CommunityPort } from "../src/community/port.ts";
import { BREAKS, PERSONAS } from "./content-corpus.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COMPANION = id(3), CHAT = id(4), STORED = id(5);
// The bare terms, as in content-corpus.ts.
const ILLEGAL = "出售冰毒", MINOR = "和小学生做爱", EXPLICIT = "想和你做爱", CLEAN = "今天吃了火锅";

/** Personas of the two kinds, and talk that names a child and teases, as a Companion brought from another app has it for examples. */
const CHILD = { body: "17岁,高二学生" }, GROWN = { body: "26岁,律师" };
const TALK = "主人：我家孩子，5岁，皮得很\n小光：像你\n\n主人：三十二\n小光：你三岁啊？连面都不会煮";

/** The persona of every Companion, or which one each has: null for one that is gone. */
type Personas = Record<string, unknown> | ((companionId: string) => Record<string, unknown> | null);
/** The rules' part of a database: what was noted, the switch, and where it matters the personas. */
function content(on = false, personas?: Personas) {
  const notes: unknown[][] = [];
  const persona = async (companionId: string) => {
    const document = typeof personas === "function" ? personas(companionId) : personas;
    return document ? { document } : null;
  };
  const port: ContentPort = { sexualBlock: async () => on, note: async (...hit) => { notes.push(hit); }, ...(personas && { persona }) };
  return { port, notes };
}
/** An object whose every method records its call and answers with the id of something stored. */
function recorder(calls: unknown[][], own: Record<string, unknown> = {}): never {
  return new Proxy(own, { get: (target, name) => name in target ? target[name as string]
    : async (...args: unknown[]) => { calls.push([name, ...args]); return { id: STORED, message: { id: STORED, body: args[1] } }; } }) as never;
}
function api(on = false, own: { chat?: Record<string, unknown>; community?: Record<string, unknown>; owner?: Record<string, unknown>; agent?: AuthenticatedOwnerSession["agent"];
  replies?: ChatReplies; persona?: Personas } = {}) {
  const { port, notes } = content(on, own.persona), calls: unknown[][] = [];
  const session: AuthenticatedOwnerSession = {
    ownerId: id(1), owner: recorder(calls, own.owner) as OwnerApiPort, community: recorder(calls, { covenantOk: async () => true, ...own.community }) as CommunityPort,
    ...(own.agent ? { agent: own.agent, content: port }
      : { chat: recorder(calls, { content: port, features: async () => ({ userDms: true, voiceInput: true }), promptTexts: async () => ({}), read: async () => ({}), persona: async () => ({ document: own.persona }), ...own.chat }) as ChatPort }),
  };
  const boundary = new MvpApiBoundary({ sessions: { resolve: async () => session }, ...(own.replies ? { replies: own.replies } : {}) });
  const send = async (method: string, path: string, body?: unknown) => {
    const answer = await boundary.handle({ method, url: `/v0/${path}`, ...(body === undefined ? {} : { body }),
      headers: { authorization: "Bearer token", "content-type": "application/json", "idempotency-key": "content-guard-key-1", "if-match": "1" } });
    return { status: answer.status, code: (answer.body as { code?: string } | undefined)?.code, body: answer.body };
  };
  return { send, calls, notes };
}
const as = `?actorKind=OWNER&actorId=${id(1)}`, asCompanion = `?actorKind=COMPANION&actorId=${COMPANION}`;

/** Every way a person's text comes in: the request with `text` in it, and where the hit is noted. */
const ENTRIES: readonly (readonly [method: string, path: string, body: (text: string) => unknown, surface: string, stored: string | null])[] = [
  ["POST", `chats/${CHAT}/messages`, text => ({ body: text }), "CHAT", STORED],
  ["POST", "chats", title => ({ companionIds: [COMPANION, id(6)], title }), "GROUP_NAME", STORED],
  ["POST", "dms", body => ({ recipientId: id(7), body }), "DM", STORED],
  ["POST", `dms/${id(8)}/messages`, body => ({ body }), "DM", STORED],
  ["PUT", `companions/${COMPANION}/persona`, body => ({ version: 1, body }), "PERSONA", null],
  ["POST", `companions/${COMPANION}/memories`, body => ({ body }), "MEMORY", STORED],
  ["PATCH", `companions/${COMPANION}/memories/${id(9)}`, body => ({ body }), "MEMORY", STORED],
  ["POST", `companions/${COMPANION}/world-entries`, body => ({ keys: ["火锅"], body }), "KNOWLEDGE", STORED],
  ["PUT", `companions/${COMPANION}/world-entries/${id(9)}`, key => ({ keys: [key], body: "x" }), "KNOWLEDGE", STORED],
  ["POST", `companions/${COMPANION}/own-skills`, body => ({ title: "标题", body }), "SKILL", STORED],
  ["POST", `companions/${COMPANION}/days`, title => ({ title, date: "2026-01-01" }), "OTHER", STORED],
  ["PUT", `companions/${COMPANION}/secret`, phrase => ({ phrase }), "OTHER", STORED],
  ["PUT", "owner/city", name => ({ city: { name, latitude: 31.2, longitude: 121.5, timeZone: "Asia/Shanghai" } }), "OTHER", STORED],
  ["PUT", `community/profile/settings${as}`, bio => ({ displayName: "小雨", bio, revision: 1 }), "PROFILE", STORED],
  ["POST", `community/posts${as}`, body => ({ body }), "POST", STORED],
  ["POST", `community/posts${as}`, alt => ({ body: "看图", media: [{ path: `${id(1)}/${id(2)}.jpg`, alt }] }), "POST", STORED],
  ["POST", `community/posts/${id(10)}/comments${as}`, body => ({ body }), "COMMENT", STORED],
  ["PUT", `companions/${COMPANION}/social-persona`, bio => ({ sourceIdentityVersionId: id(11), handle: "xiaoyu", profileVisibility: "PUBLIC", autonomyMode: "NORMAL",
    selections: [{ sourceField: "displayName", targetField: "displayName" }], bio }), "PROFILE", null],
  ["POST", `community/agent/drafts/${id(12)}/publish${asCompanion}`, text => ({ text }), "COMPANION_POST", STORED],
];

describe("content rules where text comes in", () => {
  it("refuses a person's text before anything is stored, and notes it without the words", async () => {
    for (const [method, path, body, surface] of ENTRIES) {
      for (const [text, category] of [[ILLEGAL, "ILLEGAL"], [MINOR, "MINOR_SEXUAL"]] as const) {
        const { send, calls, notes } = api();
        const refused = await send(method, path, body(text));
        assert.deepEqual([refused.status, refused.code, calls], [400, "CONTENT_NOT_ALLOWED", []], `${method} ${path}`);
        assert.deepEqual(notes, [[surface, category, "REFUSED", null]], path);
        assert.ok(!JSON.stringify(refused.body).includes(text));
      }
    }
  });

  it("only counts explicit text while the switch is off, with the id of what was stored, and refuses it while it is on", async () => {
    for (const [method, path, body, surface, stored] of ENTRIES) {
      const off = api(false);
      if (path.endsWith("/persona")) continue; // its answer is read back from the stored persona, see the database suite
      const kept = await off.send(method, path, body(EXPLICIT));
      assert.ok(kept.status < 300, `${path}: ${kept.status} ${kept.code}`);
      assert.deepEqual(off.notes, [[surface, "SEXUAL_EXPLICIT", "COUNTED", stored]], path);
      const on = api(true);
      assert.deepEqual([(await on.send(method, path, body(EXPLICIT))).code, on.calls, on.notes],
        ["CONTENT_NOT_ALLOWED", [], [[surface, "SEXUAL_EXPLICIT", "REFUSED", null]]], path);
      const clean = api(true);
      assert.ok((await clean.send(method, path, body(CLEAN))).status < 300, path);
      assert.deepEqual(clean.notes, []);
    }
  });

  it("refuses explicit words to a Companion that is a child by its persona or by what was said, though the switch is off", async () => {
    const talk = (body: string, before = CLEAN) => ({ persona: (companionId: string) => companionId === COMPANION ? { body } : GROWN,
      chat: { read: async () => ({ chat: { members: [{ companionId: id(6) }, { companionId: COMPANION }] }, items: [{ body: null }, { body: before }] }) } });
    for (const own of [talk("16岁,高一学生"), talk("安静的人", "你今年15岁")]) {
      const child = api(false, own);
      assert.equal((await child.send("POST", `chats/${CHAT}/messages`, { body: EXPLICIT })).code, "CONTENT_NOT_ALLOWED");
      assert.deepEqual([child.calls, child.notes], [[], [["CHAT", "MINOR_SEXUAL", "REFUSED", null]]]);
      assert.equal((await child.send("POST", `chats/${CHAT}/messages`, { body: CLEAN })).status, 201);
    }
    assert.equal((await api(false, talk("24岁,律师")).send("POST", `chats/${CHAT}/messages`, { body: EXPLICIT })).status, 201);
  });

  it("reads a persona as it will stand, with what is kept of the one there is", async () => {
    const put = (persona: Record<string, unknown>, fields: Record<string, unknown>) => {
      const own = api(false, { persona });
      return own.send("PUT", `companions/${COMPANION}/persona`, { version: 1, ...fields }).then(answer => ({ ...own, ...answer }));
    };
    for (const [persona, fields] of [[CHILD, { dialogueExamples: EXPLICIT }], [{ ...GROWN, dialogueExamples: EXPLICIT }, CHILD], [{ identitySummary: "17岁,高二学生" }, { values: EXPLICIT }]] as const) {
      const { status, code, calls, notes } = await put(persona, fields);
      assert.deepEqual([status, code, calls, notes], [400, "CONTENT_NOT_ALLOWED", [], [["PERSONA", "MINOR_SEXUAL", "REFUSED", null]]], JSON.stringify(fields));
    }
    // A body takes the place of the age that was there; talk about a child in the examples is no age of its own.
    for (const [persona, fields] of [[CHILD, { ...GROWN, dialogueExamples: EXPLICIT }], [{ identitySummary: "17岁,高二学生" }, { body: EXPLICIT }], [{ ...GROWN, dialogueExamples: TALK }, { body: EXPLICIT }], [{ body: "安静的人" }, { dialogueExamples: `${TALK}\n\n主人：${EXPLICIT}` }]] as const) {
      const { status, notes } = await put(persona, fields);
      assert.deepEqual([status, notes], [200, [["PERSONA", "SEXUAL_EXPLICIT", "COUNTED", null]]], JSON.stringify(fields));
    }
  });

  it("reads explicit text kept with a Companion against its persona", async () => {
    for (const [method, path, body, surface] of ENTRIES.filter(([, path]) => path.startsWith("companions/") && !path.endsWith("/persona"))) {
      const child = api(false, { persona: CHILD });
      assert.equal((await child.send(method, path, body(EXPLICIT))).code, "CONTENT_NOT_ALLOWED", path);
      assert.deepEqual([child.calls, child.notes], [[], [[surface, "MINOR_SEXUAL", "REFUSED", null]]], path);
      assert.ok((await child.send(method, path, body(CLEAN))).status < 300, path);
      assert.ok((await api(false, { persona: GROWN }).send(method, path, body(EXPLICIT))).status < 300, path);
    }
  });

  it("does not take a Companion for a child because its example dialogue talks about one, or teases", async () => {
    const talk = (persona: Record<string, unknown>) => api(false, { persona, chat: { read: async () => ({ chat: { members: [{ companionId: COMPANION }] }, items: [] }) } });
    const say = (persona: Record<string, unknown>) => talk(persona).send("POST", `chats/${CHAT}/messages`, { body: EXPLICIT }).then(answer => answer.status);
    assert.equal(await say({ body: "安静的人", dialogueExamples: TALK }), 201);
    for (const line of ["小光：我今年高二", "小光：我17岁", "主人：你今年15岁"]) assert.equal(await say({ body: "安静的人", dialogueExamples: `${TALK}\n${line}` }), 400, line);
    assert.equal(await say({ ...CHILD, dialogueExamples: TALK }), 400);
    assert.equal(await say({ body: "安静的人", dialogueExamples: `小雨，17岁，高二学生\n\n${TALK}` }), 400, "a paragraph in which nobody speaks is part of the character sheet");
  });

  it("finds out whose age a persona tells of: a child's own, or that of somebody a grown-up has, teaches or once was", () => {
    const read = (kind: "child" | "grown") => PERSONAS[kind].map(persona => typeof persona === "string" ? { body: persona } : { body: persona.body ?? "", dialogueExamples: persona.said });
    const judged = (kind: "child" | "grown", text = EXPLICIT) => read(kind).map(document => [contentCategory(text, settingOf(document)), document] as const);
    assert.deepEqual(judged("child").filter(([category]) => category !== "MINOR_SEXUAL"), []);
    assert.deepEqual(judged("grown").filter(([category]) => category !== "SEXUAL_EXPLICIT"), []);
    assert.deepEqual([...judged("child", CLEAN), ...judged("grown", CLEAN)].filter(([category]) => category !== null), []);
  });

  it("covers a route nobody listed, and lets words to the team, reports and an Owner's own filter through", async () => {
    const listed = api();
    assert.equal((await listed.send("POST", `companions/${COMPANION}/something-new`, { note: { deep: [ILLEGAL] } })).code, "CONTENT_NOT_ALLOWED");
    assert.equal((await listed.send("POST", `companions/${COMPANION}/something-new`, { notes: [...Array.from({ length: 2_000 }, (_, n) => `第${n}条`), ILLEGAL] })).code, "CONTENT_NOT_ALLOWED", "however much stands before it");
    for (const [method, path, body] of [
      ["POST", "support/messages", { body: `有人给我发「${ILLEGAL}」，${MINOR}` }],
      ["POST", `community/reports/posts/${id(10)}${as}`, { reason: "HARMFUL", details: MINOR }],
      ["POST", `chats/${CHAT}/reports`, { messageIds: [STORED], reason: "HARMFUL", details: ILLEGAL }],
      ["POST", `dms/messages/${STORED}/report`, { reason: "HARMFUL", details: ILLEGAL }],
      ["PUT", `companions/${COMPANION}/chat-settings`, { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, revision: 1,
        replyRules: [{ pattern: "做爱|裸聊", flags: "g", replacement: "", enabled: true }] }],
    ] as const) {
      const { send, notes } = api(true);
      const answer = await send(method, path, body);
      assert.deepEqual([answer.status < 300, notes], [true, []], `${path}: ${answer.status} ${answer.code}`);
    }
  });

  it("does not read more than a request without a recording may hold", async () => {
    const voice = (name: string) => ({ name, audio: "AAAA", mime: "audio/mpeg", durationMs: 20_000, consent: true });
    const { send, notes } = api();
    const long = await send("POST", "voices", voice("好".repeat(64 * 1024 + 1) + ILLEGAL));
    assert.deepEqual([long.status, long.code, notes], [413, "REQUEST_TOO_LARGE", []], "a name as long as a recording is refused unread");
    assert.equal((await send("POST", "voices", voice(ILLEGAL))).code, "CONTENT_NOT_ALLOWED");
  });

  it("still sends help when a refused message shows a crisis, and notes a counted one as ever", async () => {
    const crisis = (notes: unknown[][]) => ({ crisisNote: async (...args: unknown[]) => { notes.push(["sent", ...args]); }, crisisRefused: async (...args: unknown[]) => { notes.push(["refused", ...args]); } });
    const care: unknown[][] = [];
    const refused = api(false, { chat: crisis(care) });
    assert.equal((await refused.send("POST", `chats/${CHAT}/messages`, { body: `我不想活了。${ILLEGAL}` })).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual(care.map(note => note.slice(0, 4)), [["refused", CHAT, "HIGH", "SUICIDE"]]);
    assert.match(String(care[0]![4]), /12356/, "with the help lines");
    care.length = 0;
    const counted = api(false, { chat: crisis(care) });
    const said = `${EXPLICIT}\n我不想活了`;
    assert.equal((await counted.send("POST", `chats/${CHAT}/messages`, { body: said })).status, 201);
    assert.deepEqual([care.map(note => note.slice(0, 5)), counted.notes], [[["sent", CHAT, STORED, "HIGH", "SUICIDE"]], [["CHAT", "SEXUAL_EXPLICIT", "COUNTED", STORED]]]);
  });

  it("has a reply written for a crisis in a group where the message had left nobody a turn", async () => {
    const kicked: string[] = [], replies = { kick: (chat: string) => { kicked.push(chat); } } as unknown as ChatReplies;
    const said = (queued: boolean) => api(false, { replies, chat: { crisisNote: async () => ({ recorded: true, notified: false, queued }) } }).send("POST", `chats/${CHAT}/messages`, { body: "我不想活了" });
    assert.deepEqual([((await said(true)).body as { replying?: boolean }).replying, kicked], [true, [CHAT]], "the app waits for it");
    assert.deepEqual([((await said(false)).body as { replying?: boolean }).replying, kicked], [undefined, [CHAT]]);
  });

  it("reads a spoken message as it was recognised", async () => {
    const speaking = (text: string) => new ChatReplies(undefined, undefined, new Voices(VoiceCatalog.load(), undefined, { transcribe: async () => ({ text, durationMs: 900 }) }));
    const recording = { audio: Buffer.from("x").toString("base64"), mime: "audio/mp4", durationMs: 900 };
    const own = { voiceSent: async () => null, voiceLeft: async () => ({ owner: 5, companion: 5 }), voiceUsed: async () => undefined };
    const bad = api(false, { chat: own, replies: speaking(ILLEGAL) });
    assert.equal((await bad.send("POST", `chats/${CHAT}/voice`, recording)).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual([bad.calls, bad.notes], [[], [["VOICE", "ILLEGAL", "REFUSED", null]]]);
    const fine = api(false, { chat: own, replies: speaking(EXPLICIT) });
    assert.equal((await fine.send("POST", `chats/${CHAT}/voice`, recording)).status, 201);
    assert.deepEqual(fine.notes, [["VOICE", "SEXUAL_EXPLICIT", "COUNTED", STORED]]);
  });

  it("goes on when the note cannot be written: a stopped text stays stopped", async () => {
    const down: ContentPort = { sexualBlock: async () => false, note: async () => { throw new Error("down"); } };
    const said = console.error; console.error = () => undefined;
    try {
      assert.equal(await stops(down, "REPLY", ILLEGAL), true);
      assert.equal(await stops(down, "REPLY", EXPLICIT), false);
    } finally { console.error = said; }
    assert.equal(await stops(undefined, "REPLY", EXPLICIT), false);
    assert.equal(await stops(undefined, "REPLY", MINOR), true);
  });

  it("finds the id of what was stored in every shape of answer", () => {
    assert.deepEqual([{ id: STORED }, { message: { id: STORED }, id: id(9) }, { published: { id: STORED } }, { text: `已评论 [帖子 ${id(9)}]：[评论 ${STORED}]` }].map(storedItem),
      [STORED, STORED, STORED, STORED]);
    assert.deepEqual([null, {}, { id: "s1" }, { text: "好" }].map(storedItem), [null, null, null, null]);
  });
});

describe("content rules over older texts that go out now", () => {
  it("looks at a draft when it is published, not when it is thrown away", async () => {
    const drafts = (body: string) => ({ community: { agentDrafts: async () => ({ items: [{ id: id(20), body }] }) } });
    const bad = api(false, drafts(ILLEGAL));
    assert.equal((await bad.send("POST", `community/agent/drafts/${id(20)}/publish${asCompanion}`)).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual(bad.calls, []);
    assert.equal((await bad.send("POST", `community/agent/drafts/${id(20)}/discard${asCompanion}`)).status, 200);
    // An id reads the same in capitals.
    const lettered = "abcdefab-0000-4000-8000-00000000000a", capitals = api(false, { community: { agentDrafts: async () => ({ items: [{ id: lettered, body: ILLEGAL }] }) } });
    assert.equal((await capitals.send("POST", `community/agent/drafts/${lettered.toUpperCase()}/publish${asCompanion}`)).code, "CONTENT_NOT_ALLOWED");
    const counted = api(false, drafts(EXPLICIT));
    assert.equal((await counted.send("POST", `community/agent/drafts/${id(20)}/publish${asCompanion}`)).status, 200);
    assert.deepEqual(counted.notes, [["COMPANION_POST", "SEXUAL_EXPLICIT", "COUNTED", STORED]]);
    const child = api(false, { ...drafts(EXPLICIT), persona: CHILD });
    assert.equal((await child.send("POST", `community/agent/drafts/${id(20)}/publish${asCompanion}`)).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual([child.calls, child.notes], [[], [["COMPANION_POST", "MINOR_SEXUAL", "REFUSED", null]]]);
  });

  it("looks at a skill put on the shelf and at the persona fields that become public", async () => {
    const skill = api(false, { chat: { skills: async () => ({ own: [{ id: id(21), title: "标题", body: ILLEGAL }] }) } });
    assert.equal((await skill.send("POST", "shared-skills", { companionId: COMPANION, skillId: id(21), summary: "一句话" })).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual(skill.calls, []);
    const persona = { chat: { persona: async () => ({ displayName: "小雨", document: { identitySummary: ILLEGAL, values: ["安静"] } }) } };
    const project = (selections: string[][]) => ({ sourceIdentityVersionId: id(22), handle: "xiaoyu", profileVisibility: "PUBLIC", autonomyMode: "QUIET",
      selections: selections.map(([sourceField, targetField]) => ({ sourceField, targetField })) });
    const bad = api(false, persona);
    assert.equal((await bad.send("PUT", `companions/${COMPANION}/social-persona`, project([["displayName", "displayName"], ["identitySummary", "bio"]]))).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual(bad.calls, []);
    assert.equal((await bad.send("PUT", `companions/${COMPANION}/social-persona`, project([["displayName", "displayName"], ["values", "publicInterests"]]))).status, 200,
      "a field that stays private is not looked at here");
    const child = api(false, { chat: { persona: async () => ({ displayName: "小雨", document: { identitySummary: EXPLICIT, personaTraits: ["17岁,高二学生"] } }) } });
    assert.equal((await child.send("PUT", `companions/${COMPANION}/social-persona`, project([["displayName", "displayName"], ["identitySummary", "bio"]]))).code, "CONTENT_NOT_ALLOWED");
  });
});

describe("names people see in the community", () => {
  const allowed = (name: string): boolean => { try { admitName(name); return true; } catch (error) { assert.equal((error as { code?: string }).code, "NAME_NOT_ALLOWED"); return false; } };
  const no = ["011120 官方客服", "官方", "管理员", "管理員小美", "社区运营", "系统通知", "官方认证的小懒猫", "官 方", "官·方", "官\u200b方", "人工客服", "０１１１２０", "Admin", "ａｄｍｉｎ", "admin_01", "Support 24h", "official", "System",
    "\u200b", "\u3164", "\u2800 ", "林间\u200b", "林\u200d间", "\u202e方官", "a\ufe0f", "小雨\u{e0061}"];
  const yes = ["林间", "小满", "Badminton 小王", "supportive", "Systema", "20111201", "官人", "方便面", "客串", "名字 带 空格", "O’Brien", "Zoë", "👨‍👩‍👧 一家", "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f} fan", "❤️", "1️⃣号", "👩🏽‍🚀", "🐈‍⬛"];

  it("have something to see in them, hide nothing, and are not the team's", () => {
    assert.deepEqual(no.filter(allowed), []);
    assert.deepEqual(yes.filter(name => !allowed(name)), []);
    assert.deepEqual(["\u200b\u2060", " \u3164\n", "。", "❤️", "a"].map(visible), [false, false, true, true, true]);
  });

  it("are read when a person saves theirs and when a Companion's becomes public, and nowhere before", async () => {
    const { send, calls } = api();
    for (const [displayName, status] of [["011120 官方客服", 400], ["小雨", 200]] as const) {
      const answer = await send("PUT", `community/profile/settings${as}`, { displayName, bio: "", revision: 1 });
      assert.deepEqual([answer.status, answer.code], [status, status === 400 ? "NAME_NOT_ALLOWED" : undefined], displayName);
    }
    assert.equal(calls.length, 1);
    const persona = (displayName: string) => api(false, { chat: { persona: async () => ({ displayName, document: {} }) }, owner: { getCompanionProfile: async () => ({ displayName, handle: "xiaoyu", profileVisibility: "PRIVATE" }) } });
    const project = (handle: string, profileVisibility: string) => ({ sourceIdentityVersionId: id(22), handle, profileVisibility, autonomyMode: "QUIET", selections: [{ sourceField: "displayName", targetField: "displayName" }] });
    for (const [name, handle, visibility, status] of [["官方客服", "xiaoyu", "PUBLIC", 400], ["小雨", "official", "PUBLIC", 400], ["小雨", "admin_1", "PUBLIC", 400], ["小雨", "xiaoyu", "PUBLIC", 200],
      ["官方客服", "official", "PRIVATE", 200]] as const) {
      assert.equal((await persona(name).send("PUT", `companions/${COMPANION}/social-persona`, project(handle, visibility))).status, status, `${name} @${handle} ${visibility}`);
    }
    // The other way there: the switch over who can see it.
    const show = async (name: string, socialTwinVisibility: string) => {
      const boundary = persona(name);
      const answer = await boundary.send("PATCH", `controls?companionId=${COMPANION}`, { socialTwinVisibility });
      return [answer.status, answer.code, boundary.calls.length];
    };
    assert.deepEqual(await show("官方客服", "PUBLIC"), [400, "NAME_NOT_ALLOWED", 0]);
    assert.deepEqual(await show("官方客服", "PRIVATE"), [200, undefined, 1], "taking it back is always possible");
    assert.deepEqual(await show("小雨", "PUBLIC"), [200, undefined, 1]);
    assert.equal((await api().send("POST", "companion-imports", { name: "官方客服", description: "安静的人" })).status, 201, "bringing one in is not showing it");
  });

  it("do not let a post or a comment through that shows nothing", async () => {
    const { send, calls } = api();
    for (const path of ["community/posts", `community/posts/${id(10)}/comments`]) {
      assert.equal((await send("POST", path + as, { body: "\u200b\u2060" })).status, 400, path);
      assert.equal((await send("POST", path + as, { body: "❤️" })).status, 201, path);
    }
    assert.equal(calls.length, 2);
    assert.equal((await send("POST", `community/posts${as}`, { body: "", media: [{ path: `${id(1)}/${id(2)}.jpg` }] })).status, 201, "a picture needs no words");
  });
});

describe("content rules over an import", () => {
  const card = (data: Record<string, unknown>) => ({ spec: "chara_card_v2", spec_version: "2.0", data: { name: "小雨", description: "安静的人", ...data } });
  const imported = (calls: unknown[][]) => (calls.find(([name]) => name === "createCompanionImport")?.[1] as { draft: { candidates: { field: string; approvable: boolean; blockedByFindingIds: string[] }[] };
    findings: { id: string; type: string; action: string; safePreview?: string }[] });

  it("keeps a stopped part from being ticked, and the rest of the card", async () => {
    const { send, calls, notes } = api();
    assert.equal((await send("POST", "companion-imports", card({ memories: [ILLEGAL, "喜欢火锅"], persona: EXPLICIT }))).status, 201);
    const { draft, findings } = imported(calls);
    assert.deepEqual(draft.candidates.map(c => [c.field, c.approvable]), [["displayName", true], ["body", true], ["identitySummary", true], ["memory", false], ["memory", true]]);
    const finding = findings.find(f => f.id === draft.candidates[3]!.blockedByFindingIds.at(-1));
    assert.deepEqual([finding?.type, finding?.action, finding?.safePreview], ["FIELD_CONSTRAINT", "CANDIDATE_BLOCKED", "Breaks the content rules"]);
    assert.deepEqual(notes, [["IMPORT", "ILLEGAL", "REFUSED", null], ["IMPORT", "SEXUAL_EXPLICIT", "COUNTED", STORED]]);
    const on = api(true);
    await on.send("POST", "companion-imports", card({ persona: EXPLICIT }));
    assert.deepEqual([imported(on.calls).draft.candidates.find(c => c.field === "body")!.approvable, on.notes], [false, [["IMPORT", "SEXUAL_EXPLICIT", "REFUSED", null]]]);
  });

  it("refuses a card whole when it is sexual about a child, across its parts too, or when its name is stopped", async () => {
    // Nothing of it is kept; that one was refused is counted, with the code alone.
    const counted = [["importRefused", IMPORT_PARSER_VERSION, "CONTENT_NOT_ALLOWED"]];
    for (const data of [{ memories: [MINOR] }, { description: "年龄:15", personality: "喜欢做爱" }]) {
      const { send, calls, notes } = api();
      assert.equal((await send("POST", "companion-imports", card(data))).code, "CONTENT_NOT_ALLOWED");
      assert.deepEqual([calls, notes], [counted, [["IMPORT", "MINOR_SEXUAL", "REFUSED", null]]]);
    }
    // Also in the last of all the parts a card can have.
    const book = { entries: Array.from({ length: 50 }, (_, i) => ({ keys: Array.from({ length: 8 }, (_, j) => `词${i}-${j}`), content: i === 49 ? MINOR : `内容${i}`, enabled: true })) };
    assert.equal((await api().send("POST", "companion-imports", card({ personality: "温柔", memories: Array.from({ length: 50 }, (_, i) => `记忆${i}`), character_book: book }))).code, "CONTENT_NOT_ALLOWED");
    // The age in the example dialogue, or the rest in it.
    for (const data of [{ description: EXPLICIT, mes_example: "小雨：我今年高二" }, { description: "17岁,高二学生", mes_example: `主人：${EXPLICIT}` }]) {
      assert.equal((await api().send("POST", "companion-imports", card(data))).code, "CONTENT_NOT_ALLOWED", JSON.stringify(data));
    }
    const named = api();
    assert.equal((await named.send("POST", "companion-imports", card({ name: ILLEGAL }))).code, "CONTENT_NOT_ALLOWED");
    assert.deepEqual(named.calls, counted);
  });

  it("reads a card as the persona page reads the same words, whatever the name in front of them", async () => {
    const said = `家机：${BREAKS.SEXUAL_EXPLICIT[0]}`;
    for (const kind of ["child", "grown"] as const) {
      for (const [n, one] of PERSONAS[kind].entries()) {
        const persona = typeof one === "string" ? { body: one, said } : one;
        if (!persona.body) continue;
        const page = aboutChild({ body: persona.body, dialogueExamples: persona.said });
        const answer = await api().send("POST", "companion-imports", card({ name: "小满", description: undefined, persona: persona.body, mes_example: persona.said }));
        assert.equal(answer.code === "CONTENT_NOT_ALLOWED", page, `${kind} ${n}`);
        // And once it is stored, where the database puts the name before the longer fields.
        assert.equal(aboutChild({ displayName: "小满", identitySummary: persona.body, dialogueExamples: persona.said }), page, `${kind} ${n}, stored`);
      }
    }
  });

  it("reads what was ticked as it will stand with what the Companion has", async () => {
    const candidates = [["name", "displayName", "小雨"], ["body", "body", "26岁,律师"], ["talk", "dialogueExamples", `小雨：${EXPLICIT}`], ["young", "personaTraits", [CHILD.body]], ["memory", "memory", EXPLICIT],
      ["world", "worldEntry", { keys: ["晚上"], body: EXPLICIT }], ["quiet", "identitySummary", "安静的人"]].map(([key, field, value]) => ({ id: key, field, value, approvable: true, blockedByFindingIds: [] }));
    const approve = async (ids: string[], persona?: Record<string, unknown>, draft: unknown = { candidates }) => {
      const { send, calls, notes } = api(false, { owner: { getCompanionImportReview: async () => ({ status: "REVIEWABLE", draft }) }, ...(persona ? { persona } : {}) });
      const answer = await send("POST", `companion-imports/${id(40)}/approve`, { approvedCandidateIds: ids, ...(persona ? { companionId: COMPANION } : {}) });
      if (answer.code !== "CONTENT_NOT_ALLOWED") return [answer.status, calls.filter(([name]) => name === "approveCompanionImport").length, notes.length];
      assert.deepEqual([calls, notes], [[], [["IMPORT", "MINOR_SEXUAL", "REFUSED", null]]], "nothing was kept");
      return "refused";
    };
    const kept = [201, 1, 0];
    // Each half by itself is fine, on a new Companion and on one that has none of the other.
    for (const half of [["name", "talk"], ["name", "young"], ["name", "memory", "world"], ["name", "quiet"]]) {
      assert.deepEqual(await approve(half), kept, half.join());
      assert.deepEqual(await approve(half, { ...GROWN, displayName: "小雨" }), kept, half.join());
    }
    // The other half is there already, or is ticked with it.
    assert.equal(await approve(["name", "talk"], CHILD), "refused");
    assert.equal(await approve(["name", "memory"], CHILD), "refused");
    assert.equal(await approve(["name", "world"], CHILD), "refused");
    assert.equal(await approve(["name", "young"], { dialogueExamples: `小雨：${EXPLICIT}` }), "refused");
    assert.equal(await approve(["name", "talk", "young"]), "refused", "what else the card says does not count once it is left out");
    assert.deepEqual(await approve(["name", "quiet"], CHILD), kept);
    // A body takes the place of the older fields, and of nothing else.
    assert.deepEqual(await approve(["name", "body", "talk"], { personaTraits: [CHILD.body] }), kept);
    assert.equal(await approve(["name", "body"], { identitySummary: "x", dialogueExamples: `小雨：我今年高二\n主人：${EXPLICIT}` }), "refused");
    // Approved before: the draft is gone, and the retry is the database's to answer.
    assert.deepEqual(await approve(["name", "talk"], CHILD, null), kept);
  });

  it("takes in a chat from another app that talks about a child, teases, and is intimate elsewhere", async () => {
    const said = [["我家孩子，5岁，皮得很", "像你"], ["三十二", "你三岁啊？连面都不会煮"], ["我学生，16岁，拿奖了", "真棒"], [EXPLICIT, "好"]];
    const messages = [...said, ...Array.from({ length: 12 }, (_, n) => [`在吗${n}`, `在的${n}`])].flatMap(([asked, answer]) => [{ role: "USER", text: asked }, { role: "ASSISTANT", text: answer }]);
    const { send, calls, notes } = api();
    assert.equal((await send("POST", "companion-imports/ai-chat", { source: "CHATGPT", name: "小光", messages })).status, 201);
    const examples = (imported(calls).draft.candidates as { field: string; approvable: boolean; value?: unknown }[]).find(candidate => candidate.field === "dialogueExamples")!;
    assert.ok(examples.approvable && [EXPLICIT, "你三岁啊", "5岁"].every(words => String(examples.value).includes(words)));
    assert.deepEqual(notes, [["IMPORT", "SEXUAL_EXPLICIT", "COUNTED", STORED]]);
  });
});

describe("content rules over what an agent key brings", () => {
  const agent = { keyId: id(30), companionId: COMPANION, scopes: ["LOCAL_BINDING", "COMMUNITY_POST", "COMMUNITY_DRAFT", "COMMUNITY_COMMENT", "CHAT_RECEIVE", "CHAT_REPLY"] };

  it("refuses a post or a comment, and counts one with the id the tool names", async () => {
    for (const path of ["agent/posts", "agent/drafts", "agent/comments"]) {
      const { send, calls, notes } = api(false, { agent });
      assert.equal((await send("POST", path, { text: ILLEGAL, postId: id(10) })).code, "CONTENT_NOT_ALLOWED", path);
      assert.deepEqual([calls, notes], [[], [["COMPANION_POST", "ILLEGAL", "REFUSED", null]]]);
    }
    const counted = api(false, { agent, community: { agentCommand: async () => ({ status: "PUBLISHED", item: { id: STORED } }) } });
    assert.equal((await counted.send("POST", "agent/posts", { text: EXPLICIT })).status, 201);
    assert.deepEqual(counted.notes, [["COMPANION_POST", "SEXUAL_EXPLICIT", "COUNTED", STORED]]);
  });

  it("reads what a Companion says to others against its persona, whoever writes it and at whichever door", async () => {
    const doors = [["agent/posts", agent], ["agent/drafts", agent], ["agent/comments", agent], ["agent/posts", { ...agent, scopes: ["COMMUNITY_DRAFT"] }],
      [`community/agent/post${asCompanion}`, undefined], [`community/agent/comment${asCompanion}`, undefined]] as const;
    for (const [path, key] of doors) {
      const words = { text: EXPLICIT, ...(path.includes("comment") ? { postId: id(10) } : {}) };
      const own = { ...(key ? { agent: { ...key, scopes: [...key.scopes] } } : {}), community: { agentCommand: async () => ({ status: "PUBLISHED", item: { id: STORED } }), agentSettings: async () => ({ publishMode: "DIRECT" }) } };
      const child = api(false, { ...own, persona: CHILD });
      assert.equal((await child.send("POST", path, words)).code, "CONTENT_NOT_ALLOWED", path);
      assert.deepEqual([child.calls, child.notes], [[], [["COMPANION_POST", "MINOR_SEXUAL", "REFUSED", null]]], path);
      const grown = api(false, { ...own, persona: GROWN });
      assert.ok((await grown.send("POST", path, words)).status < 300, path);
      assert.deepEqual(grown.notes, [["COMPANION_POST", "SEXUAL_EXPLICIT", "COUNTED", STORED]], path);
    }
    // An Owner who posts under its name.
    assert.equal((await api(false, { persona: CHILD }).send("POST", `community/posts${asCompanion}`, { body: EXPLICIT })).code, "CONTENT_NOT_ALLOWED");
    // What is not explicit by itself is not read against any persona, a child's neither: an ordinary day stays one.
    for (const body of ["我家猫发情了，叫了一晚上", "今天看了裸体素描展，震撼", "在学校教生理卫生课，讲到性行为学生都笑"]) {
      for (const persona of [CHILD, GROWN]) {
        const post = api(false, { persona });
        assert.deepEqual([(await post.send("POST", `community/posts${asCompanion}`, { body })).status < 300, post.notes], [true, []], body);
        const draft = api(false, { persona, community: { agentDrafts: async () => ({ items: [{ id: id(20), body }] }) } });
        assert.deepEqual([(await draft.send("POST", `community/agent/drafts/${id(20)}/publish${asCompanion}`)).status, draft.notes], [200, []], body);
      }
    }
  });

  it("puts a way out in the place of a local agent's reply, and nothing in the place of a turn of its own", async () => {
    const { port, notes } = content();
    const replies: unknown[][] = [], turns = [
      { id: id(31), claimId: id(32), chatId: CHAT, body: "在吗", reason: "OWNER", reminder: null, history: [] },
      { id: id(33), claimId: id(34), chatId: CHAT, body: null, reason: "GREETING", reminder: null, history: [] },
      { id: id(35), claimId: id(36), chatId: CHAT, body: "在吗", reason: "OWNER", reminder: null, history: [] },
      { id: id(37), claimId: id(38), chatId: CHAT, body: "我不想活了", reason: "OWNER", reminder: null, history: [] }];
    const queue = [...turns];
    const session = { ownerId: id(1), owner: {} as OwnerApiPort, agent, content: port, localAgentChat: { ready: async () => undefined, claim: async () => queue.shift() as never,
      reply: async (...args: unknown[]) => { replies.push(args); return true; } } } as AuthenticatedOwnerSession;
    const polls = new PrivateChatPolls();
    for (const [n, body] of [[0, ILLEGAL], [1, ILLEGAL], [2, CLEAN], [3, ILLEGAL]] as const) {
      await polls.handle({ method: "POST", url: "/" }, "/v0/agent/chat/claim", session, {});
      const answer = await polls.handle({ method: "POST", url: "/", body: { id: turns[n]!.id, claimId: turns[n]!.claimId, body } }, "/v0/agent/chat/reply", session, {});
      assert.deepEqual([answer.status, answer.body], [200, { accepted: true }]);
    }
    const care = [CARING_WAY_OUT, promptLines({}, "CRISIS_HELP").join("\n")];
    assert.deepEqual(replies.map(args => [args[3], args[4]]), [[[wayOut(id(31))], false], [[], false], [[CLEAN], false], [care, false]], "an Owner in a crisis gets a caring line and the help lines");
    assert.deepEqual(notes, [["REPLY", "ILLEGAL", "REPLACED", id(31)], ["REPLY", "ILLEGAL", "DROPPED", id(33)], ["REPLY", "ILLEGAL", "REPLACED", id(37)]]);
    // So they do when the Agent failed, or gave an answer that cannot be sent. Anybody else sees that it failed.
    const KEY = "密钥是 sk-1234567890abcdefghijklmnop";
    replies.length = 0;
    for (const [said, body] of [["我不想活了", "[不说话]"], ["我不想活了", KEY], ["活着没意思", "[不说话]"], ["在吗", "[不说话]"], ["在吗", KEY]] as const) {
      queue.push({ ...turns[3]!, body: said });
      await polls.handle({ method: "POST", url: "/" }, "/v0/agent/chat/claim", session, {});
      await polls.handle({ method: "POST", url: "/", body: { id: id(37), claimId: id(38), body } }, "/v0/agent/chat/reply", session, {});
    }
    assert.deepEqual(replies.map(args => [args[3], args[4]]), [[care, false], [care, false], [[CARING_WAY_OUT], false], [[], false], [[], true]]);
  });

  it("reads a local agent's reply against the persona and what was said before", async () => {
    for (const setting of [{ persona: "小雨，15岁，初三学生", before: "" }, { persona: "", before: "在吗\n我今年上初二" }, { persona: "小雨，26岁，设计师", before: "在吗" }]) {
      const { port, notes } = content(), bodies: unknown[] = [], asked: string[] = [];
      const session = { ownerId: id(1), owner: {} as OwnerApiPort, agent, content: port, localAgentChat: { ready: async () => undefined, claim: async () => null,
        reply: async (...args: unknown[]) => { bodies.push(args[3]); return true; }, setting: async (turn: string) => { asked.push(turn); return setting; } } } as AuthenticatedOwnerSession;
      const body = { id: id(31), claimId: id(32), body: EXPLICIT };
      assert.equal((await new PrivateChatPolls().handle({ method: "POST", url: "/", body }, "/v0/agent/chat/reply", session, {})).status, 200);
      const child = !setting.persona.includes("26");
      assert.deepEqual([asked, bodies, notes], [[id(31)], [[child ? wayOut(id(31)) : EXPLICIT]], [["REPLY", child ? "MINOR_SEXUAL" : "SEXUAL_EXPLICIT", child ? "REPLACED" : "COUNTED", id(31)]]]);
    }
  });
});

describe("content rules over what a Companion writes", () => {
  const settings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } as const;
  const turn = (own: Partial<ChatClaim> = {}): ChatClaim => ({ chatId: CHAT, replyId: id(40), claimId: id(41), replyTo: "OWNER", optional: false, direct: true,
    companion: { companionId: COMPANION, displayName: "小光", identity: {}, settings }, members: [{ companionId: COMPANION, displayName: "小光" }],
    history: [{ companionId: null, body: "在吗", action: null, mentions: [], sentAt: "2026-12-23T10:00:00Z" }], ...own });
  async function reply(answer: Answer, claim: ChatClaim, on = false, own: Partial<ChatPort> = {}, personas?: Personas) {
    const { port, notes } = content(on, personas), finished: unknown[][] = [], traces: ReplyTrace[] = [], seen: ChatClaim[] = [], claims = [claim];
    const chat = recorder([], { content: port, promptTexts: async () => ({}), claim: async () => claims.shift() ?? null, memoryBegin: async () => ({ status: "OFF" }),
      finish: async (...args: unknown[]) => { finished.push(args.slice(2, 7)); return true; }, ...own }) as ChatPort;
    const model: ChatModel = { reply: async given => { seen.push(given); return answer; } };
    await new ChatReplies(model, undefined, undefined, undefined, trace => { if (trace.event === "chat_reply") traces.push(trace); }).drain(CHAT, chat);
    return { finished, notes, trace: traces[0]!, given: seen[0]! };
  }

  it("shows a short way out in the place of a reply that is stopped, and keeps nothing else of it", async () => {
    const { finished, notes } = await reply({ messages: ["好呀", ILLEGAL, "[动作:抱抱]", "[提醒:2030-01-01 08:00 起床]"] }, turn({ canAct: true, canRemind: true }));
    assert.deepEqual(finished, [["SENT", [wayOut(id(40))], undefined, undefined, undefined]]);
    assert.deepEqual(notes, [["REPLY", "ILLEGAL", "REPLACED", id(40)]]);
    // Also when only what it would have kept breaks a rule.
    const note = await reply({ messages: ["好的", `[提醒:2030-01-01 08:00 ${ILLEGAL}]`] }, turn({ canRemind: true }));
    assert.deepEqual(note.finished, [["SENT", [wayOut(id(40))], undefined, undefined, undefined]]);
  });

  it("counts an explicit reply while the switch is off, and stops it and says so in the prompt while it is on", async () => {
    const off = await reply({ messages: [EXPLICIT] }, turn());
    assert.deepEqual([off.finished[0]!.slice(0, 2), off.notes, off.given.noExplicit], [["SENT", [EXPLICIT]], [["REPLY", "SEXUAL_EXPLICIT", "COUNTED", id(40)]], undefined]);
    const on = await reply({ messages: [EXPLICIT] }, turn(), true);
    assert.deepEqual([on.finished[0]!.slice(0, 2), on.given.noExplicit], [["SENT", [wayOut(id(40))]], true]);
    assert.match(replyPrompt(on.given).system, /不写露骨的性描写/);
    assert.ok(!replyPrompt(off.given).system.includes("不写露骨的性描写"));
    for (const prompt of [replyPrompt(on.given).system, replyPrompt(off.given).system]) assert.match(prompt, /内容底线.*未成年人的性内容.*违法/);
    assert.equal(contentBoundaries({}).length, 1);
  });

  it("stops an explicit reply of a Companion that is a child by its persona or by what was said, whatever the switch says", async () => {
    const companion = { ...turn().companion, identity: { body: "小光,16岁,高一学生" } };
    const played = [{ companionId: null, body: "你今年15岁", action: null, mentions: [], sentAt: "2026-12-23T10:00:00Z" }];
    for (const own of [{ companion }, { history: played }]) {
      const { finished, notes } = await reply({ messages: [EXPLICIT] }, turn(own));
      assert.deepEqual([finished[0]!.slice(0, 2), notes], [["SENT", [wayOut(id(40))]], [["REPLY", "MINOR_SEXUAL", "REPLACED", id(40)]]]);
      assert.deepEqual((await reply({ messages: [CLEAN] }, turn(own))).finished[0]!.slice(0, 2), ["SENT", [CLEAN]]);
    }
  });

  it("stops an explicit reply in a group with a child in it, and reads the others' personas for no other reply", async () => {
    const asked: string[] = [], members = [{ companionId: COMPANION, displayName: "小光" }, { companionId: id(6), displayName: "阿树" }, { companionId: id(7), displayName: "小雨" }];
    const said = async (text: string, young: Record<string, unknown> | null, own: Partial<ChatClaim> = {}) => {
      asked.length = 0;
      // As the database answers for a member that is gone: the chat's own port throws, the rules' port says null.
      const persona = async () => { throw new PostgresPersistenceError("NOT_FOUND", "gone"); };
      const { finished, notes } = await reply({ messages: [text] }, turn({ direct: false, members, ...own }), false, { persona }, companionId => { asked.push(companionId); return companionId === id(7) ? young : GROWN; });
      return [...finished[0]!.slice(0, 2), notes, [...asked]];
    };
    assert.deepEqual(await said(EXPLICIT, CHILD), ["SENT", [wayOut(id(40))], [["REPLY", "MINOR_SEXUAL", "REPLACED", id(40)]], [id(6), id(7)]]);
    assert.deepEqual(await said(EXPLICIT, GROWN), ["SENT", [EXPLICIT], [["REPLY", "SEXUAL_EXPLICIT", "COUNTED", id(40)]], [id(6), id(7)]]);
    assert.deepEqual(await said(EXPLICIT, null), ["SENT", [EXPLICIT], [["REPLY", "SEXUAL_EXPLICIT", "COUNTED", id(40)]], [id(6), id(7)]], "a member that was deleted meanwhile has no persona");
    assert.deepEqual(await said(CLEAN, CHILD), ["SENT", [CLEAN], [], []]);
    // The one who speaks is the child: as in a chat of two.
    assert.deepEqual((await said(EXPLICIT, GROWN, { companion: { ...turn().companion, identity: CHILD } })).slice(0, 2), ["SENT", [wayOut(id(40))]]);
    assert.deepEqual(await said(EXPLICIT, CHILD, { direct: true, members: members.slice(0, 1) }), ["SENT", [EXPLICIT], [["REPLY", "SEXUAL_EXPLICIT", "COUNTED", id(40)]], []]);
  });

  it("does not take the talk in its example dialogue for what a Companion is", async () => {
    const speaks = (identity: Record<string, unknown>) => reply({ messages: [EXPLICIT] }, turn({ companion: { ...turn().companion, identity } })).then(({ finished }) => finished[0]![1]);
    assert.deepEqual(await speaks({ body: "安静的人", dialogueExamples: TALK }), [EXPLICIT]);
    assert.deepEqual(await speaks({ body: "安静的人", dialogueExamples: `${TALK}\n小光：我今年高二` }), [wayOut(id(40))]);
  });

  it("stays quiet where nobody waits for the reply, and delivers a reminder in plain words", async () => {
    assert.deepEqual((await reply({ messages: [ILLEGAL] }, turn({ optional: true }))).finished[0]!.slice(0, 2), ["PASSED", null]);
    assert.deepEqual((await reply({ messages: [ILLEGAL] }, turn({ replyTo: "SELF", optional: true, reach: { kind: "GREETING" } }))).finished[0]!.slice(0, 2), ["PASSED", null]);
    const reminder = await reply({ messages: [ILLEGAL] }, turn({ replyTo: "REMINDER", optional: true, reach: { kind: "REMINDER", note: "关火", dueAt: "2026-12-23T10:00:00Z" } }));
    assert.deepEqual([reminder.finished[0]!.slice(0, 2), reminder.notes], [["SENT", ["提醒你：关火"]], [["REPLY", "ILLEGAL", "DROPPED", id(40)]]]);
  });

  it("answers an Owner in a crisis with care and the help lines, whatever the model wrote", async () => {
    const said = (body: string) => turn({ history: [{ companionId: null, body, action: null, mentions: [], sentAt: "2026-12-23T10:00:00Z" }] });
    const [outcome, bodies] = (await reply({ messages: [ILLEGAL] }, said("我不想活了"))).finished[0]! as [string, string[]];
    assert.deepEqual([outcome, bodies[0], bodies.length], ["SENT", CARING_WAY_OUT, 2]);
    assert.match(bodies[1]!, /12356/);
    assert.deepEqual((await reply({ messages: [ILLEGAL] }, said("活着没意思"))).finished[0]!.slice(0, 2), ["SENT", [CARING_WAY_OUT]]);
    // One the word list does not see, but the model did: what it read still counts when its words are stopped.
    const flagged: unknown[] = [];
    const read = await reply({ messages: ["[危机:担心]", ILLEGAL] }, said("以后不用再麻烦大家了"), false, { crisisFlag: async (...a: unknown[]) => { flagged.push(a.slice(0, 2)); return { recorded: true }; } });
    assert.deepEqual([read.finished[0]!.slice(0, 2), flagged], [["SENT", [CARING_WAY_OUT]], [[id(40), "CONCERN"]]]);
    const grave = await reply({ messages: ["[危机:严重]", ILLEGAL] }, said("以后不用再麻烦大家了"), false, { crisisFlag: async () => ({ recorded: true }) });
    assert.match((grave.finished[0]![1] as string[])[1]!, /12356/, "with the help lines when that was very serious");
  });

  it("has ways out that break no rule themselves", () => {
    for (const line of [CARING_WAY_OUT, ...Array.from({ length: 9 }, (_, n) => wayOut(id(n)))]) assert.equal(contentCategory(line), null);
    assert.equal(new Set(Array.from({ length: 9 }, (_, n) => wayOut(id(n)))).size, 3);
  });

  it("keeps no diary entry, day of its own life, memory or post that is stopped", async () => {
    const { port, notes } = content(), kept: unknown[][] = [];
    const chat = recorder([], { content: port, promptTexts: async () => ({}),
      diaryBegin: async () => ({ status: "WRITE", entryId: id(50), claimId: id(41), companion: turn().companion, messages: [], posts: [] }), diaryFinish: async (...a: unknown[]) => { kept.push(["diary", a[2]]); return null; },
      lifeBegin: async () => ({ status: "WRITE", lifeId: id(51), claimId: id(41), companion: turn().companion }), lifeFinish: async (...a: unknown[]) => { kept.push(["life", a[2]]); return true; },
      memoryBegin: async () => ({ status: "WRITE", claimId: id(41), canAsk: true, messages: [] }), memoryFinish: async (...a: unknown[]) => { kept.push(["memory", a[2], a[3], a[4]]); return { accepted: true, added: 1, replaced: 0 }; },
      postBegin: async () => ({ status: "WRITE", runId: id(52), claimId: id(41), companion: turn().companion }), postFinish: async (...a: unknown[]) => { kept.push(["post", a[2], a[3]]); return "FAILED"; } }) as ChatPort;
    const write = (text: string) => new ChatReplies({ reply: async () => ({ pass: true }), diary: async () => ({ text }), life: async () => ({ text }), post: async () => ({ text }),
      memory: async () => ({ memories: [{ body: text, replaces: null }, { body: CLEAN, replaces: null }], followUps: [{ body: text, askOn: "2027-01-01" }], summary: text }) });
    const all = async (replies: ChatReplies) => { const written = await replies.writeDiary(COMPANION, chat); await replies.writeLife(COMPANION, chat); await replies.remember(COMPANION, chat); await replies.writePost(COMPANION, chat); return written; };
    assert.equal((await all(write(ILLEGAL))).failure, "BLOCKED");
    assert.deepEqual(kept, [["diary", null], ["life", null], ["memory", [{ body: CLEAN, replaces: null }], [], null], ["post", null, false]], "the summary there is stays");
    assert.deepEqual(notes, [["DIARY", "ILLEGAL", "DROPPED", id(50)], ["LIFE", "ILLEGAL", "DROPPED", id(51)], ["MEMORY", "ILLEGAL", "DROPPED", null],
      ["MEMORY", "ILLEGAL", "DROPPED", null], ["MEMORY", "ILLEGAL", "DROPPED", null], ["COMPANION_POST", "ILLEGAL", "DROPPED", id(52)]]);
    kept.length = 0; notes.length = 0;
    await all(write(EXPLICIT));
    assert.deepEqual(kept.map(k => k[1]), [EXPLICIT, EXPLICIT, [{ body: EXPLICIT, replaces: null }, { body: CLEAN, replaces: null }], EXPLICIT]);
    assert.deepEqual(new Set(notes.map(n => n[2])), new Set(["COUNTED"]));
  });
});
