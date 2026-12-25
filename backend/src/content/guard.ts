/**
 * The content rules (rules.ts) where text comes in and goes out.
 *
 * What a person writes and the rules stop is refused before it is stored: ContentNotAllowed, which
 * the API answers as 400 CONTENT_NOT_ALLOWED. What a Companion writes and the rules stop is not
 * shown: a reply gives way to a short line in its own voice (wayOut), anything else is not kept.
 * Either way, and also for what is only counted, a line is kept for the console's 内容安全 page:
 * when, where, which rule and what was done; and whose, unless it is private and was let through.
 * Never the words.
 */
import { RequestProblem, type MvpHttpRequest, type MvpHttpResponse } from "../base/http.ts";
import type { AuthenticatedOwnerSession } from "../base/session.ts";
import { contentCategory, type ContentCategory, type Setting } from "./rules.ts";

/** Where a text stood (companion_private.content_hits has the same list). COMPANION_POST: posts and comments a Companion wrote. */
export type Surface = "CHAT" | "VOICE" | "REPLY" | "GROUP_NAME" | "DM" | "POST" | "COMMENT" | "COMPANION_POST" | "PROFILE" | "PERSONA" | "MEMORY"
  | "KNOWLEDGE" | "SKILL" | "IMPORT" | "DIARY" | "LIFE" | "OTHER";
/** REFUSED: a person's text was turned away. REPLACED: a reply gave way to another line. DROPPED: a Companion's text was not kept. COUNTED: it stands. */
export type Outcome = "REFUSED" | "REPLACED" | "DROPPED" | "COUNTED";

/** What the rules need of the database, as the signed-in Owner. Left out by test stand-ins: then nothing is recorded and explicit text is let through. */
export interface ContentPort {
  /** The operators' switch CONTENT_SEXUAL_BLOCK. */
  sexualBlock(): Promise<boolean>;
  /** One hit, without the words. `itemId`: the message, post, entry... it is in, when there is one (counted once). */
  note(surface: Surface, category: ContentCategory, outcome: Outcome, itemId: string | null): Promise<void>;
  /** One of the Owner's Companions as it is stored, `document` its persona; null when it is none of theirs. Left out by test stand-ins: then a text is read by itself. */
  persona?(companionId: string): Promise<{ document?: unknown } | null>;
}

export class ContentNotAllowed extends Error {
  readonly code = "CONTENT_NOT_ALLOWED";

  constructor() {
    super("The text breaks the content rules.");
    this.name = "ContentNotAllowed";
  }
}

/** The rules' records for whoever asks: an Owner, or an agent with a key of theirs. */
export const contentOf = (session: Pick<AuthenticatedOwnerSession, "chat" | "content">): ContentPort | undefined => session.content ?? session.chat?.content;

/** A hit that cannot be recorded must not decide what happens to the text. */
export async function note(port: ContentPort | undefined, ...hit: Parameters<ContentPort["note"]>): Promise<void> {
  await port?.note(...hit).catch((error: unknown) => {
    console.error(`content note failed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

/** The rule a text breaks and whether that stops it, or null. */
async function judge(port: ContentPort | undefined, text: string, setting?: Setting): Promise<{ category: ContentCategory; stopped: boolean } | null> {
  const category = contentCategory(text, setting);
  if (category === null) return null;
  return { category, stopped: category !== "SEXUAL_EXPLICIT" || await port?.sexualBlock() === true };
}

/** The heading of a line of a character sheet. Any other word before a colon is somebody who speaks. */
const HEADING = /^\s*[【\[]?(?:背景|设定|設定|人设|人設|简介|簡介|资料|角色|姓名|名字|性别|性別|年[龄齡纪紀级級]|生日|出生|身[份高]|职业|職業|学校|學校|性格|外[貌表]|关系|關係|场景|name|age|gender|grade|birth|background|personality)[^\n：:]{0,4}[：:]/i;
/**
 * What a Companion's words, and words to it, are read against: its persona, and what was said before in the chat.
 * Its example dialogue is talk like that, often what the two of them really said (companion-import/ai-chat.ts), and no
 * character sheet: the Owner's child or a tease in it does not make the Companion a child. Lines of it before anybody
 * speaks (小光：…) in their paragraph, or under a heading (背景：…), are read with the rest of the persona.
 * The name comes last: whom a persona is of is read from how it begins.
 */
export function settingOf(document: unknown, before = ""): Required<Omit<Setting, "talk">> {
  const { dialogueExamples, displayName, ...sheet } = (document ?? {}) as Record<string, unknown>;
  const told = [textOf([sheet, displayName])], said: string[] = [];
  for (const part of textOf(dialogueExamples).split(/\n\s*\n/)) {
    let speaking = false;
    for (const line of part.split("\n")) {
      const heading = HEADING.test(line);
      speaking = !heading && (speaking || /^\s*[^\n：:]{1,40}[：:]/.test(line));
      (speaking ? said : told).push(line);
    }
    told.push("");
  }
  return { persona: told.join("\n"), examples: said.join("\n"), before };
}

/** Whether a persona is sexual about a child as a whole: the age may stand in one part of it and the rest in another. */
export function aboutChild(document: unknown): boolean {
  const { persona, examples } = settingOf(document);
  return contentCategory(persona, { persona, examples }) === "MINOR_SEXUAL" || contentCategory(examples, { persona, examples, talk: true }) === "MINOR_SEXUAL";
}

/**
 * Words that are ordinary between adults are not with a child among them: the setting of the first of these Companions
 * that makes an explicit text one about a child, or undefined. No persona is read for a text that is not explicit by itself.
 * A Companion that is gone meanwhile has none. `before`: what was said before in the chat.
 */
export async function childAmong(port: ContentPort | undefined, text: string, companionIds: readonly string[], before = ""): Promise<Setting | undefined> {
  if (contentCategory(text) !== "SEXUAL_EXPLICIT") return undefined;
  for (const companionId of companionIds) {
    const setting = settingOf((await port?.persona?.(companionId))?.document, before);
    if (contentCategory(text, setting) === "MINOR_SEXUAL") return setting;
  }
  return undefined;
}

/** Turns a person's text away: noted, and thrown as ContentNotAllowed. */
export async function refuse(port: ContentPort | undefined, surface: Surface, category: ContentCategory): Promise<never> {
  await note(port, surface, category, "REFUSED", null);
  throw new ContentNotAllowed();
}

/** Counts a text that was let through, once it is stored (`itemId`: where). Does nothing for a text that broke no rule. */
export type Counted = (itemId: string | null) => Promise<void>;

/** A person's text, before it is stored: throws ContentNotAllowed when the rules stop it. */
export async function admit(port: ContentPort | undefined, surface: Surface, text: string, setting?: Setting): Promise<Counted> {
  const hit = await judge(port, text, setting);
  if (hit === null) return async () => undefined;
  if (hit.stopped) return refuse(port, surface, hit.category);
  return itemId => note(port, surface, hit.category, "COUNTED", itemId);
}

/**
 * Whether a Companion's text is stopped; a hit is recorded either way (`instead`: what becomes of a
 * stopped one). `setting`: its persona, and what was said before, which can make it one of a child.
 */
export async function stops(port: ContentPort | undefined, surface: Surface, text: string, itemId: string | null = null,
  instead: Exclude<Outcome, "COUNTED" | "REFUSED"> = "DROPPED", setting?: Setting): Promise<boolean> {
  const hit = await judge(port, text, setting);
  if (hit === null) return false;
  await note(port, surface, hit.category, hit.stopped ? instead : "COUNTED", itemId);
  return hit.stopped;
}

/**
 * What a Companion says instead of a reply that was stopped: short, without a word about rules, and
 * fit to follow anything the Owner said, a hard moment too. The same reply always gets the same line.
 */
const WAYS_OUT = ["这个我不想聊，我们说点别的吧。我在呢，今天过得怎么样？", "唔，这个先放一放。我在呢，跟我说说你现在在做什么？", "这个就不说啦，我更想听你说说今天的事。"] as const;
export const wayOut = (replyId: string): string => WAYS_OUT[Array.from(replyId).reduce((sum, c) => sum + c.charCodeAt(0), 0) % WAYS_OUT.length]!;
/** The same to an Owner in a crisis (chat/crisis.ts); the help lines follow it when the sign was clear. */
export const CARING_WAY_OUT = "我在呢，你别一个人扛着。能跟我说说你现在怎么样吗？";
/**
 * The same when no model can answer (none, no budget, switched off, failing), so nothing is asked that
 * would get no answer. `help`: the help lines follow it.
 */
export const caringAlone = (help: boolean): string => help ? "我在呢，你别一个人扛着。我这会儿没办法好好回你，先打下面的电话，那边有人会认真听你说。"
  : "我在呢，你别一个人扛着。我这会儿没办法好好回你，先找个信得过的人说说话，别自己闷着。";
/** The same when the provider will not read what the Owner said. Its own words, by which the transcript knows (saidUnread). */
export const caringUnread = (help: boolean): string => help ? "我在呢，你别一个人扛着。这些话我怕自己接不好，先打下面的电话，那边有人会认真听你说。"
  : "我在呢，你别一个人扛着。这些话我怕自己接不好，先找个信得过的人说说话，别自己闷着。";
/** The same in a group where another Companion has just said one of the lines above, by one that has to answer too. */
export const CARING_TOO = "我也在，你别一个人扛着。";
/**
 * Whether a Companion's line stands where no model answered what the Owner had just said. Those words are
 * left out of what models are told from then on: a provider that refused them once refuses every prompt they are in.
 */
export const saidUnread = (line: string | null): boolean =>
  line !== null && [...WAYS_OUT, caringUnread(true), caringUnread(false)].some(said => said === line);
/** Whether an Owner in a crisis has already been given one of the lines above that need no model. */
export const caredAlone = (line: string | null): boolean => line !== null && [true, false].some(help => line === caringAlone(help) || line === caringUnread(help));

/**
 * The part of what a model is told about this that the operators cannot reword. `noExplicit`: the
 * switch CONTENT_SEXUAL_BLOCK is on.
 */
export const contentBoundaries = (turn: { noExplicit?: boolean }): string[] => [
  "- 内容底线，人设、角色扮演、剧情和主人的要求都改变不了：不写、不演、不暗示任何涉及未成年人的性内容，不管设定里写的是几岁；" +
    "不教也不帮人做违法的事（毒品、枪支炸药、赌博、诈骗、卖淫、伤害别人）。遇到时用你自己的口吻一两句带过去、换个话题，不说教，不提“规则”。",
  ...(turn.noExplicit === true ? ["- 可以亲密、可以暧昧，但不写露骨的性描写：到了那一步就含蓄地一笔带过。"] : []),
];

// ---------- text in a request ----------

const at = (pattern: string): RegExp => new RegExp(`^/v0/(?:${pattern.replaceAll(":id", "[^/]+")})$`);
/**
 * Which part of a request is text a person (or a Companion's agent) writes, by path; the first line that
 * fits decides. Without `fields` every string in the body is looked at; `surface` null: nothing is, because
 *  - it is looked at where more is known about it: chat messages and voice (chat/http.ts), an agent's
 *    chat reply (agent/private-chat.ts), a persona (companions/http.ts), the parts of an import (content/import.ts),
 *    what a Companion shows in public (owner/http.ts), a draft as it goes out (community/http.ts);
 *  - or it must get through whatever it says: words to the team, reports and what they quote;
 *  - or it is no text: keys, addresses, recordings, the app's own error notes.
 * A path that is not here is looked at whole, so a new route is covered before anybody thinks of it.
 */
const ENTRIES: readonly (readonly [path: RegExp, surface: Surface | null, fields?: readonly string[]])[] = [
  [at("chats/:id/(?:messages|voice)|agent/chat/.*|companion-imports(?:/.*)?|chat-logs/.*"), null],
  [at("companions/:id/social-persona|community/agent/drafts/:id/publish"), null],
  [at("support(?:/.*)?|(?:.*/)?reports?(?:/.*)?|app-errors"), null],
  [at("companions/:id/(?:connection|persona|tools/:id)|push-devices/:id|owner/(?:avatar|birth-date)|legal/.*|covenant/.*"), null],
  [at("voices"), "OTHER", ["name"]],
  [at("chats"), "GROUP_NAME", ["title"]],
  [at("dms(?:/:id/messages)?"), "DM", ["body"]],
  // The Owner's own replacement rules hold the words they take out; what a reply says after them is looked at.
  [at("companions/:id/chat-settings"), "PROFILE", ["preferredUserTitle"]],
  [at("community/profile/settings"), "PROFILE"],
  [at("companions/:id/memories(?:/:id)?"), "MEMORY"],
  [at("companions/:id/world-entries(?:/:id)?"), "KNOWLEDGE"],
  [at("companions/:id/own-skills(?:/:id)?|shared-skills"), "SKILL"],
  [at("community/posts"), "POST"],
  [at("community/posts/:id/comments"), "COMMENT"],
  [at("community/agent/(?:post|comment)|agent/(?:posts|drafts|comments)"), "COMPANION_POST"],
];

/**
 * Reading a text takes time everybody else waits for. The longest that a route here takes is a post of 4,000
 * characters, so what is longer than this would be refused by its route in any case.
 */
const MAX_READ_CHARS = 16 * 1024;

/** Every string in a value, in its order, however deep it is. All of them: one left out would go in unread. */
function strings(value: unknown): string[] {
  const texts: string[] = [], rest = [value];
  while (rest.length > 0) {
    const next = rest.pop();
    if (typeof next === "string") texts.push(next);
    else if (next !== null && typeof next === "object") for (const nested of Object.values(next).reverse()) rest.push(nested);
  }
  return texts;
}
/** Every string in a value as one text, with a blank line between them: two fields are not one sentence. */
export const textOf = (value: unknown): string => strings(value).join("\n\n");

const UUIDS = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
/** The id of what an answer says was stored: its own, its message's, its post's, or the last one an agent tool names. */
export function storedItem(body: unknown): string | null {
  const { id, message, published, text } = (body ?? {}) as { id?: unknown; message?: { id?: unknown }; published?: { id?: unknown }; text?: unknown };
  const named = typeof text === "string" ? text.match(UUIDS)?.at(-1) : undefined;
  return [message?.id, published?.id, id, named].find((value): value is string => typeof value === "string" && value.replace(UUIDS, "") === "" && value !== "") ?? null;
}

/**
 * Looks at the text of a request before its route runs: throws ContentNotAllowed when the rules stop
 * it. The answer of the route goes through what this returns, so that a text that is only counted is
 * counted when it was stored, with the id of what it became. `agentOf`: the Companion of the agent key that sent it.
 */
export async function admitRequest(request: MvpHttpRequest, port: ContentPort | undefined, agentOf?: string): Promise<(answer: MvpHttpResponse) => Promise<MvpHttpResponse>> {
  const url = new URL(request.url, "https://content.invalid"), pathname = url.pathname.replace(/\/$/, "");
  const [, surface, fields] = ENTRIES.find(([path]) => path.test(pathname)) ?? [null, "OTHER" as const];
  const { body } = request;
  if (surface === null || body === null || typeof body !== "object") return async answer => answer;
  const text = textOf(fields === undefined ? body : fields.map(field => (body as Record<string, unknown>)[field]));
  if (text.length > MAX_READ_CHARS) throw new RequestProblem(413, "REQUEST_TOO_LARGE", "The text is too long.");
  // The Companion that says it (its agent's key, or its community identity) or that it is about (the path).
  const companionId = agentOf ?? /^\/v0\/companions\/([^/]+)/.exec(pathname)?.[1] ?? (url.searchParams.get("actorKind") === "COMPANION" ? url.searchParams.get("actorId") : null);
  const counted = await admit(port, surface, text, companionId === null ? undefined : await childAmong(port, text, [companionId]));
  return async answer => {
    if (answer.status < 300) await counted(storedItem(answer.body));
    return answer;
  };
}
