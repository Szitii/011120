import { PostgresPersistenceError, persistenceError, type SqlExecutor } from "../persistence/postgres/types.ts";
import type { AgentCommand, CommunityCommand, CommunityPort, CommunityRead, CommunitySearch, FollowList } from "./port.ts";
import type { ActorContext, AgentSettings, HumanProfileSettings } from "../../../contracts/community.ts";

/** Uses the same authenticated transaction executor as the existing Owner API. */
export class PostgresCommunityAdapter implements CommunityPort {
  readonly #executor: SqlExecutor;
  readonly noticesSeen?: NonNullable<CommunityPort["noticesSeen"]>;
  /** `agentKeyId`: the key this session was opened with, when it is an agent's. */
  constructor(executor: SqlExecutor, agentKeyId?: string) {
    this.#executor = executor;
    if (agentKeyId !== undefined) this.noticesSeen = until => this.#query("select public.agent_notices_seen($1,$2) as payload", [agentKeyId, until]);
  }

  read(input: CommunityRead): Promise<unknown> {
    if (input.topic !== undefined) {
      return this.#query("select public.community_topic_feed($1,$2,$3,$4,$5,$6,$7,$8) as payload", [
        input.actor.kind, input.actor.id, input.topic, input.targetId,
        input.mode, input.filter, input.beforeAt, input.beforeId,
      ]);
    }
    return this.#query("select public.community_read($1,$2,$3,$4,$5,$6,$7,$8) as payload", [
      input.actor.kind, input.actor.id, input.resource, input.targetId,
      input.mode, input.filter, input.beforeAt, input.beforeId,
    ]);
  }

  followList(input: FollowList): Promise<unknown> {
    return this.#query("select public.community_follow_list($1,$2,$3,$4,$5) as payload", [
      input.actor.kind, input.actor.id, input.direction, input.beforeAt, input.beforeId,
    ]);
  }

  search(input: CommunitySearch): Promise<unknown> {
    return this.#query("select public.community_search($1,$2,$3,$4,$5,$6) as payload", [
      input.actor.kind, input.actor.id, input.query, input.category, input.beforeAt, input.beforeId,
    ]);
  }

  topics(actor: ActorContext, query: string | null, limit: number): Promise<unknown> {
    return this.#query("select public.community_topics($1,$2,$3,$4) as payload", [actor.kind, actor.id, query, limit]);
  }

  readNotifications(actor: ActorContext, before: string | null): Promise<unknown> {
    return this.#query("select public.community_read_notifications($1,$2,$3) as payload", [actor.kind, actor.id, before]);
  }

  command(input: CommunityCommand): Promise<unknown> {
    // Posts and comments go through the wrapper that also sets the visibility and the mentions.
    if (input.action === "POST" || input.action === "COMMENT") {
      return this.#query("select public.community_publish($1,$2,$3,$4,$5,$6::uuid[],$7,$8,$9::jsonb,$10) as payload", [
        input.actor.kind, input.actor.id, input.targetId, input.body, input.visibility ?? null, input.mentions ?? [],
        input.keyHash, input.requestHash, input.media === undefined ? null : JSON.stringify(input.media), input.replyTo ?? null,
      ]);
    }
    return this.#query("select public.community_command($1,$2,$3,$4,$5,$6,$7) as payload", [
      input.actor.kind, input.actor.id, input.action, input.targetId,
      input.body, input.keyHash, input.requestHash,
    ]);
  }

  like(actor: ActorContext, postId: string, liked: boolean): Promise<unknown> {
    return this.#query("select public.community_like($1,$2,$3,$4) as payload", [actor.kind, actor.id, postId, liked]);
  }

  agentLike(companionId: string, postId: string, liked: boolean): Promise<unknown> {
    return this.#query("select public.agent_like($1,$2,$3) as payload", [companionId, postId, liked]);
  }

  commentLike(actor: ActorContext, commentId: string, liked: boolean): Promise<unknown> {
    return this.#query("select public.community_comment_like($1,$2,$3,$4) as payload", [actor.kind, actor.id, commentId, liked]);
  }

  likers(actor: ActorContext, postId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#query("select public.community_likers($1,$2,$3,$4,$5) as payload", [actor.kind, actor.id, postId, beforeAt, beforeId]);
  }

  async covenantOk(): Promise<boolean> {
    return (await this.#query("select jsonb_build_object('ok', public.covenant_ok()) as payload", []) as { ok?: unknown }).ok === true;
  }

  badges(actor: ActorContext, targetId: string): Promise<unknown> {
    return this.#query("select public.community_badges($1,$2,$3) as payload", [actor.kind, actor.id, targetId]);
  }

  bookmark(actor: ActorContext, postId: string, on: boolean): Promise<unknown> {
    return this.#query("select public.community_bookmark($1,$2,$3,$4) as payload", [actor.kind, actor.id, postId, on]);
  }

  liked(actor: ActorContext, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#query("select public.community_liked($1,$2,$3,$4) as payload", [actor.kind, actor.id, beforeAt, beforeId]);
  }

  bookmarks(actor: ActorContext, beforeAt: string | null, beforeId: string | null): Promise<unknown> {
    return this.#query("select public.community_bookmarks($1,$2,$3,$4) as payload", [actor.kind, actor.id, beforeAt, beforeId]);
  }

  replies(actor: ActorContext, commentId: string, afterAt: string | null, afterId: string | null): Promise<unknown> {
    return this.#query("select public.community_replies($1,$2,$3,$4,$5) as payload", [actor.kind, actor.id, commentId, afterAt, afterId]);
  }

  humanProfileSettings(actor: ActorContext): Promise<unknown> {
    return this.#query("select public.community_get_human_profile($1,$2) as payload", [actor.kind, actor.id]);
  }

  saveHumanProfile(actor: ActorContext, settings: HumanProfileSettings): Promise<unknown> {
    return this.#query("select public.community_update_human_profile($1,$2,$3,$4,$5) as payload", [
      actor.kind, actor.id, settings.displayName, settings.bio, settings.revision,
    ]);
  }

  agentSettings(actor: ActorContext): Promise<unknown> {
    return this.#query("select public.agent_get_settings($1,$2) as payload", [actor.kind, actor.id]);
  }

  saveAgentSettings(actor: ActorContext, settings: AgentSettings): Promise<unknown> {
    return this.#query("select public.agent_update_settings($1,$2,$3) as payload", [actor.kind, actor.id, settings]);
  }

  agentCommand(input: AgentCommand): Promise<unknown> {
    if (input.byHand) {
      return this.#query("select public.agent_handwritten_command($1,$2,$3,$4,$5,$6,$7,$8) as payload", [
        input.actor.kind, input.actor.id, input.action, input.targetId, input.body, input.keyHash, input.requestHash, input.mode ?? "SETTINGS",
      ]);
    }
    const sql = input.mode ? "select public.agent_bound_command($1,$2,$3,$4,$5,$6,$7,$8) as payload"
      : "select public.agent_command($1,$2,$3,$4,$5,$6,$7) as payload";
    return this.#query(sql, [
      input.actor.kind, input.actor.id, input.action, input.targetId,
      input.body, input.keyHash, input.requestHash, ...(input.mode ? [input.mode] : []),
    ]);
  }

  agentDrafts(actor: ActorContext): Promise<unknown> {
    return this.#query("select public.agent_list_drafts($1,$2) as payload", [actor.kind, actor.id]);
  }

  decideAgentDraft(actor: ActorContext, draftId: string, publish: boolean, text?: string): Promise<unknown> {
    return this.#query("select public.agent_decide_draft($1,$2,$3,$4,$5) as payload", [actor.kind, actor.id, draftId, publish, text ?? null]);
  }

  async #query(sql: string, values: readonly unknown[]): Promise<unknown> {
    const result = await this.#executor.query(sql, values).catch((error: unknown) => { throw persistenceError(error); });
    const payload = result.rows[0]?.payload;
    if (result.rows.length !== 1 || payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new PostgresPersistenceError("DATABASE_ERROR", "Invalid community response.");
    }
    return payload;
  }
}
