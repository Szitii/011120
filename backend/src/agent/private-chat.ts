import { setTimeout as delay } from "node:timers/promises";
import { sha256 } from "../companion-import/canonical.ts";
import { MAX_REPLY_MESSAGES, hasInternalModelLeak, mergeReplyMessages, parseReply } from "../chat/prompt.ts";
import { SafetyPipeline } from "../chat/safety.ts";
import type { AuthenticatedOwnerSession, MvpHttpRequest, MvpHttpResponse } from "../http/types.ts";

/**
 * One turn for the local Agent. reason OWNER: answer the Owner's message in body. GREETING: it may write
 * first (optional). REMINDER: remind the Owner of reminder.note. body is null for the last two.
 */
export interface LocalChatDelivery {
  id: string; claimId: string; chatId: string; body: string | null;
  reason: "OWNER" | "GREETING" | "REMINDER"; reminder: { note: string; dueAt: string } | null;
}
export interface LocalAgentChat {
  ready(): Promise<void>;
  claim(): Promise<LocalChatDelivery | null>;
  reply(id: string, claimId: string, hash: string, bodies: readonly string[], blocked: boolean): Promise<boolean>;
}

const MAX_BUBBLE_CHARS = 2000;
const MAX_RAW_REPLY_CHARS = MAX_REPLY_MESSAGES * MAX_BUBBLE_CHARS;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const safety = new SafetyPipeline();

export class PrivateChatPolls {
  readonly #polling = new Set<string>();

  async handle(request: MvpHttpRequest, path: string, session: AuthenticatedOwnerSession,
    headers: Record<string, string>): Promise<MvpHttpResponse> {
    const response = (status: number, body: unknown) => ({ status, body, headers });
    const agent = session.agent!;
    const port = session.localAgentChat;
    const method = request.method.toUpperCase();
    if (path === "/v0/agent/chat/claim" && method === "POST" && port && agent.scopes.includes("CHAT_RECEIVE")) {
      if (this.#polling.has(agent.keyId) || this.#polling.size >= 256) {
        return { ...response(429, { code: "CHAT_POLL_BUSY" }), headers: { ...headers, "retry-after": "2" } };
      }
      this.#polling.add(agent.keyId);
      try {
        if (agent.scopes.includes("CHAT_REPLY")) await port.ready();
        const deadline = Date.now() + 20_000;
        do {
          const delivery = await port.claim();
          // A turn of its own carries no words of the Owner's to screen (a reminder's note passed the scan when it was set).
          if (delivery?.body === null) return response(200, delivery);
          if (delivery) {
            const scan = safety.scanInput(delivery.body);
            // Unsafe input is not sent to the external Agent or to any of its tools.
            if (scan.decision === "BLOCK" || scan.decision === "LIMIT") {
              await port.reply(delivery.id, delivery.claimId, sha256(delivery.claimId), [], true);
            } else return response(200, { ...delivery, body: scan.sanitized });
          }
          if (Date.now() < deadline) await delay(Math.min(deadline - Date.now(), 750));
        } while (Date.now() < deadline);
        return response(200, null);
      } finally {
        this.#polling.delete(agent.keyId);
      }
    }
    if (path === "/v0/agent/chat/reply" && method === "POST" && port && agent.scopes.includes("CHAT_REPLY")) {
      const { id, claimId, body } = (request.body ?? {}) as { id?: unknown; claimId?: unknown; body?: unknown };
      if (typeof id !== "string" || !uuid.test(id) || typeof claimId !== "string" || !uuid.test(claimId)
        || typeof body !== "string" || !body.trim() || body.length > MAX_RAW_REPLY_CHARS) return response(400, { code: "INVALID_REQUEST" });
      const clean = body.trim();
      const hash = sha256(JSON.stringify([claimId, clean]));
      const parsed = parseReply(clean);
      // Pure DSML, thinking chains, or abnormal tool calls must never be wrapped as a successful SENT reply.
      if ("pass" in parsed) {
        const accepted = await port.reply(id, claimId, hash, [], false);
        return accepted ? response(200, { accepted: true }) : response(409, { code: "CHAT_CLAIM_STALE" });
      }
      const messages = mergeReplyMessages(parsed.messages);
      if (messages.length === 0 || messages.some(text => text.length > MAX_BUBBLE_CHARS)) return response(400, { code: "INVALID_REQUEST" });
      if (messages.some(text => hasInternalModelLeak(text))) {
        const accepted = await port.reply(id, claimId, hash, [], false);
        return accepted ? response(200, { accepted: true }) : response(409, { code: "CHAT_CLAIM_STALE" });
      }
      const scans = messages.map(text => safety.scanOutput(text));
      const safe = scans.map(scan => scan.sanitized.trim());
      const blocked = scans.some(scan => scan.decision === "BLOCK") || safe.some(text => text.length === 0 || text.length > MAX_BUBBLE_CHARS);
      const accepted = await port.reply(id, claimId, hash, blocked ? [] : safe, blocked);
      return accepted ? response(200, { accepted: true }) : response(409, { code: "CHAT_CLAIM_STALE" });
    }
    return response(403, { code: "AGENT_KEY_SCOPE" });
  }
}
