import { setTimeout as delay } from "node:timers/promises";
import { sha256 } from "../base/canonical.ts";
import { maskCredentials } from "../base/private-text.ts";
import { agentReadingRules, standingRules } from "../chat/prompt/rules.ts";
import { MAX_REPLY_MESSAGES, mergeReplyMessages, asksLong, parseReply } from "../chat/prompt/answer.ts";
import { type Said, spoken, toldToAgent } from "../chat/prompt/context.ts";
import { splitCrisis } from "../chat/prompt/marks.ts";
import { promptLines, usablePromptTexts } from "../chat/prompt-texts.ts";
import { screenLocalAgentOutput } from "../chat/safety.ts";
import { crisisSignal } from "../chat/crisis.ts";
import { CARING_WAY_OUT, contentOf, stops, wayOut } from "../content/guard.ts";
import type { Setting } from "../content/rules.ts";
import type { AuthenticatedOwnerSession } from "../http/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";

/** What the database tells of a message besides its text (local_agent_said): the Agent gets it as words in the text. */
interface Extras { action?: Said["action"]; images?: readonly { description: string | null }[] | null; share?: Said["share"] }
/** One message of the talk before a turn. */
export interface LocalChatLine extends Extras { from: "OWNER" | "COMPANION"; text: string; at: string }
/**
 * One turn for the local Agent. reason OWNER: answer the Owner's message (or home-room action) in body. GREETING: it may write
 * first (optional). REMINDER: remind the Owner of reminder.note. body is null for the last two.
 * history: what was said before it, oldest first, for an Agent that was started again.
 * rules (added to it here): what holds for whoever answers the Owner, a sentence each (standingRules):
 * the truth about being an AI, what is never written and, when what was just said calls for it, how to
 * answer someone in a crisis. With every turn, because a crisis can come in the middle of a session.
 */
export interface LocalChatDelivery extends Extras {
  id: string; claimId: string; chatId: string; body: string | null;
  reason: "OWNER" | "GREETING" | "REMINDER"; reminder: { note: string; dueAt: string } | null;
  history: readonly LocalChatLine[];
}
export interface LocalAgentChat {
  ready(): Promise<void>;
  claim(): Promise<LocalChatDelivery | null>;
  reply(id: string, claimId: string, hash: string, bodies: readonly string[], blocked: boolean): Promise<boolean>;
  /** What the content rules read a reply against: the persona and what was said before. Left out by test stand-ins. */
  setting?(id: string): Promise<Setting>;
  /** The operators' wording of what a model is told (prompt-texts.ts), as the database has it. */
  promptTexts?(): Promise<unknown>;
}

const MAX_BUBBLE_CHARS = 2000;
const MAX_RAW_REPLY_CHARS = MAX_REPLY_MESSAGES * MAX_BUBBLE_CHARS;
/** The talk before a turn, at most this many characters of it, the newest. */
const MAX_HISTORY_CHARS = 12_000;
/** Agents waiting for a message at the same time, on this server. */
const MAX_POLLS = 256;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

/** A message as the prompts know one. Nobody looks at the pictures of a chat the platform does not answer: one without a description will not get one. */
const said = (from: LocalChatLine["from"], body: string, { action, images, share }: Extras): Said => ({ companionId: from === "OWNER" ? null : "self", body,
  action: action ?? null, share: share ?? null, images: (images ?? []).map(({ description }) => ({ path: "", description, tries: 2 })) });

/** The talk before a turn as the Agent gets it: handed over like the message itself, the newest that fits. */
function recent(history: readonly LocalChatLine[]): LocalChatLine[] {
  const kept: LocalChatLine[] = [];
  let room = MAX_HISTORY_CHARS;
  for (const line of [...history].reverse()) {
    const text = maskCredentials(toldToAgent(said(line.from, line.text, line)));
    room -= text.length;
    if (room < 0) break;
    kept.unshift({ from: line.from, text, at: line.at });
  }
  return kept;
}

/** The rules that go with a turn. What cannot be read now (the operators' wording, a switch) is as built in: the turn is claimed and must be handed over. */
async function rulesFor(delivery: LocalChatDelivery, session: AuthenticatedOwnerSession): Promise<string[]> {
  const [texts, noExplicit] = await Promise.all([session.localAgentChat?.promptTexts?.().catch(() => undefined), contentOf(session)?.sexualBlock().catch(() => false)]);
  const before = delivery.history.map(line => ({ companionId: line.from === "OWNER" ? null : "self", body: line.text, sentAt: line.at }));
  const now = new Date();
  const shown = [...delivery.history.map(line => said(line.from, line.text, line)), said("OWNER", delivery.body ?? "", delivery)];
  return [...agentReadingRules(shown), ...standingRules({ companion: { companionId: "self" }, noExplicit: noExplicit === true, reach: delivery.body === null ? { kind: "GREETING" } : null,
    history: delivery.body === null ? before : [...before, { companionId: null, body: delivery.body, sentAt: now.toISOString() }] }, usablePromptTexts(texts), now)];
}

export class PrivateChatPolls {
  readonly #polling = new Set<string>();
  /** Claims whose words asked for a letter or a story: the reply comes without them. Lost on a restart, when only the agent's own marks count. */
  readonly #long = new Set<string>();
  /**
   * What a reply the content rules stop gives way to, where that is not the usual way out: nothing for a
   * turn of the Companion's own, which nobody waits for (a reminder is then delivered in plain words by
   * local_agent_reply), and for an Owner in a crisis a caring line, with the help lines after it when the
   * sign was clear. They get that too when the Agent has no answer, or one that is no answer to send
   * (as from the platform's models, chat/replies.ts). Lost on a restart like the above.
   */
  readonly #instead = new Map<string, readonly string[]>();

  async handle(request: MvpHttpRequest, path: string, session: AuthenticatedOwnerSession,
    headers: Record<string, string>): Promise<MvpHttpResponse> {
    const response = (status: number, body: unknown) => ({ status, body, headers });
    const agent = session.agent!;
    const port = session.localAgentChat;
    const method = request.method.toUpperCase();
    if (path === "/v0/agent/chat/claim" && method === "POST" && port && agent.scopes.includes("CHAT_RECEIVE")) {
      // Two reasons to come back later: this key is waiting already (two connectors with one key), or the server has all it takes.
      if (this.#polling.has(agent.keyId)) return { ...response(429, { code: "CHAT_POLL_BUSY" }), headers: { ...headers, "retry-after": "2" } };
      if (this.#polling.size >= MAX_POLLS) return { ...response(429, { code: "CHAT_POLL_FULL" }), headers: { ...headers, "retry-after": "15" } };
      this.#polling.add(agent.keyId);
      try {
        if (agent.scopes.includes("CHAT_REPLY")) await port.ready();
        const deadline = Date.now() + 20_000;
        do {
          // An agent that hung up gets nothing more: a turn claimed for it would be lost for two minutes.
          if (request.gone?.aborted) break;
          const delivery = await port.claim();
          // What the Agent gets of it, whatever else the database told.
          const turn = delivery && { id: delivery.id, claimId: delivery.claimId, chatId: delivery.chatId, reason: delivery.reason, reminder: delivery.reminder,
            history: recent(delivery.history), rules: await rulesFor(delivery, session) };
          // A turn of its own carries no words of the Owner's.
          if (delivery?.body === null) {
            this.#giveWay(delivery.claimId, []);
            return response(200, { ...turn, body: null });
          }
          if (delivery) {
            // The Owner's own words to their own Agent: handed over as they were said, keys and passwords
            // masked. The app's marks for a quoted message or a sticker read as words, like for a model, and
            // so do a picture, a shared post and a home-room action. (Only the Owner's own words ask for a letter.)
            const body = maskCredentials(toldToAgent(said("OWNER", delivery.body, delivery)));
            if (asksLong(maskCredentials(spoken(delivery.body)))) {
              if (this.#long.size >= 1_000) this.#long.clear();
              this.#long.add(delivery.claimId);
            }
            const crisis = crisisSignal(delivery.body);
            if (crisis !== null) {
              const help = crisis.level === "HIGH" ? promptLines(usablePromptTexts(await port.promptTexts?.().catch(() => undefined)), "CRISIS_HELP").join("\n") : "";
              this.#giveWay(delivery.claimId, [CARING_WAY_OUT, ...(help === "" ? [] : [help])]);
            }
            return response(200, { ...turn, body });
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
      // Read by its Owner alone: a phone number or an address in it stays.
      const output = screenLocalAgentOutput(clean, MAX_RAW_REPLY_CHARS, { redactPii: false });
      // Leave unsafe turns unsubmitted. The existing lease expires and caps generation at three claims.
      if (!output.text && !output.blocked) return response(422, { code: "CHAT_OUTPUT_UNSAFE" });
      const parsed = parseReply(output.text, agent.companionName, this.#long.has(claimId));
      let messages = "pass" in parsed ? [] : mergeReplyMessages(splitCrisis(parsed.messages).messages.filter(text => text !== ""));
      if (messages.some(text => text.length > MAX_BUBBLE_CHARS)) return response(400, { code: "INVALID_REQUEST" });
      const instead = this.#instead.get(claimId) ?? [wayOut(id)];
      if (await stops(contentOf(session), "REPLY", messages.join("\n"), id, instead.length === 0 ? "DROPPED" : "REPLACED", await port.setting?.(id))) messages = [...instead];
      const caring = (output.blocked || messages.length === 0) ? this.#instead.get(claimId) ?? [] : [];
      const accepted = await port.reply(id, claimId, hash, caring.length > 0 ? caring : messages, output.blocked && caring.length === 0);
      if (accepted) { this.#long.delete(claimId); this.#instead.delete(claimId); }
      return accepted ? response(200, { accepted: true }) : response(409, { code: "CHAT_CLAIM_STALE" });
    }
    return response(403, { code: "AGENT_KEY_SCOPE" });
  }

  #giveWay(claimId: string, instead: readonly string[]): void {
    if (this.#instead.size >= 1_000) this.#instead.clear();
    this.#instead.set(claimId, instead);
  }
}
