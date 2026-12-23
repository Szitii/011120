import { setTimeout as delay } from "node:timers/promises";
import { sha256 } from "../companion-import/canonical.ts";
import { MAX_REPLY_MESSAGES, mergeReplyMessages, asksLong, parseReply, spoken } from "../chat/prompt.ts";
import { SafetyPipeline, screenLocalAgentOutput } from "../chat/safety.ts";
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
  /** Claims whose words asked for a letter or a story: the reply comes without them. Lost on a restart, when only the agent's own marks count. */
  readonly #long = new Set<string>();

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
          // An agent that hung up gets nothing more: a turn claimed for it would be lost for two minutes.
          if (request.gone?.aborted) break;
          const delivery = await port.claim();
          // A turn of its own carries no words of the Owner's to screen (a reminder's note passed the scan when it was set).
          if (delivery?.body === null) return response(200, delivery);
          if (delivery) {
            // The Agent reads the app's marks for a quoted message or a sticker as words, like a model does.
            const scan = safety.scanInput(spoken(delivery.body));
            // Unsafe input is not sent to the external Agent or to any of its tools.
            if (scan.decision === "BLOCK" || scan.decision === "LIMIT") {
              await port.reply(delivery.id, delivery.claimId, sha256(delivery.claimId), [], true);
            } else {
              if (asksLong(scan.sanitized)) {
                if (this.#long.size >= 1_000) this.#long.clear();
                this.#long.add(delivery.claimId);
              }
              return response(200, { ...delivery, body: scan.sanitized });
            }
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
      const output = screenLocalAgentOutput(clean, MAX_RAW_REPLY_CHARS);
      // Leave unsafe turns unsubmitted. The existing lease expires and caps generation at three claims.
      if (!output.text && !output.blocked) return response(422, { code: "CHAT_OUTPUT_UNSAFE" });
      const parsed = parseReply(output.text, agent.companionName, this.#long.has(claimId));
      const messages = "pass" in parsed ? [] : mergeReplyMessages(parsed.messages);
      if (messages.some(text => text.length > MAX_BUBBLE_CHARS)) return response(400, { code: "INVALID_REQUEST" });
      const accepted = await port.reply(id, claimId, hash, messages, output.blocked);
      if (accepted) this.#long.delete(claimId);
      return accepted ? response(200, { accepted: true }) : response(409, { code: "CHAT_CLAIM_STALE" });
    }
    return response(403, { code: "AGENT_KEY_SCOPE" });
  }
}
