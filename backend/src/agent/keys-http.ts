/** The keys the Owner's own agent checks in with (heartbeat.ts). */
import type { MvpHttpResponse } from "../base/http.ts";
import { newAgentToken } from "./session.ts";
import { AGENT_SCOPES, type AgentScope } from "../chat/port.ts";
import { invalid, notFound, id, header, body, retryKey, text } from "../base/fields.ts";
import type { Call } from "../base/route.ts";

export async function agentKeysRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, connections, response } = call;
  const companionId = id(path[2]);
  if (path.length === 5) {
    const keyId = id(path[4]);
    if (method === "DELETE") return response(200, await port.revokeAgentKey(companionId, keyId));
    if (method === "POST" && port.rotateAgentKey) {
      if (request.body !== undefined) return invalid();
      const { token, hash } = newAgentToken();
      const key = await port.rotateAgentKey(companionId, keyId, hash) as Record<string, unknown>;
      return response(201, { ...key, token });
    }
    if (method !== "PUT" || !port.updateAgentKey) return notFound();
    const { scopes } = body(request, ["scopes"]);
    if (!Array.isArray(scopes) || !scopes.includes("LOCAL_BINDING")
      || scopes.some(scope => !(AGENT_SCOPES as readonly unknown[]).includes(scope))) return invalid();
    return response(200, await port.updateAgentKey(companionId, keyId, scopes as AgentScope[]));
  }
  if (method === "GET") return response(200, await port.agentKeys(companionId));
  if (method !== "POST") return notFound();
  const input = body(request, ["name", "days", "scopes"]);
  const days = input.days === undefined ? 30 : input.days;
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > 365) return invalid();
  // Read only unless the Owner asks for more: COMMUNITY_DRAFT lets the agent hand in posts.
  const scopes = input.scopes === undefined ? ["COMMUNITY_READ"] : input.scopes;
  if (!Array.isArray(scopes) || scopes.length < 1 || scopes.some(scope => !(AGENT_SCOPES as readonly unknown[]).includes(scope))) return invalid();
  // With an Idempotency-Key the token is made from it, so a retry whose first answer got lost is told the same
  // one again (agent_key_create, migration 0147). Nothing is kept for that, and without the server's secret
  // nobody can work the token out. A server without that secret makes a new key each time.
  const again = header(request, "idempotency-key") === undefined ? undefined : retryKey(request, "chat", session.ownerId);
  const { token, hash } = again === undefined || connections === undefined ? newAgentToken()
    : newAgentToken(connections.box.derive(`agent-key/${companionId}/${again}`));
  const key = await port.createAgentKey(companionId, text(input.name, 40), hash, days as number,
    [...new Set(scopes as AgentScope[])]) as Record<string, unknown>;
  // The only time the token is shown (and again to the same request).
  return response(201, { ...key, token });
}
