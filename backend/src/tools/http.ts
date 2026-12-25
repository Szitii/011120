/** The tool servers a Companion is connected to. */
import type { MvpHttpResponse } from "../base/http.ts";
import type { ToolConnectRefusal } from "../../../contracts/chat.ts";
import { McpError } from "./mcp.ts";
import { invalid, notFound, id, body } from "../base/fields.ts";
import type { Call } from "../base/route.ts";

/** A tool server's token: 8 to 512 printable characters, no spaces. */
const TOOL_TOKEN = /^[\x21-\x7e]{8,512}$/;

export async function toolsRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, session, port, path, method, tools, response } = call;
  if (path[1] === "tool-servers") return method === "GET" ? response(200, await port.toolServers()) : notFound();
  const companionId = id(path[2]);
  if (path.length === 4) return method === "GET" ? response(200, await port.companionTools(companionId)) : notFound();
  const serverId = id(path[4]);
  if (method === "DELETE") return response(200, await port.removeCompanionTool(companionId, serverId));
  if (method !== "PUT") return notFound();
  if (tools === undefined) return response(501, { code: "TOOLS_UNAVAILABLE" });
  const { token, consent } = body(request, ["token", "consent"]);
  // consent: the Owner was told that the token is kept (sealed) on this server and used to act for them there.
  if (consent !== true || typeof token !== "string" || !TOOL_TOKEN.test(token)) return invalid();
  const offered = ((await port.toolServers()) as { items?: { id?: unknown; url?: unknown }[] }).items
    ?.find(server => typeof server.id === "string" && server.id.toLowerCase() === serverId.toLowerCase());
  if (offered === undefined || typeof offered.url !== "string") return notFound();
  // The same brake as connection tests: this makes the server call out.
  if (!tools.allow(session.ownerId)) return response(429, { code: "TOOL_CONNECT_LIMIT" });
  let listed;
  try {
    listed = await tools.list(new URL(offered.url), token);
  } catch (error) {
    return response(422, { code: "TOOL_CONNECT_FAILED", reason: error instanceof McpError ? error.reason : "UNREACHABLE" } satisfies ToolConnectRefusal);
  }
  return response(200, await port.saveCompanionTool(companionId, serverId, tools.box.seal(token, companionId), token.length >= 12 ? token.slice(-4) : "", listed, offered.url));
}
