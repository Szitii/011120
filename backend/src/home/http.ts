/** 小家: mood, what changed, days, badges, the week, and the diary. */
import { hasCredential, hasPromptInjection } from "../base/private-text.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { DiarySettings } from "../../../contracts/chat.ts";
import { invalid, notFound, id, body, retryKey, text, DATE, cursor } from "../base/fields.ts";
import type { Call } from "../base/route.ts";

/** startDate "YYYY-MM-DD" or null; the database checks the day exists, the range and the time zone. */
function anniversary(request: MvpHttpRequest): [string | null, string, number] {
  const { startDate, timeZone, revision } = body(request, ["startDate", "timeZone", "revision"]);
  if (!(startDate === null || (typeof startDate === "string" && DATE.test(startDate)))
    || typeof timeZone !== "string" || timeZone.length < 1 || timeZone.length > 64
    || !Number.isInteger(revision) || (revision as number) < 1 || (revision as number) > 2147483647) return invalid();
  return [startDate as string | null, timeZone, revision as number];
}

function diarySettings(request: MvpHttpRequest): DiarySettings {
  const { frequency, autoWrite, revision } = body(request, ["frequency", "autoWrite", "revision"]);
  if (!["OFF", "RARE", "DAILY", "OFTEN"].includes(frequency as string) || !(autoWrite === undefined || typeof autoWrite === "boolean")
    || !Number.isInteger(revision) || (revision as number) < 1 || (revision as number) > 2147483647) return invalid();
  return { frequency, revision, ...(autoWrite === undefined ? {} : { autoWrite }) } as DiarySettings;
}

export async function moodRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, method, response } = call;
  return method === "GET" ? response(200, await port.companionMood(id(path[2]))) : notFound();
}

export async function homeChangesRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, method, response } = call;
  if (path.length === 4) return method === "GET" ? response(200, await port.homeChanges(id(path[2]))) : notFound();
  return method === "PUT" ? response(200, await port.homeSeen(id(path[2]))) : notFound();
}

export async function daysRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (path[3] === "secret") {
    if (method === "GET") return response(200, await port.secret(companionId));
    if (method !== "PUT") return notFound();
    const { phrase, meaning } = body(request, ["phrase", "meaning"]);
    if (phrase === null) return response(200, await port.saveSecret(companionId, null, null));
    // Told to the model with every one-to-one reply: no keys, passwords or instructions in it.
    const said = text(phrase, 40), means = meaning === undefined || meaning === null ? null : text(meaning, 200);
    if ([said, means ?? ""].some(value => hasCredential(value) || hasPromptInjection(value))) return invalid();
    return response(200, await port.saveSecret(companionId, said, means));
  }
  if (path[3] === "marriage") {
    if (method === "DELETE") return response(200, await port.divorce(companionId));
    if (method !== "PUT") return notFound();
    const { date } = body(request, ["date"]);
    if (typeof date !== "string" || !DATE.test(date)) return invalid();
    return response(200, await port.marry(companionId, date));
  }
  if (path.length === 5) {
    const dayId = id(path[4]);
    if (method === "DELETE") return response(200, await port.deleteDay(companionId, dayId));
    if (method !== "PATCH") return notFound();
    const { title, date } = body(request, ["title", "date"]);
    if (title === undefined && date === undefined) return invalid();
    const named = title === undefined ? null : text(title, 20);
    if (date !== undefined && (typeof date !== "string" || !DATE.test(date))) return invalid();
    if (named !== null && (hasCredential(named) || hasPromptInjection(named))) return invalid();
    return response(200, await port.updateDay(companionId, dayId, named, date === undefined ? null : date as string));
  }
  if (method === "GET") return response(200, await port.days(companionId));
  if (method !== "POST") return notFound();
  const { title, date } = body(request, ["title", "date"]);
  const named = text(title, 20);
  if (typeof date !== "string" || !DATE.test(date) || hasCredential(named) || hasPromptInjection(named)) return invalid();
  return response(201, await port.addDay(companionId, named, date, retryKey(request, "chat", session.ownerId)));
}

export async function badgeWallRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  if (method === "GET") return response(200, await port.badgeWall(id(path[2])));
  if (method !== "PUT") return notFound();
  const shown = body(request, ["public"]).public;
  if (typeof shown !== "boolean") return invalid();
  return response(200, await port.showBadgeWall(id(path[2]), shown));
}

export async function weekRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, url, path, method, response } = call;
  if (method !== "GET") return notFound();
  const from = url.searchParams.get("from");
  if (from !== null && !DATE.test(from)) return invalid();
  return response(200, await port.homeWeek(id(path[2]), from));
}

export async function anniversaryRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.anniversary(companionId));
  if (method === "PUT") return response(200, await port.saveAnniversary(companionId, ...anniversary(request)));
  return notFound();
}

export async function diarySettingsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.diarySettings(companionId));
  if (method === "PUT") return response(200, await port.saveDiarySettings(companionId, diarySettings(request)));
  return notFound();
}

export async function diaryRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, url, path, method, replies, response } = call;
  const companionId = id(path[2]);
  if (path.length === 5) return method === "DELETE" ? response(200, await port.deleteDiary(companionId, id(path[4]))) : notFound();
  if (method === "GET") return response(200, await port.diary(companionId, ...cursor(url)));
  if (method === "POST") return response(200, await replies.writeDiary(companionId, port));
  return notFound();
}
