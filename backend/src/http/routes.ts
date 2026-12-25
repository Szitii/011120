import type { AuthenticatedOwnerSession } from "./types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { ChatCatalog } from "../chat/models.ts";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import type { ChatReplies } from "../chat/replies.ts";
import { type Call } from "../base/route.ts";
import { deleteCompanionRoute, modelsRoute, settingsRoute, memoriesRoute, templatesRoute, skillsRoute, sharedSkillsRoute, worldRoute, remindersRoute, personaRoute } from "../companions/http.ts";
import { voicesRoute } from "../chat/voices-http.ts";
import { moodRoute, homeChangesRoute, daysRoute, badgeWallRoute, weekRoute, anniversaryRoute, diarySettingsRoute, diaryRoute } from "../home/http.ts";
import { dmRoute } from "../dms/http.ts";
import { birthDateRoute, avatarRoute, cityRoute, timeZoneRoute, pushRoute, walletRoute, appErrorsRoute, supportRoute, covenantRoute, featuresRoute, accountRoute, exportRoute } from "../accounts/http.ts";
import { badgesRoute, actionsRoute, chatsRoute } from "../chat/http.ts";
import { connectionRoute } from "../connections/http.ts";
import { agentKeysRoute } from "../agent/keys-http.ts";
import { toolsRoute } from "../tools/http.ts";

/** The path after /v0/ as a pattern: `:id` is any one part (the route checks that it is an id), the rest is a regular expression. */
const at = (pattern: string): RegExp => new RegExp(`^(?:${pattern.replaceAll(":id", "[^/]*")})$`);

/**
 * Every path this file answers, and the route that does. A path listed here is answered here whatever
 * the method (the route says 404 for one it does not take), except where a method is named: then
 * only that method is this file's. No path fits two lines.
 */
const ROUTES: readonly (readonly [path: RegExp, route: (call: Call) => Promise<MvpHttpResponse>, method?: string])[] = [
  [at("chats(/.*)?"), chatsRoute],
  [at("dms(/.*)?"), call => dmRoute(call.request, call.session, call.port, call.url, call.path, call.response)],
  [at("companions/:id"), deleteCompanionRoute, "DELETE"],
  [at("companions/:id/chat-settings"), settingsRoute],
  [at("companions/:id/persona"), personaRoute],
  [at("companions/:id/connection"), connectionRoute],
  [at("companions/:id/agent-keys(/:id)?"), agentKeysRoute],
  [at("companions/:id/actions"), actionsRoute],
  [at("companions/:id/diary(/:id)?"), diaryRoute],
  [at("companions/:id/diary-settings"), diarySettingsRoute],
  [at("companions/:id/memories(/:id)?"), memoriesRoute],
  [at("companions/:id/reminders(/:id)?"), remindersRoute],
  [at("companions/:id/world-entries(/:id)?"), worldRoute],
  [at("companions/:id/(skills|own-skills)(/:id)?"), skillsRoute],
  [at("tool-servers|companions/:id/tools(/:id)?"), toolsRoute],
  [at("shared-skills(/:id){0,2}"), sharedSkillsRoute],
  [at("persona-templates"), templatesRoute],
  [at("companions/:id/anniversary"), anniversaryRoute],
  [at("companions/:id/(days(/:id)?|marriage|secret)"), daysRoute],
  [at("companions/:id/mood"), moodRoute],
  [at("companions/:id/home-changes(/seen)?"), homeChangesRoute],
  [at("companions/:id/week"), weekRoute],
  [at("companions/:id/badges"), badgeWallRoute],
  [at("badges"), badgesRoute],
  [at("owner/avatar|companions/:id/avatar"), avatarRoute],
  [at("owner/city|cities"), cityRoute],
  [at("owner/time-zone"), timeZoneRoute],
  [at("owner/birth-date"), birthDateRoute],
  [at("chat-models"), modelsRoute],
  [at("voices(/:id(/sample)?)?"), voicesRoute],
  [at("features"), featuresRoute],
  [at("wallet(/entries)?"), walletRoute],
  [at("support(/(messages|read))?"), supportRoute],
  [at("app-errors"), appErrorsRoute],
  [at("covenant(/accept)?"), covenantRoute],
  [at("push-devices/:id"), pushRoute],
  [at("export"), exportRoute],
  [at("account"), accountRoute],
];

export async function handleChatRequest(
  request: MvpHttpRequest, session: AuthenticatedOwnerSession, traceId: string, replies: ChatReplies, catalog?: ChatCatalog,
  connections?: Connections, tools?: Tools,
): Promise<MvpHttpResponse | undefined> {
  const url = new URL(request.url, "https://chat.invalid");
  const path = url.pathname.replace(/\/$/, "").split("/").slice(1); // ["v0", ...]
  const method = request.method.toUpperCase();
  const rest = path.slice(1).join("/");
  const route = path[0] !== "v0" ? undefined
    : ROUTES.find(([pattern, , only]) => pattern.test(rest) && (only === undefined || only === method))?.[1];
  if (route === undefined) return undefined;
  const port = session.chat;
  const response = (status: number, payload: unknown): MvpHttpResponse => ({
    status, body: payload, headers: { "content-type": "application/json", "cache-control": "no-store", "x-trace-id": traceId },
  });
  if (!port) return response(501, { code: "CHAT_UNAVAILABLE" });
  return route({ request, session, port, url, path, method, traceId, replies, catalog, connections, tools, response });
}
