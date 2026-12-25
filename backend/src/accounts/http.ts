/** The Owner's account: birth date, avatar, city, phone, credits, the team, the covenant, a copy of everything, and closing it. */
import { hasCredential, hasPromptInjection } from "../base/private-text.ts";
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { CityList, OwnerCity, PlatformFeatures } from "../../../contracts/chat.ts";
import { minAppVersion, VERSION } from "../version.ts";
import { MAX_CITY_CHARS, MAX_QUERY_CHARS, knownZone } from "../chat/weather.ts";
import { appErrorReport } from "../errors/report.ts";
import { UUID, invalid, notFound, id, body, retryKey, text, line, cursor, type Call } from "../base/route.ts";

/** 意见反馈: one message of up to 2000 characters; the App may say which build and system it is. */
const FEEDBACK_CHARS = 2000;
const FEEDBACK_PLATFORMS: readonly string[] = ["IOS", "ANDROID", "WEB"];

/** The app's own name for one installation on one phone. */
const INSTALLATION = /^[A-Za-z0-9_-]{8,64}$/;
/** An Expo push token: "ExponentPushToken[...]" (also written "ExpoPushToken[...]"). */
const PUSH_TOKEN = /^Expo(?:nent)?PushToken\[[^\]\s]{1,200}\]$/;
const PUSH_PREFERENCES = ["messages", "communityInteractions", "companionActivity"] as const;
/** Chats and private conversations one phone may have muted. */
const MUTED_CHATS = 200;
type PushRefusal = "INVALID_PUSH_DEVICE" | "INVALID_PUSH_TOKEN";

/** A phone's registration for notifications, or which part of it is wrong. A preference (or `mutedChats`) left out is null: keep what it was. */
function pushDevice(request: MvpHttpRequest):
  { platform: string; token: string; preferences: Record<typeof PUSH_PREFERENCES[number], boolean | null>; mutedChats: string[] | null } | PushRefusal {
  let input: Record<string, unknown>;
  try { input = body(request, ["platform", "token", "preferences", "mutedChats"]); } catch { return "INVALID_PUSH_DEVICE"; }
  const { platform, token, preferences = {}, mutedChats = null } = input;
  if ((platform !== "ios" && platform !== "android") || typeof preferences !== "object" || preferences === null || Array.isArray(preferences)
    || Object.entries(preferences).some(([key, value]) => !(PUSH_PREFERENCES as readonly string[]).includes(key) || typeof value !== "boolean")
    || (mutedChats !== null && !(Array.isArray(mutedChats) && mutedChats.length <= MUTED_CHATS && mutedChats.every(one => typeof one === "string" && UUID.test(one))))) {
    return "INVALID_PUSH_DEVICE";
  }
  if (typeof token !== "string" || !PUSH_TOKEN.test(token)) return "INVALID_PUSH_TOKEN";
  const wanted = preferences as Partial<Record<typeof PUSH_PREFERENCES[number], boolean>>;
  return { platform, token, mutedChats, preferences: { messages: wanted.messages ?? null,
    communityInteractions: wanted.communityInteractions ?? null, companionActivity: wanted.companionActivity ?? null } };
}

/**
 * A built-in avatar (the app owns the pictures and maps the id to one), or a file the Owner
 * uploaded to "avatar/" in the Storage bucket "media". The database checks again, and that the file is theirs.
 */
const AVATAR = /^(?:preset:[a-z0-9][a-z0-9_-]{0,39}|upload:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp))$/;
/** Closing the account asks for a sign-in this recent: long enough to type a password and confirm. */
const FRESH_SIGN_IN_MS = 10 * 60 * 1000;

/**
 * PUT /v0/owner/city: one of the picker's places, or null. The name is told to the Companion, so it
 * gets the same scan as the phrase; the database checks the ranges again.
 */
/** PUT /v0/owner/birth-date: { birthDate: "YYYY-MM-DD" }, a real day (the database checks the range). */
function birthDate(request: MvpHttpRequest): string {
  const { birthDate: value } = body(request, ["birthDate"]);
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid();
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : invalid();
}

function ownerCity(request: MvpHttpRequest): OwnerCity | null {
  const { city } = body(request, ["city"]);
  if (city === null) return null;
  if (!city || typeof city !== "object" || Array.isArray(city)) return invalid();
  const { name, latitude, longitude, timeZone, ...rest } = city as Record<string, unknown>;
  const named = line(name, MAX_CITY_CHARS);
  const degrees = (value: unknown, limit: number) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
  if (Object.keys(rest).length > 0 || hasCredential(named) || hasPromptInjection(named) || !degrees(latitude, 90) || !degrees(longitude, 180)
    || typeof timeZone !== "string" || timeZone.length < 1 || timeZone.length > 64 || !knownZone(timeZone)) return invalid();
  return { name: named, latitude: latitude as number, longitude: longitude as number, timeZone };
}

/** PUT /v0/owner/time-zone: an IANA name; the database checks it too, when it is a new one. */
function ownerTimeZone(request: MvpHttpRequest): string {
  const { timeZone } = body(request, ["timeZone"]);
  return typeof timeZone === "string" && timeZone.length >= 1 && timeZone.length <= 64 && knownZone(timeZone) ? timeZone : invalid();
}

export async function birthDateRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, method, response } = call;
  if (method === "GET") return response(200, await port.ownerBirthDate());
  if (method !== "PUT") return notFound();
  const date = birthDate(request);
  try {
    const { refused, ...saved } = await port.saveOwnerBirthDate(date) as { refused?: unknown };
    // Adults only (the operators' switch): a date that makes the Owner under 18 is kept and refuses them from then on.
    return refused === "UNDERAGE" ? response(403, { code: "UNDERAGE" }) : response(200, saved);
  } catch (error) {
    if (error instanceof PostgresPersistenceError && error.message === "birth date set") return response(409, { code: "BIRTH_DATE_SET" });
    throw error;
  }
}

export async function avatarRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  if (method !== "PUT") return notFound();
  const { avatar } = body(request, ["avatar"]);
  if (!(avatar === null || (typeof avatar === "string" && AVATAR.test(avatar)))) return invalid();
  return response(200, await port.saveAvatar(path[1] === "owner" ? null : id(path[2]), avatar));
}

export async function cityRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, url, path, method, replies, response } = call;
  if (path[1] === "owner") {
    if (method === "GET") return response(200, await port.ownerCity());
    return method === "PUT" ? response(200, await port.saveOwnerCity(ownerCity(request))) : notFound();
  }
  if (method !== "GET") return notFound();
  const query = text(url.searchParams.get("q") ?? "", MAX_QUERY_CHARS);
  const weather = replies.weather;
  if (weather === undefined || (await port.features() as { companionWeather?: unknown }).companionWeather !== true) {
    return response(503, { code: "WEATHER_UNAVAILABLE" });
  }
  const items = await weather.search(query).catch(() => undefined);
  return items === undefined ? response(503, { code: "WEATHER_UNAVAILABLE" }) : response(200, { items } satisfies CityList);
}

export async function timeZoneRoute({ request, port, method, response }: Call): Promise<MvpHttpResponse> {
  if (method !== "PUT") return notFound();
  await port.saveOwnerTimeZone(ownerTimeZone(request));
  return response(204, undefined);
}

export async function pushRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, response } = call;
  // Answers as the app's push code expects them (PR #103): 204 with nothing in it, or 400 saying which part was wrong.
  const installation = path[2]!;
  if (!INSTALLATION.test(installation)) return response(400, { code: "INVALID_PUSH_DEVICE" satisfies PushRefusal });
  if (method === "DELETE") {
    await port.removePushDevice(installation);
    return response(204, undefined);
  }
  if (method !== "PUT") return notFound();
  const device = pushDevice(request);
  if (typeof device === "string") return response(400, { code: device });
  await port.savePushDevice(installation, device.platform, device.token, device.preferences, device.mutedChats);
  if (session.signInId !== undefined) await port.signPushDevice?.(installation, session.signInId);
  return response(204, undefined);
}

export async function walletRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, path, url, method, response } = call;
  if (method !== "GET") return notFound();
  if (path.length === 2) return response(200, await port.wallet());
  const before = url.searchParams.get("cursor");
  return before === null || (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(before) && Number.isFinite(Date.parse(before))) ? response(200, await port.walletEntries(before)) : invalid();
}

export async function appErrorsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, method, response } = call;
  if (method !== "POST") return notFound();
  const report = appErrorReport(body(request, ["fatal", "message", "stack", "screen", "appVersion", "platform", "osVersion", "at"]));
  return report === null ? invalid() : response(202, { accepted: await port.addAppError(report) });
}

export async function supportRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, url, path, method, response } = call;
  if (path.length === 2) return method === "GET" ? response(200, await port.support(...cursor(url))) : notFound();
  if (path[2] === "read") {
    if (method !== "PUT") return notFound();
    // Older apps send nothing: everything up to now.
    const { messageId } = request.body === undefined || request.body === null ? {} as Record<string, unknown> : body(request, ["messageId"]);
    return response(200, await port.readSupport(messageId === undefined || messageId === null ? null : id(messageId as string)));
  }
  if (method !== "POST") return notFound();
  const { body: message, appVersion, platform } = body(request, ["body", "appVersion", "platform"]);
  if (!(appVersion === undefined || appVersion === null || (typeof appVersion === "string" && Array.from(appVersion.trim()).length <= 40))
    || !(platform === undefined || platform === null || FEEDBACK_PLATFORMS.includes(platform as string))) return invalid();
  return response(201, await port.sendSupport(text(message, FEEDBACK_CHARS), typeof appVersion === "string" ? appVersion.trim() || null : null,
    (platform as string | undefined) ?? null, retryKey(request, session.ownerId)));
}

export async function covenantRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, response } = call;
  if (path.length === 2) return method === "GET" ? response(200, await port.covenant()) : notFound();
  if (method !== "PUT") return notFound();
  const { version } = body(request, ["version"]);
  if (!(typeof version === "number" && Number.isInteger(version) && version >= 1 && version <= 1_000_000)) return invalid();
  return response(200, await port.acceptCovenant(version));
}

export async function featuresRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, replies, connections, tools, response } = call;
  if (method !== "GET") return notFound();
  const switches = await port.features() as Omit<PlatformFeatures, "connections">;
  // Tools: the operators' switch, on a server that can seal an Owner's token for a tool server.
  const oldest = minAppVersion();
  return response(200, { ...switches, voiceInput: switches.voiceInput === true && replies.voices?.listening === true,
    voiceClone: switches.voiceClone === true && replies.voices?.cloning === true,
    companionTools: switches.companionTools === true && tools !== undefined,
    companionWeather: switches.companionWeather === true && replies.weather !== undefined,
    aiCompanionImport: true,
    connections: connections !== undefined, version: VERSION, ...(oldest === undefined ? {} : { minAppVersion: oldest }) } satisfies PlatformFeatures);
}

export async function accountRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, method, response } = call;
  if (method !== "DELETE") return notFound();
  if (request.body !== undefined) return invalid();
  // Whoever holds an unlocked phone must not be able to do this: the password, typed just now.
  if (session.signedInAt === undefined || Date.now() - session.signedInAt > FRESH_SIGN_IN_MS) {
    return response(403, { code: "SIGN_IN_AGAIN" });
  }
  return response(200, await port.closeAccount());
}

export async function exportRoute(call: Call): Promise<MvpHttpResponse> {
  const { port, method, response } = call;
  if (method !== "GET") return notFound();
  const copy = await port.exportAccount();
  // Already JSON, and possibly large: it goes out as the bytes it is.
  return copy === null ? response(429, { code: "EXPORT_LIMIT" }) : response(200, Buffer.from(copy, "utf8"));
}
