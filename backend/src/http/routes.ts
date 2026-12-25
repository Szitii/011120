/**
 * The routes that work through the Owner's chat port, each answered in its module's own http.ts.
 * Authentication runs in MvpApiBoundary first; every call goes to the database as the signed-in
 * Owner, which checks that the chat and the Companions are theirs.
 *
 *   GET    /v0/chats                                   every chat, most recently active first
 *   POST   /v0/chats                                   { companionIds, title? }  one-to-one or a new group
 *   GET    /v0/chats/{id}?cursor=                      the chat and a page of messages, newest first
 *   DELETE /v0/chats/{id}                              delete the chat and its messages
 *   PUT    /v0/chats/{id}/read                         { messageId }  the Owner has read up to here
 *   GET    /v0/badges                                  every unread count for the tab badges
 *   GET|PUT /v0/companions/{id}/anniversary            the day the Owner and the Companion count from
 *   POST   /v0/chats/{id}/messages                     { body?, mentions?, images?, share? }  send (1 to 4 uploaded pictures, or a community post/comment; then the words may be left out)
 *   POST   /v0/chats/{id}/messages/{messageId}/retry   try a failed reply again
 *   POST   /v0/chats/{id}/messages/{messageId}/recall  take back one of the Owner's own messages (within 24 hours)
 *   POST   /v0/chats/{id}/reports                      { messageIds, reason, details? }  report what a Companion said
 *   POST   /v0/chats/{id}/voice                        { audio, mime, durationMs }  the Owner's voice message
 *   GET    /v0/chats/{id}/messages/{messageId}/audio   a voice message's audio (supports Range)
 *   GET|PUT /v0/companions/{id}/chat-settings          how a Companion takes part, its model and its voice
 *   GET    /v0/chat-models                             the models an Owner can pick
 *   GET    /v0/voices                                  the voices an Owner can pick, their own among them
 *   POST   /v0/voices                                  a voice of their own, cloned from a recording
 *   DELETE /v0/voices/{id}                             delete one of their own
 *   GET    /v0/voices/{id}/sample                      hear one
 *   POST   /v0/companions/{id}/actions                 { action }  a home-room action, kept in the one-to-one chat
 *   GET    /v0/companions/{id}/diary?cursor=           the Companion's diary, newest first
 *   POST   /v0/companions/{id}/diary                   write an entry if one is due (waits for the model)
 *   DELETE /v0/companions/{id}/diary/{entryId}         erase an entry
 *   GET|PUT /v0/companions/{id}/diary-settings         how often it writes
 *   GET|POST /v0/companions/{id}/memories              its long-term memories; { body } adds one
 *   PATCH|DELETE /v0/companions/{id}/memories/{memoryId}  { body?, important? } puts one right; delete it
 *   GET    /v0/export                                  a copy of everything of the Owner's (5 an hour)
 *   GET    /v0/persona-templates                       ready-made characters to start a Companion from
 *   GET    /v0/companions/{id}/skills                  the skills on offer and its own
 *   PUT    /v0/companions/{id}/skills/{skillId}        { enabled }  switch an official skill on or off
 *   POST   /v0/companions/{id}/own-skills              { title, body, enabled? }  a skill of its own
 *   PUT|DELETE /v0/companions/{id}/own-skills/{skillId}  rewrite or delete one
 *   GET    /v0/tool-servers                            the tool servers a Companion can be connected to
 *   GET    /v0/companions/{id}/tools                   what it is connected to, and the tools it may use
 *   PUT    /v0/companions/{id}/tools/{serverId}        { token, consent: true }  connect (the server is asked for its tools first)
 *   DELETE /v0/companions/{id}/tools/{serverId}        disconnect
 *   POST   /v0/chats/{id}/tool-requests/{requestId}    { decision: "CONFIRM" | "DECLINE" }  answer a call the Companion asked to make
 *   GET    /v0/shared-skills?companionId=&q=&cursor=   the shelf of skills Owners shared, newest first
 *   POST   /v0/shared-skills                           { companionId, skillId, summary }  hand in one of a Companion's own skills
 *   GET    /v0/shared-skills/mine                      what the Owner handed in, and the room left
 *   DELETE /v0/shared-skills/{skillId}                 take one back
 *   POST   /v0/shared-skills/{skillId}/report          { reason, details? }  report someone else's
 *   GET|POST /v0/companions/{id}/world-entries         its world book; { keys, body, enabled? } adds an entry
 *   PUT|DELETE /v0/companions/{id}/world-entries/{entryId}  rewrite or delete one
 *   GET    /v0/companions/{id}/reminders               the reminders it still has to deliver
 *   DELETE /v0/companions/{id}/reminders/{reminderId}  cancel one
 *   GET|PUT /v0/companions/{id}/persona                who it is and how it talks, as the Owner wrote it
 *   GET    /v0/features                                what the app may offer (group chats, connections)
 *   GET    /v0/wallet                                  the Owner's credits for platform models
 *   GET    /v0/wallet/entries?cursor=                  what they came from and went for, newest first
 *   GET    /v0/support?cursor=                         the Owner's conversation with the team, newest first, and the unread count
 *   POST   /v0/support/messages                        { body, appVersion?, platform? }  the Owner writes to the team
 *   PUT    /v0/support/read                            { messageId? }  the Owner has read up to that message (without one: everything so far)
 *   POST   /v0/app-errors                              AppErrorInput  the app crashed or met an error it did not expect (errors/report.ts)
 *   GET    /v0/companions/{id}/mood                    its mood now; null: calm, or the switch is off
 *   GET    /v0/companions/{id}/home-changes            up to 3 things that happened since the Owner last looked, and weeklyDue
 *   PUT    /v0/companions/{id}/home-changes/seen       the Owner has seen them
 *   GET    /v0/companions/{id}/week?from=YYYY-MM-DD    one week's numbers (default last week; from must be a Monday)
 *   GET|POST /v0/companions/{id}/days                  在一起, marriages, the Owner's own days and the firsts; { title, date } adds a day of their own
 *   PATCH|DELETE /v0/companions/{id}/days/{dayId}     { title?, date? } changes a day of their own; delete it
 *   PUT|DELETE /v0/companions/{id}/marriage           { date }  marry it; DELETE: divorce, today
 *   GET|PUT /v0/companions/{id}/secret                 { phrase, meaning? }  the phrase only the two of them share (phrase null: none)
 *   GET|PUT /v0/companions/{id}/badges                 its badge wall (earned ones are recorded when read); PUT { public } shows or hides it
 *   PUT|DELETE /v0/push-devices/{installation}         { platform, token, preferences?, mutedChats? }  a phone that gets notifications; DELETE: no more
 *   GET    /v0/covenant                                the community's rules (社区约定) and what the Owner last agreed to
 *   PUT    /v0/covenant/accept                         { version }  agree to the newest version
 *   GET|POST /v0/companions/{id}/agent-keys             keys for the Owner's own agent to check in (agent/heartbeat.ts)
 *   DELETE /v0/companions/{id}/agent-keys/{keyId}      revoke one
 *   GET|PUT|DELETE /v0/companions/{id}/connection      how it speaks: the platform, the Owner's own key, or own agent
 *                                                      (PUT { copyFrom } takes over another of the Owner's Companions' connection)
 *   DELETE /v0/companions/{id}                         delete the Companion and what was private to it
 *   PUT    /v0/owner/avatar, /v0/companions/{id}/avatar { avatar }  a built-in avatar ("preset:<id>"), an uploaded one ("upload:<file>") or null
 *   GET|PUT /v0/owner/city                            { city }  the Owner's city (所在城市), for the weather; null forgets it
 *   PUT    /v0/owner/time-zone                        { timeZone }  the one the Owner's phone is set to: the clock their Companions live by
 *   GET|PUT /v0/owner/birth-date                      { birthDate }  the Owner's birth date, set once (未成年人保护 in 私信)
 *   GET    /v0/cities?q=                              up to 5 places by that name, for picking the city (chat/weather.ts)
 *   DELETE /v0/account                                 close the account (needs a sign-in from the last 10 minutes)
 *   GET|POST /v0/dms, GET|POST /v0/dms/{id}/messages, PUT .../read, POST .../accept|decline, POST /v0/dms/messages/{id}/report
 *                                                      私信 between people (contracts/dms.ts); 403 DMS_OFF while the switch is off
 *
 * POST /v0/chats, POST .../messages, POST .../voice, POST .../actions, POST /v0/support/messages and POST .../days need an Idempotency-Key. After a send, a retry, or a read
 * while replies are on the way, the replies are written in the background (chat/replies.ts).
 */
import type { AuthenticatedOwnerSession } from "../base/session.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { ChatCatalog } from "../chat/models.ts";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import type { ChatReplies } from "../chat/replies.ts";
import type { Call } from "../base/route.ts";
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

export async function handleOwnerRequest(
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
