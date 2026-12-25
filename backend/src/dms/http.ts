import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { AuthenticatedOwnerSession } from "../http/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { ChatShareInput } from "../../../contracts/chat.ts";
import type { ChatPort } from "../chat/port.ts";
import { SafetyPipeline } from "../chat/safety.ts";
import { invalid, notFound, id, body, sentShare, REPORT_REASONS, retryKey, text, cursor } from "../base/route.ts";

/**
 * The models the platform offers: enabled in the catalog with a key configured. One the operators
 * switched off for now stays listed as not available, so a Companion that chose it still shows it.
 */
/**
 * 私信 words: 1 to 1000 characters, through the same safety scan as the community text Companions
 * write, except that telephone numbers and e-mail addresses are sent as written (the product
 * owner's decision: people may swap contacts in private).
 */
const DM_CHARS = 1000;
const dmSafety = new SafetyPipeline();
/** What the database says no with, and how the app is told (the rest is answered as everywhere). */
const DM_REFUSALS: readonly (readonly [string, number, string])[] = [
  ["user dms off", 403, "DMS_OFF"], ["dm unavailable", 403, "DM_UNAVAILABLE"], ["dm request pending", 409, "DM_REQUEST_PENDING"],
  ["dm message limit reached", 429, "DM_LIMIT"], ["dm new conversation limit reached", 429, "DM_LIMIT"],
  ["too many dm reports today", 429, "REPORT_LIMIT"], ["shared item not found", 404, "SHARE_UNAVAILABLE"],
  ["dm minor protected", 403, "DM_MINOR_PROTECTED"],
];

/**
 * /v0/dms...: 私信 between people (contracts/dms.ts). Off (the operators' switch USER_DMS): every
 * route answers 403 DMS_OFF, whatever it is asked.
 */
export async function dmRoute(request: MvpHttpRequest, session: AuthenticatedOwnerSession, port: ChatPort, url: URL, path: string[],
  response: (status: number, payload: unknown) => MvpHttpResponse): Promise<MvpHttpResponse> {
  if ((await port.features() as { userDms?: unknown }).userDms !== true) return response(403, { code: "DMS_OFF" });
  const method = request.method.toUpperCase();
  const [, , first, part, last] = path;
  /** The words and the share of a message: either may be left out, not both. */
  const message = (input: Record<string, unknown>): [string | null, ChatShareInput | null] | MvpHttpResponse => {
    const share = sentShare(input.share) ?? null;
    if (share !== null && (input.body === undefined || (typeof input.body === "string" && input.body.trim() === ""))) return [null, share];
    const words = text(input.body, DM_CHARS);
    // Only a refusal counts: the masked copy (telephone numbers, e-mail addresses) is not what is sent.
    return dmSafety.scanOutput(words).decision === "BLOCK" ? response(422, { code: "DM_CONTENT_BLOCKED" }) : [words, share];
  };
  try {
    if (path.length === 2 && method === "GET") {
      const box = url.searchParams.get("box") ?? "inbox";
      if (box !== "inbox" && box !== "requests") return invalid();
      return response(200, await port.dmList(box === "inbox" ? "INBOX" : "REQUESTS", ...cursor(url)));
    }
    if (path.length === 2 && method === "POST") {
      const input = body(request, ["recipientId", "body", "share"]);
      const recipient = id(input.recipientId);
      const sent = message(input);
      if (!Array.isArray(sent)) return sent;
      return response(201, await port.dmStart(recipient, sent[0], sent[1], retryKey(request, session.ownerId)));
    }
    if (path.length === 5 && first === "messages" && last === "report" && method === "POST") {
      const input = body(request, ["reason", "details"]);
      const reason = typeof input.reason === "string" && REPORT_REASONS.includes(input.reason) ? input.reason : invalid();
      const details = input.details === undefined || input.details === "" ? "" : text(input.details, 1000);
      return response(201, await port.dmReport(id(path[3]), reason, details));
    }
    if (path.length !== 4) return notFound();
    const conversation = id(first);
    if (part === "messages" && method === "GET") return response(200, await port.dmMessages(conversation, ...cursor(url)));
    if (part === "messages" && method === "POST") {
      const sent = message(body(request, ["body", "share"]));
      if (!Array.isArray(sent)) return sent;
      return response(201, await port.dmSend(conversation, sent[0], sent[1], retryKey(request, session.ownerId)));
    }
    if (part === "read" && method === "PUT") {
      const { messageId } = request.body === undefined ? {} : body(request, ["messageId"]);
      return response(200, await port.dmRead(conversation, messageId === undefined || messageId === null ? null : id(messageId)));
    }
    if ((part === "accept" || part === "decline") && method === "POST") {
      if (request.body !== undefined) return invalid();
      return response(200, await port.dmAnswer(conversation, part === "accept"));
    }
    return notFound();
  } catch (error) {
    const known = error instanceof PostgresPersistenceError ? DM_REFUSALS.find(([words]) => words === error.message) : undefined;
    if (known) return response(known[1], { code: known[2] });
    throw error;
  }
}
