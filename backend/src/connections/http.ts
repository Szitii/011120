/** How a Companion speaks: the platform, the Owner's own key, or their own agent. */
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import { checkConnection } from "./model.ts";
import type { ConnectionInput, ConnectionSaveResult, CompanionConnection } from "../../../contracts/chat.ts";
import { invalid, notFound, id, body } from "../base/fields.ts";
import type { Call } from "../base/route.ts";

/** The shape of PUT .../connection; the values are checked by checkConnection. */
function connectionInput(request: MvpHttpRequest): ConnectionInput {
  const kind = (request.body as { kind?: unknown } | undefined)?.kind;
  const input = kind === "BYOK" ? body(request, ["kind", "provider", "baseUrl", "model", "apiKey", "consent"])
    : kind === "EXTERNAL" ? body(request, ["kind", "name", "endpoint", "bearerToken", "model", "consent"]) : invalid();
  const strings = kind === "BYOK" ? ["provider", "model", "apiKey"] : ["name", "endpoint", "bearerToken"];
  if (strings.some(key => typeof input[key] !== "string") || typeof input.consent !== "boolean"
    || !(input.baseUrl === undefined || typeof input.baseUrl === "string")
    || (kind === "EXTERNAL" && !(input.model === undefined || input.model === null || typeof input.model === "string"))) return invalid();
  return input as unknown as ConnectionInput;
}

export async function connectionRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, connections, response } = call;
  const companionId = id(path[2]);
  if (method === "GET") return response(200, await port.connectionView(companionId));
  if (method === "DELETE") return response(200, await port.removeConnection(companionId));
  if (method !== "PUT") return notFound();
  // Either a new connection, or the one another Companion of this Owner already has ({ copyFrom, consent }).
  const copyFrom = (request.body as { copyFrom?: unknown } | undefined)?.copyFrom;
  const input = copyFrom === undefined ? connectionInput(request) : body(request, ["copyFrom", "consent"]);
  // Lower case, like every id the routes pass on: the key is sealed to the Companion's id letter for letter.
  const from = copyFrom === undefined ? undefined : id(copyFrom);
  if (from !== undefined && (input.consent !== true || from === companionId)) return invalid();
  if (connections === undefined) return response(501, { code: "CONNECTIONS_UNAVAILABLE" });
  const current = await port.connectionView(companionId) as CompanionConnection; // 404 unless it is the Owner's
  let checked: ReturnType<typeof checkConnection>;
  if (copyFrom === undefined) {
    checked = checkConnection(input as ConnectionInput);
  } else {
    // 404 unless the other Companion is the Owner's too. Its key is opened here and sealed again
    // for this Companion below: it never leaves the server and the Owner does not type it twice.
    const source = await port.connection(from!);
    if (source === null) throw new PostgresPersistenceError("INVALID_STATE", "The other Companion has no connection of its own.");
    checked = { ...source, secret: connections.box.open(source.secret, from!) };
  }
  if (checked === "INVALID_INPUT" || checked === "INVALID_URL") return invalid();
  if (checked === "BLOCKED_ADDRESS") return response(200, { result: "BLOCKED_ADDRESS", connection: current } satisfies ConnectionSaveResult);
  if (!connections.allow(session.ownerId)) return response(429, { code: "TOO_MANY_TESTS" });
  const { result, httpStatus } = await connections.test(checked);
  // The status the Owner's provider or agent answered with tells them what to fix on their side.
  if (result !== "CONNECTED") {
    return response(200, { result, connection: current, ...(httpStatus === undefined ? {} : { httpStatus }) } satisfies ConnectionSaveResult);
  }
  const saved = await port.saveConnection(companionId, { ...checked, secret: connections.box.seal(checked.secret, companionId) },
    // The last 4 characters help the Owner recognise the key; a short one shows nothing, so it is never stored in clear.
    checked.secret.length >= 12 ? checked.secret.slice(-4) : "");
  return response(200, { result, connection: saved as CompanionConnection } satisfies ConnectionSaveResult);
}
