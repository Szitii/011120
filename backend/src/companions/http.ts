/** What the Owner sets on a Companion: settings, persona, memories, skills, world book, reminders; and deleting it. */
import { MAX_WORLD_BODY_LENGTH, MAX_WORLD_KEY_LENGTH, MAX_WORLD_KEYS } from "../companion-import/policy.ts";
import { hasActiveContent, hasCredential, hasPii, hasPromptInjection, hasSaidPassword } from "../base/private-text.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { ChatModelList, ChatSettings, CompanionPersona, MemoryRefusal, PersonaRefusal, SharedSkillRefusal, SkillRefusal, WorldEntryRefusal } from "../../../contracts/chat.ts";
import type { ChatCatalog } from "../chat/models.ts";
import { OLD_PERSONA_KEYS, PERSONA_KEYS, SKILL_CHARS, personaLimit, personaTexts, skillLine, type PersonaKey } from "../chat/prompt/persona.ts";
import { checkRules } from "../chat/reply-rules.ts";
import type { ChatPort } from "../chat/port.ts";
import { OWN_VOICE, type Voices } from "../chat/voices.ts";
import { aboutChild, admit, refuse, storedItem, textOf } from "../content/guard.ts";
import { invalid, notFound, id, body, retryKey, text, line, cursor } from "../base/fields.ts";
import { dropped, REPORT_REASONS, type Call } from "../base/route.ts";

/**
 * Why a persona text cannot be kept, or null. The same scan an imported card gets: the text goes to
 * the model with every reply, and the Owner may copy it to the public profile.
 */
function personaRefusal(text: string): PersonaRefusal["reason"] | null {
  return hasCredential(text) ? "CREDENTIAL" : hasPromptInjection(text) ? "INSTRUCTION" : hasActiveContent(text) ? "LINK"
    : hasPii(text) ? "PRIVATE_DATA" : null;
}

/** The stored persona as the Owner reads and edits it: each field one text, as the models are told it. */
function personaView(stored: unknown): CompanionPersona {
  const { companionId, displayName, version, document, updatedAt } = stored as Omit<CompanionPersona, PersonaKey> & { document: unknown };
  return { companionId, displayName, version, updatedAt, ...personaTexts(document) };
}

/**
 * PUT persona: the version the Owner was looking at, and at least one field ("" takes it out): body
 * (up to 3000 characters), the example dialogue (1500), or, from an app made before body, any of the
 * six older fields (600 each). body and the older fields are not sent together.
 */
function personaInput(request: MvpHttpRequest): { version: number; fields: Partial<Record<PersonaKey, string>> } {
  const input = body(request, ["version", ...PERSONA_KEYS]);
  const fields: Partial<Record<PersonaKey, string>> = {};
  for (const key of PERSONA_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || Array.from(value.trim()).length > personaLimit(key)) return invalid();
    fields[key] = value.trim();
  }
  if (!Number.isSafeInteger(input.version) || (input.version as number) < 1 || Object.keys(fields).length === 0
    || (fields.body !== undefined && OLD_PERSONA_KEYS.some(key => fields[key] !== undefined))) return invalid();
  return { version: input.version as number, fields };
}

/** A world book entry as sent: 1 to 8 trigger words of 1 to 40 characters on one line, and a text of 1 to 1000 characters. */
function worldEntry(request: MvpHttpRequest): { keys: string[]; body: string; enabled: boolean } {
  const { keys, body: entry, enabled } = body(request, ["keys", "body", "enabled"]);
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_WORLD_KEYS || !(enabled === undefined || typeof enabled === "boolean")) return invalid();
  return { keys: keys.map(key => line(key, MAX_WORLD_KEY_LENGTH)), body: text(entry, MAX_WORLD_BODY_LENGTH), enabled: enabled !== false };
}

/** A skill of the Companion's own as sent: a title of 1 to 20 characters on one line and a text of 1 to 600 characters. */
function ownSkill(request: MvpHttpRequest): { title: string; body: string; enabled: boolean } {
  const { title, body: skill, enabled } = body(request, ["title", "body", "enabled"]);
  if (!(enabled === undefined || typeof enabled === "boolean")) return invalid();
  return { title: line(title, 20), body: text(skill, SKILL_CHARS), enabled: enabled !== false };
}

/**
 * Every setting is required but `voice`, `preferredUserTitle`, `autoMemory`, `proactive`, `replyRules` and `ownKeyLife`,
 * which keep their current value when left out. `model` is null (platform default) or an id (which one: settingsRoute);
 * `voice` is null (text only) or an id from the voice catalog; `preferredUserTitle` is null or
 * empty (the default) or 1 to 20 characters on one line.
 */
function settings(request: MvpHttpRequest, voices: Voices | undefined): ChatSettings {
  const { groupActivity, companionInteraction, model, voice, preferredUserTitle: title, autoMemory, proactive, replyRules, ownKeyLife, revision } =
    body(request, ["groupActivity", "companionInteraction", "model", "voice", "preferredUserTitle", "autoMemory", "proactive", "replyRules", "ownKeyLife", "revision"]);
  const rules = replyRules === undefined ? undefined : checkRules(replyRules);
  if (!["QUIET", "NORMAL", "ACTIVE"].includes(groupActivity as string)
    || !["NONE", "RARE", "NORMAL", "LIVELY"].includes(companionInteraction as string)
    || !(model === null || typeof model === "string")
    // One of the catalog, or one cloned for an Owner: whose it is, is asked when the Companion speaks (somebody else's is never said).
    || !(voice === undefined || voice === null || (typeof voice === "string" && (voices?.catalog.find(voice) !== undefined || OWN_VOICE.test(voice))))
    || !(title === undefined || title === null || (typeof title === "string" && Array.from(title.trim()).length <= 20
      && !/[\p{Cc}\u2028\u2029]/u.test(title.trim())))
    || !(autoMemory === undefined || ["OFF", "SOMETIMES", "OFTEN"].includes(autoMemory as string))
    || !(proactive === undefined || ["OFF", "SOMETIMES", "OFTEN"].includes(proactive as string))
    || rules === null
    || !(ownKeyLife === undefined || typeof ownKeyLife === "boolean")
    || !Number.isInteger(revision) || (revision as number) < 1 || (revision as number) > 2147483647) return invalid();
  return {
    groupActivity, companionInteraction, model, ...(voice === undefined ? {} : { voice }),
    ...(title === undefined ? {} : { preferredUserTitle: (title as string | null)?.trim() || null }),
    ...(autoMemory === undefined ? {} : { autoMemory }), ...(proactive === undefined ? {} : { proactive }),
    ...(rules === undefined ? {} : { replyRules: rules }), ...(ownKeyLife === undefined ? {} : { ownKeyLife }), revision,
  } as ChatSettings;
}

/**
 * The models the platform offers: enabled in the catalog with a key configured. One the operators
 * switched off for now stays listed as not available, so a Companion that chose it still shows it.
 */
async function models(port: ChatPort, catalog: ChatCatalog | undefined): Promise<ChatModelList> {
  const offered = catalog?.models.filter(m => catalog.usable(m)) ?? [];
  if (catalog === undefined || offered.length === 0) return { items: [], defaultModel: null };
  const switchedOn = await port.modelsEnabled(offered);
  const items = offered.map((m, i) => ({
    id: m.id, name: m.name, provider: m.provider, tier: m.tier, inputPerMTok: m.inputPerMTok, outputPerMTok: m.outputPerMTok,
    available: switchedOn[i] === true,
  }));
  const fallback = catalog.defaultModel();
  return { items, defaultModel: items.find(item => item.id === fallback?.id && item.available)?.id ?? null };
}

export async function deleteCompanionRoute(call: Call): Promise<MvpHttpResponse> {
  const { session, port, path, response } = call;
  return response(200, await dropped(session, port, await port.deleteCompanion(id(path[2]))));
}

export async function modelsRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, catalog, response } = call;
  return method === "GET" ? response(200, await models(port, catalog)) : notFound();
}

export async function settingsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, replies, catalog, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.settings(companionId));
  if (method !== "PUT") return notFound();
  const next = settings(request, replies.voices);
  const offered = next.model === null || catalog?.has(next.model) === true;
  const stored = offered && next.voice !== undefined ? undefined : await port.settings(companionId) as ChatSettings;
  // The app sends the model with every change of another setting: one taken out of the catalog since it was chosen may
  // stay (replies use the default), or nothing else could be changed any more.
  if (!offered && next.model !== stored!.model) return invalid();
  // An app that does not know about voices yet keeps the voice the Owner chose elsewhere.
  const voice = next.voice !== undefined ? next.voice : stored!.voice ?? null;
  return response(200, await port.saveSettings(companionId, { ...next, voice }));
}

export async function memoriesRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET" && path.length === 4) return response(200, await port.memories(companionId));
  const memoryId = path.length === 5 ? id(path[4]) : null;
  if (method === "DELETE" && memoryId !== null) return response(200, await port.deleteMemory(companionId, memoryId));
  if (method !== (memoryId === null ? "POST" : "PATCH")) return notFound();
  const { body: words, important } = body(request, memoryId === null ? ["body"] : ["body", "important"]);
  // A memory is sent to the model with every reply: no keys or passwords in it.
  const memory = memoryId !== null && words === undefined ? null : text(words, 500);
  if (memory !== null && hasSaidPassword(memory)) return response(422, { code: "MEMORY_REFUSED", reason: "CREDENTIAL" } satisfies MemoryRefusal);
  if (memoryId === null) return response(201, await port.addMemory(companionId, memory!, retryKey(request, "chat", session.ownerId)));
  if (!(important === undefined ? memory !== null : typeof important === "boolean")) return invalid();
  return response(200, await port.updateMemory(companionId, memoryId, memory, important as boolean | undefined ?? null));
}

export async function templatesRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, response } = call;
  return method === "GET" ? response(200, await port.personaTemplates()) : notFound();
}

export async function skillsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path[3] === "skills") {
    if (path.length === 4) return method === "GET" ? response(200, await port.skills(companionId)) : notFound();
    if (method !== "PUT") return notFound();
    const { enabled } = body(request, ["enabled"]);
    return typeof enabled === "boolean" ? response(200, await port.setSkill(companionId, id(path[4]), enabled)) : invalid();
  }
  if (path.length === 5 && method === "DELETE") return response(200, await port.deleteOwnSkill(companionId, id(path[4])));
  if (!(path.length === 4 && method === "POST") && !(path.length === 5 && method === "PUT")) return notFound();
  const skillId = path.length === 5 ? id(path[4]) : null;
  const skill = ownSkill(request);
  // A skill is an instruction to the model in the Owner's words: the same scan as a persona text.
  for (const field of ["title", "body"] as const) {
    const reason = personaRefusal(skill[field]);
    if (reason !== null) return response(422, { code: "SKILL_REFUSED", field, reason } satisfies SkillRefusal);
  }
  // And once more as the model is told it, title and text on one line: two harmless halves can make an instruction.
  const told = skillLine(skill.title, skill.body);
  if (told === null) return invalid();
  const whole = personaRefusal(told);
  if (whole !== null) return response(422, { code: "SKILL_REFUSED", field: "body", reason: whole } satisfies SkillRefusal);
  return response(skillId === null ? 201 : 200, await port.saveOwnSkill(companionId, skillId, skill.title, skill.body, skill.enabled));
}

export async function sharedSkillsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, url, path, method, response } = call;
  if (path.length === 2 && method === "GET") {
    const companion = url.searchParams.get("companionId"), words = url.searchParams.get("q")?.trim() ?? "";
    if (Array.from(words).length > 40) return invalid();
    return response(200, await port.sharedSkills(companion === null ? null : id(companion), words === "" ? null : words, ...cursor(url)));
  }
  if (path.length === 2 && method === "POST") {
    const sent = body(request, ["companionId", "skillId", "summary"]);
    const companionId = id(sent.companionId), skillId = id(sent.skillId), summary = line(sent.summary, 100);
    // What goes on the shelf is the skill as it is stored now, so that is what is scanned (again), with the new line.
    const own = ((await port.skills(companionId)) as { own?: { id?: unknown; title?: unknown; body?: unknown }[] }).own
      ?.find(skill => typeof skill.id === "string" && skill.id.toLowerCase() === skillId.toLowerCase());
    if (own === undefined || typeof own.title !== "string" || typeof own.body !== "string") return notFound();
    const told = skillLine(own.title, own.body);
    if (told === null) return invalid();
    for (const [field, value] of [["summary", summary], ["title", own.title], ["body", own.body], ["body", told], ["summary", `${own.title} ${summary}`]] as const) {
      const reason = personaRefusal(value);
      if (reason !== null) return response(422, { code: "SKILL_REFUSED", field, reason } satisfies SharedSkillRefusal);
    }
    // The skill may be older than the content rules (the new line is looked at with the request).
    const counted = await admit(port.content, "SKILL", told);
    const shared = await port.shareSkill(companionId, skillId, summary);
    await counted(storedItem(shared));
    return response(201, shared);
  }
  if (path.length === 3 && path[2] === "mine") return method === "GET" ? response(200, await port.mySharedSkills()) : notFound();
  if (path.length === 3) return method === "DELETE" ? response(200, await port.withdrawSharedSkill(id(path[2]))) : notFound();
  if (path.length !== 4 || path[3] !== "report" || method !== "POST") return notFound();
  const { reason, details } = body(request, ["reason", "details"]);
  if (typeof reason !== "string" || !REPORT_REASONS.includes(reason) || !(details === undefined || typeof details === "string")
    || Array.from(details?.trim() ?? "").length > 1000) return invalid();
  return response(200, await port.reportSharedSkill(id(path[2]), reason, details?.trim() ?? ""));
}

export async function worldRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path.length === 4 && method === "GET") return response(200, await port.worldEntries(companionId));
  if (path.length === 5 && method === "DELETE") return response(200, await port.deleteWorldEntry(companionId, id(path[4])));
  if (!(path.length === 4 && method === "POST") && !(path.length === 5 && method === "PUT")) return notFound();
  const entryId = path.length === 5 ? id(path[4]) : null;
  const entry = worldEntry(request);
  // An entry is sent to the model like a persona text: the same scan, on the words and on the text.
  for (const [field, text] of [["keys", entry.keys.join("\n")], ["body", entry.body]] as const) {
    const reason = personaRefusal(text);
    if (reason !== null) return response(422, { code: "WORLD_ENTRY_REFUSED", field, reason } satisfies WorldEntryRefusal);
  }
  return response(entryId === null ? 201 : 200, await port.saveWorldEntry(companionId, entryId, entry.keys, entry.body, entry.enabled));
}

export async function remindersRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path.length === 5) return method === "DELETE" ? response(200, await port.cancelReminder(companionId, id(path[4]))) : notFound();
  return method === "GET" ? response(200, await port.reminders(companionId)) : notFound();
}

export async function personaRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, personaView(await port.persona(companionId)));
  if (method !== "PUT") return notFound();
  const { version, fields } = personaInput(request);
  for (const key of PERSONA_KEYS) {
    const reason = personaRefusal(fields[key] ?? "");
    if (reason !== null) return response(422, { code: "PERSONA_REFUSED", field: key, reason } satisfies PersonaRefusal);
  }
  // Read as it will stand with what is kept of the one there is: a body takes the place of all but the example dialogue (persona_save).
  const { document } = await port.persona(companionId) as { document?: Record<string, unknown> };
  if (aboutChild({ ...(fields.body === undefined ? document : { dialogueExamples: document?.dialogueExamples }), ...fields })) await refuse(port.content, "PERSONA", "MINOR_SEXUAL");
  const counted = await admit(port.content, "PERSONA", textOf(fields), { talk: true });
  const saved = personaView(await port.savePersona(companionId, version, fields));
  await counted(null);
  return response(200, saved);
}
