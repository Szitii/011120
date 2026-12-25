/**
 * Closed accounts (migrations 0139 and 0144), against the seeded development database: two Owners with
 * something in every table that hangs on an Owner; one closes the account. Whoever at the console was not
 * let in sees none of it, nothing of it goes by itself, a person decides, and what is left of them
 * afterwards is read back from every table there is.
 *
 * Adding a table that holds something of an Owner? With `owner_id references public.owners on delete
 * cascade` (or the id of a Companion, or of a chat or anything else that is deleted, the same way) it is
 * emptied without a word here. Anything else fails this suite until account_purge_step deals with it,
 * and `rows` below has one.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { AccountPurger } from "../src/accounts/purge.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const server = new PgOwnerExecutor(pool, null);
const LOGINS = { chief: "purge_test_chief", boss: "purge_test_boss", amy: "purge_test_support" } as const, PASSWORD = "purge-test-only";
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Purge integration ${groups}: ${name}`); };
const value = async <T>(sql: string, values: unknown[] = []): Promise<T> => Object.values((await pool.query(sql, values)).rows[0] ?? {})[0] as T;
const setFeature = (key: string, on: boolean) => pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, on]);
const step = (owner: string, rows: number) => value<{ done: boolean; counts: Record<string, number> } | null>("select public.account_purge_step($1,$2)", [owner, rows]);

const HASH = (c: string) => c.repeat(64);
const file = (folder: string) => `${folder}/${randomUUID()}.jpg`;
/** Everyone the test makes, by name, with every id the rows are found again by. */
const person = (mark: string, hex: string) => ({ mark, hex, owner: randomUUID(), subject: randomUUID(), companion: randomUUID(), gone: randomUUID(), identity: randomUUID(),
  persona: randomUUID(), twin: randomUUID(), human: randomUUID(), ai: randomUUID(), chat: randomUUID(), group: randomUUID(), said: randomUUID(), reply: randomUUID(),
  post: randomUUID(), aiPost: randomUUID(), comment: randomUUID(), report: randomUUID(), import: randomUUID(), tx: randomUUID(), openTx: randomUUID(), budget: randomUUID(),
  life: randomUUID(), feedback: randomUUID(), skill: randomUUID(), avatar: file("avatar"), picture: file("chat"), spare: file("chat"), postPicture: "" });
type Person = ReturnType<typeof person>;
const X = person("甲甲甲", "a"), Y = person("乙乙乙", "b");
for (const v of [X, Y]) v.postPicture = file(v.human);
const idsOf = (v: Person) => [v.owner, v.subject, v.companion, v.gone, v.identity, v.persona, v.twin, v.human, v.ai, v.chat, v.group, v.said, v.reply, v.post, v.aiPost,
  v.comment, v.import, v.life, v.feedback, v.skill, v.avatar, v.picture, v.spare, v.postPicture];

const put = (table: string, row: Record<string, unknown>) => pool.query(`insert into ${table}(${Object.keys(row).join(",")}) values (${Object.keys(row).map((_, n) => `$${n + 1}`).join(",")})`,
  Object.values(row));
const long = "2026-01-01T00:00:00Z";

/** One row (or more) of `v` in every table that hangs on an Owner. */
async function rows(v: Person) {
  const { mark, owner, companion, human, ai } = v, h = v.hex;
  await put("auth.users", { id: v.subject, email: `${mark}@example.test` });
  await put("auth.identities", { user_id: v.subject, identity_data: { email: `${mark}@example.test` } });
  await put("auth.sessions", { user_id: v.subject });
  await put("auth.audit_log_entries", { id: randomUUID(), payload: { actor_id: v.subject, actor_username: `${mark}@example.test`, action: "login" } });
  for (const name of [v.avatar, v.picture, v.spare, v.postPicture]) await put("storage.objects", { bucket_id: "media", name, owner_id: v.subject });
  await put("public.owners", { id: owner, auth_user_id: v.subject, display_name: mark, avatar_url: `upload:${v.avatar.slice(7)}` });
  await put("companion_private.owner_birth_dates", { owner_id: owner, birth_date: "1990-05-01", set_by: "OWNER" });
  await put("companion_private.owner_cities", { owner_id: owner, name: mark, latitude: 30, longitude: 120, time_zone: "Asia/Shanghai" });
  await put("companion_private.owner_time_zones", { owner_id: owner, time_zone: "Asia/Shanghai" });
  await put("companion_private.owner_voices", { id: `own-${owner.replaceAll("-", "").slice(0, 12)}`, owner_id: owner, name: mark, status: "READY", provider: "minimax", provider_voice: `voice-${h}`, consented_at: long });
  await put("companion_private.push_devices", { owner_id: owner, installation_id: `phone-${h}-0001`, platform: "ios", token: `ExponentPushToken[${h.repeat(9)}]` });
  await put("companion_private.push_outbox", { owner_id: owner, category: "MESSAGE", title: mark, body: mark, data: {}, due_at: long, expires_at: long });
  await put("companion_private.legal_acceptances", { owner_id: owner, document: "TERMS", version: 1 });
  await put("companion_private.covenant_acceptances", { owner_id: owner, version: 1 });
  await put("companion_private.feedback", { id: v.feedback, owner_id: owner, owner_read_at: long });
  await put("companion_private.feedback_messages", { feedback_id: v.feedback, author: "OWNER", body: `${mark}写给我们的话` });

  // Who the Companions are, and one deleted long ago.
  for (const [id, status] of [[companion, "ACTIVE"], [v.gone, "DELETED"]] as const) {
    await put("public.companions", { id, owner_id: owner, status, origin_type: "IMPORTED_CARD", avatar: "preset:cat", together_since: "2026-01-01", portability_handle: `${h}-${id.slice(0, 8)}` });
  }
  await put("public.companion_identities", { id: v.identity, owner_id: owner, companion_id: companion, version: 1, display_name: mark, identity_document: { body: `${mark}的人设` },
    source_manifest: { importId: v.import }, content_hash: HASH(h), created_by: "OWNER", approved_by_owner_at: long });
  const second = randomUUID();
  await put("public.companion_identities", { id: second, owner_id: owner, companion_id: companion, version: 2, display_name: mark, identity_document: { body: `${mark}的新人设` },
    source_manifest: {}, content_hash: HASH(h), created_by: "OWNER", approved_by_owner_at: long, supersedes_identity_id: v.identity });
  await pool.query("update public.companions set current_identity_version_id = $1 where id = $2", [second, companion]);
  // The one its Owner deleted: what it was is still on file.
  await put("public.companion_identities", { owner_id: owner, companion_id: v.gone, version: 1, display_name: mark, identity_document: { body: `${mark}的旧人设` }, source_manifest: {}, content_hash: HASH(h), created_by: "OWNER", approved_by_owner_at: long });
  await put("companion_private.companion_imports", { id: v.import, owner_id: owner, companion_id: companion, status: "APPROVED", original_sha256: HASH(h), byte_length: 10,
    parser_version: "import-parser/1", policy_version: "1", source_format: "CHARACTER_CARD_JSON_V2", normalized_draft: { name: mark }, approved_identity_id: v.identity,
    import_idempotency_key_hash: HASH(h), request_hash: HASH(h) });
  await put("companion_private.import_findings", { import_id: v.import, finding_key: "f", finding_type: "PII", severity: "INFO", source_path: "$", action: "EXCLUDED", evidence_hash: HASH(h), safe_preview: mark });
  await put("companion_private.chat_log_consents", { import_id: v.import, owner_id: owner, statement_version: 1 });
  await put("companion_private.approval_idempotency", { owner_id: owner, idempotency_key_hash: HASH(h), request_hash: HASH(h), identity_id: v.identity });
  await put("public.companion_controls", { owner_id: owner, companion_id: companion, social_twin_visibility: "PUBLIC", social_autonomy_mode: "NORMAL" });
  await put("companion_private.controls_idempotency", { owner_id: owner, companion_id: companion, idempotency_key_hash: HASH(h), request_hash: HASH(h), result_revision: 1, result_payload: {} });
  await put("public.social_handles", { handle: `purge_${h}`, owner_id: owner, companion_id: companion });
  await put("public.social_personas", { id: v.persona, owner_id: owner, companion_id: companion, version: 1, handle: `purge_${h}`, display_name: mark, public_document: { bio: mark },
    profile_visibility: "PUBLIC", source_identity_version_id: v.identity, source_identity_version: 1, source_identity_content_hash: HASH(h), projection_manifest: "[]", content_hash: HASH(h), approved_by_owner_at: long });
  const nextPersona = randomUUID();
  await put("public.social_personas", { id: nextPersona, owner_id: owner, companion_id: companion, version: 2, handle: `purge_${h}`, display_name: mark, public_document: { bio: mark },
    profile_visibility: "PUBLIC", source_identity_version_id: v.identity, source_identity_version: 1, source_identity_content_hash: HASH(h), projection_manifest: "[]", content_hash: HASH(h),
    approved_by_owner_at: long, supersedes_social_persona_id: v.persona });
  await put("public.social_twins", { id: v.twin, owner_id: owner, companion_id: companion, active_social_persona_id: nextPersona, status: "ACTIVE", autonomy_mode: "NORMAL" });
  await put("companion_private.social_projection_idempotency", { owner_id: owner, idempotency_key_hash: HASH(h), request_hash: HASH(h), persona_id: v.persona, twin_id: v.twin });
  await put("public.social_feed_items", { kind: "MOMENT", author_social_twin_id: v.twin, author_social_persona_id: v.persona, published_at: long, body: mark, source_type: "MOMENT", source_id: randomUUID(), visibility: "PUBLIC" });

  // What it says, remembers and does.
  await put("companion_private.anniversaries", { companion_id: companion, start_date: "2026-01-01" });
  await put("companion_private.badge_walls", { companion_id: companion, public: true });
  await pool.query("insert into companion_private.companion_badges(companion_id, badge_id, earned_at) select $1, id, now() from companion_private.badges limit 1", [companion]);
  await put("companion_private.companion_connections", { companion_id: companion, kind: "BYOK", provider: "custom", base_url: "https://llm.example.com/v1", model: "m", secret: "v1.a.b.c", secret_hint: "1234", consented_at: long });
  await put("companion_private.companion_days", { companion_id: companion, kind: "CUSTOM", title: mark, day: "2026-01-01", key_hash: HASH(h) });
  await put("companion_private.companion_follow_ups", { companion_id: companion, body: mark, ask_on: "2026-01-01" });
  await put("companion_private.companion_life", { companion_id: companion, day: "2026-01-01", status: "DONE", body: mark });
  await put("companion_private.companion_memories", { companion_id: companion, body: `${mark}怕黑`, source: "OWNER", key_hash: HASH(h) });
  await put("companion_private.companion_moods", { companion_id: companion, mood: "开心", strength: 1, cause: mark, since: long });
  await put("companion_private.companion_secrets", { companion_id: companion, phrase: mark });
  await put("companion_private.diary_entries", { companion_id: companion, status: "DONE", body: `${mark}的日记`, covers_from: long, covers_until: long });
  await put("companion_private.diary_settings", { companion_id: companion });
  await put("companion_private.home_seen", { companion_id: companion, seen_at: long });
  await put("companion_private.memory_notes", { companion_id: companion, covers_until: long });
  await put("companion_private.own_skills", { companion_id: companion, title: mark, body: mark });
  await put("companion_private.world_entries", { companion_id: companion, keys: [mark], body: mark, source: "OWNER" });
  await put("companion_private.agent_keys", { owner_id: owner, companion_id: companion, name: mark, token_hash: owner.replaceAll("-", "").repeat(2), scopes: ["COMMUNITY_READ"], expires_at: "2099-01-01T00:00:00Z" });
  await put("companion_private.chat_settings", { companion_id: companion, owner_title: mark });
  const tool = await value<string>("select id from companion_private.tool_servers limit 1");
  await put("companion_private.companion_tools", { companion_id: companion, server_id: tool, secret: "v1.a.b.c", secret_hint: "1234", tools: "[]", listed_at: long });
  await put("companion_private.tool_calls", { owner_id: owner, companion_id: companion, server_key: "s", tool: "t", ok: true });
  await put("companion_private.skills", { id: v.skill, title: mark, summary: mark, body: mark, author_id: owner, status: "APPROVED", reviewed_at: new Date() });
  await put("companion_private.companion_skills", { companion_id: companion, skill_id: v.skill });
  await put("public.audit_events", { owner_id: owner, companion_id: companion, actor_type: "OWNER", actor_id: owner, action: "ACCOUNT_EXPORT", target_type: "OWNER", target_id: owner });

  // The accounts, with a model call that never came back.
  await put("public.compute_budgets", { id: v.budget, owner_id: owner, companion_id: companion, period_start: long, period_end: "2099-01-01T00:00:00Z", max_model_calls: 9, max_input_tokens: 99, max_output_tokens: 99,
    max_cost_minor: 99, currency: "USD", reserved_calls: 1, reserved_input_tokens: 5, reserved_output_tokens: 5, reserved_cost_minor: 5 });
  for (const [id, key, open] of [[v.tx, "1", false], [v.openTx, "2", true]] as const) {
    await put("public.compute_transactions", { id, owner_id: owner, companion_id: companion, social_twin_id: v.twin, reason_code: "OWNER_DIRECT_RESPONSE", trigger_event_type: "CHAT", trigger_event_id: v.said,
      provider_id: "deepseek", canonical_model: "m", provider_model: "m", billing_party: "PLATFORM", currency: "USD", pricing_version: "1", prompt_template_version: "1", identity_version: 1, memory_policy_version: "1",
      safety_policy_version: "1", router_version: "1", trace_id: "t", idempotency_key_hash: HASH(h).slice(1) + key, budget_id: v.budget, request_hash: HASH(h), estimated_input_tokens: 5, max_output_tokens: 5, reserved_cost_minor: 5 });
    await put("public.compute_ledger_entries", { owner_id: owner, transaction_id: id, sequence: 1, entry_type: "RESERVATION", status: "RESERVED", reserved_cost_minor: 5 });
    await put("public.compute_ledger_entries", { owner_id: owner, transaction_id: id, sequence: 2, ...(open ? { entry_type: "START", status: "STARTED" } : { entry_type: "SETTLEMENT", status: "SUCCEEDED", actual_cost_minor: 3 }) });
  }
  await put("companion_private.wallets", { owner_id: owner, free_credits: 50 });
  await put("companion_private.wallet_entries", { owner_id: owner, kind: "GRANT", request_id: "welcome", delta_free: 50, delta_paid: 0 });
  await put("companion_private.wallet_holds", { compute_tx: v.openTx, owner_id: owner, free_held: 7, paid_held: 0, credits_per_cent: 10, purpose: "CHAT", companion_id: companion });
  await put("companion_private.cost_carry", { owner_id: owner, minor: 0.5 });
  await pool.query("insert into companion_private.billing_plans(code, title) values ('purge.plan', '测试') on conflict do nothing");
  await pool.query("insert into companion_private.billing_products(code, kind, plan) values ('purge.month', 'MEMBERSHIP', 'purge.plan') on conflict do nothing");
  for (const n of [1, 2]) await put("companion_private.billing_purchases", { owner_id: owner, store: "APPLE", environment: "PRODUCTION", transaction_id: `${h}${n}`, chain_id: `${h}1`, product: "purge.month", purchased_at: long,
    expires_at: long, granted_at: long, refund_milli: 100000, refund_signed_at: new Date().toISOString(), refund_changes: 1 });
  await put("companion_private.billing_memberships", { store: "APPLE", environment: "PRODUCTION", chain_id: `${h}1`, owner_id: owner, product: "purge.month", state: "REVOKED", began_at: long, expires_at: long, signed_at: long });
  await put("companion_private.voice_usage", { owner_id: owner, kind: "SPEAK", amount: 12 });
  await put("public.life_events", { id: v.life, owner_id: owner, companion_id: companion, kind: "SOCIAL_ENCOUNTER", title: mark, structured_state: {}, source: "SOCIAL", visibility_domain: "OWNER_ONLY",
    occurred_at: long, decision_transaction_id: v.tx, idempotency_key: "k" });
  await put("public.life_event_inbox", { owner_id: owner, companion_id: companion, life_event_id: v.life, title: mark });

  // The chats.
  await put("companion_private.chats", { id: v.chat, owner_id: owner, direct_companion_id: companion });
  await put("companion_private.chats", { id: v.group, owner_id: owner, title: mark, key_hash: HASH(h) });
  for (const chat of [v.chat, v.group]) await put("companion_private.chat_members", { chat_id: chat, companion_id: companion, position: 1 });
  await put("companion_private.chat_messages", { id: v.said, chat_id: v.chat, body: `${mark}说的话`, status: "SENT", key_hash: HASH(h), shown_at: long });
  await put("companion_private.chat_messages", { id: v.reply, chat_id: v.chat, companion_id: companion, body: `回答${mark}`, status: "SENT", reply_to: "OWNER", shown_at: long, compute_tx: v.openTx });
  for (let n = 0; n < 9; n += 1) await put("companion_private.chat_messages", { chat_id: v.group, body: `${mark}在群里第${n}句`, status: "SENT", key_hash: HASH(String(n)), shown_at: long });
  await put("companion_private.chat_audio", { message_id: v.said, mime: "audio/mp4", duration_ms: 900, characters: 4, bytes: Buffer.from(mark) });
  await put("companion_private.chat_images", { object_name: v.picture, message_id: v.said, position: 1, description: mark });
  await put("companion_private.chat_reads", { chat_id: v.chat, owner_id: owner, read_at: long, read_id: v.reply });
  await put("companion_private.chat_reminders", { chat_id: v.chat, companion_id: companion, note: mark, due_at: long, message_id: v.reply });
  await put("companion_private.tool_requests", { message_id: v.reply, companion_id: companion, server_id: tool, tool: "t", arguments: { to: mark }, result: mark, status: "DONE" });
  await put("companion_private.crisis_events", { owner_id: owner, chat_id: v.chat, message_id: v.said, companion_id: companion, level: "HIGH", category: "SUICIDE", notified: true });
  await put("companion_private.chat_access_requests", { chat_id: v.chat, owner_id: owner, reason: "核实举报" });
  await put("companion_private.chat_reports", { owner_id: owner, chat_id: v.chat, reason: "HARMFUL", details: mark, messages: JSON.stringify([{ id: v.reply, body: mark }]), key_hash: HASH(h) });

  // The community.
  await put("public.community_actors", { id: human, owner_id: owner, kind: "HUMAN", human_display_name: mark, human_bio: mark });
  await put("public.community_actors", { id: ai, owner_id: owner, kind: "AI", social_twin_id: v.twin });
  await put("public.community_posts", { id: v.post, actor_id: human, body: `${mark}的动态 #${mark} #大家的话题`, source: "HUMAN_MANUAL", mentions: [ai] });
  await put("public.community_posts", { id: v.aiPost, actor_id: ai, body: `${mark}家机的动态`, source: "AI_AUTONOMOUS", social_persona_id: v.persona });
  await put("companion_private.post_media", { object_name: v.postPicture, post_id: v.post, position: 1, alt: mark });
  await put("companion_private.agent_drafts", { actor_id: ai, body: mark, key_hash: HASH(h) });
  await put("companion_private.agent_runs", { actor_id: ai, companion_id: companion, status: "NOTHING" });
  await put("companion_private.agent_settings", { actor_id: ai });
  await put("companion_private.community_requests", { actor_id: human, key_hash: HASH(h), request_hash: HASH(h), response: { body: mark } });
}

/** What ties two people together, from `v` towards `w`. */
async function between(v: Person, w: Person, conversation: string) {
  await put("public.community_comments", { id: v.comment, post_id: w.post, actor_id: v.human, body: `${v.mark}的评论`, source: "HUMAN_MANUAL" });
  await put("public.community_likes", { post_id: w.post, actor_id: v.human });
  await put("public.community_bookmarks", { post_id: w.post, actor_id: v.human });
  await put("public.community_follows", { actor_id: v.human, target_id: w.human });
  await put("public.community_blocks", { actor_id: v.ai, target_id: w.ai });
  await put("public.community_notifications", { recipient_id: w.human, actor_id: v.human, kind: "COMMENT", post_id: w.post, comment_id: v.comment });
  await put("companion_private.skill_reports", { skill_id: w.skill, owner_id: v.owner, reason: "SPAM", details: v.mark });
  await put("companion_private.dm_members", { conversation_id: conversation, actor_id: v.human, other_id: w.human });
  const messages = [randomUUID(), randomUUID()];
  for (const [n, id] of messages.entries()) await put("companion_private.dm_messages", { id, conversation_id: conversation, sender_id: v.human, body: `${v.mark}的私信${n}`, key_hash: HASH(String(n)) });
  // `w` reports `v`: a post with its picture, and the first private message. And an operator had taken a comment of theirs down.
  await put("companion_private.community_reports", { id: v.report, actor_id: w.human, target_actor_id: v.human, target_type: "POST", target_id: v.post, reason: "HARASSMENT", details: `说${v.mark}`, evidence: { body: `${v.mark}的动态` } });
  await put("companion_private.dm_reports", { reporter_id: w.human, owner_id: w.owner, message_id: messages[0], conversation_id: conversation, reported_id: v.human, reason: "HARASSMENT", details: `说${v.mark}`,
    message: { body: `${v.mark}的私信0`, share: null, sentAt: long } });
  await put("companion_private.media_review_grants", { object_name: v.postPicture, viewer: randomUUID(), report_id: v.report, expires_at: long });
  await put("companion_private.admin_log", { action: "REMOVE_COMMENT", target_type: "COMMENT", target_id: randomUUID(), owner_id: v.owner, reason: "辱骂", detail: { body: `${v.mark}被移除的评论` } });
  await put("companion_private.admin_log", { action: "SUPPORT_MESSAGE", target_type: "FEEDBACK", target_id: v.feedback, owner_id: v.owner, reason: "说明", detail: { body: `回${v.mark}` } });
  return messages;
}

/** Every table there is, read from the catalog. */
const tables = (await pool.query<{ t: string }>(`select format('%I.%I', table_schema, table_name) as t from information_schema.tables
  where table_type = 'BASE TABLE' and table_schema in ('public', 'companion_private', 'companion_admin', 'auth', 'storage') order by 1`)).rows.map(row => row.t);
/** The rows of every table that say any of `words`, as text, by table. */
async function holding(words: readonly string[], but: readonly string[] = []): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  for (const table of tables) {
    const rows = (await pool.query<{ r: string }>(`select r from (select to_jsonb(t)::text as r from ${table} t) q
      where r like any($1) and not (r like any($2)) order by r`, [words.map(word => `%${word}%`), but.map(word => `%${word}%`)])).rows.map(row => row.r);
    if (rows.length > 0) found.set(table, rows);
  }
  return found;
}

try {
  for (const key of ["GROUP_CHAT_CREATE", "GROUP_CHAT_SEND"]) await setFeature(key, true);
  const conversation = randomUUID();
  await rows(X);
  await rows(Y);
  const [low, high] = [X.human, Y.human].sort() as [string, string];
  await put("companion_private.dm_conversations", { id: conversation, actor_low: low, actor_high: high, started_by: X.human, state: "OPEN" });
  await between(X, Y, conversation);
  const saidByY = await between(Y, X, conversation);
  for (const [v, w] of [[X, Y], [Y, X]] as const) await put("public.community_comment_likes", { comment_id: w.comment, actor_id: v.human });
  await put("companion_private.account_purges", { owner_id: Y.owner });
  await put("companion_private.media_trash", { object_name: Y.spare });

  // ---- the test really covers every table: a new one that no purge would reach stops here ----
  // Those the purge empties by themselves, and what goes with their rows.
  const cascades = (await pool.query<{ tab: string }>(`with recursive emptied(rel) as (
      select tab::regclass::oid from companion_private.purge_tables()
      union select c.conrelid from pg_constraint c join emptied e on c.confrelid = e.rel where c.contype = 'f' and c.confdeltype = 'c')
    select format('%I.%I', n.nspname, r.relname) as tab from emptied e join pg_class r on r.oid = e.rel join pg_namespace n on n.oid = r.relnamespace`)).rows.map(row => row.tab);
  const candidates = (await pool.query<{ t: string }>(`with recursive hangs(rel) as (
      select 'public.owners'::regclass::oid union select 'auth.users'::regclass::oid
      union select c.conrelid from pg_constraint c join hangs h on c.confrelid = h.rel where c.contype = 'f')
    select distinct t from (select format('%I.%I', n.nspname, r.relname) as t from hangs join pg_class r on r.oid = hangs.rel join pg_namespace n on n.oid = r.relnamespace
      union select format('%I.%I', table_schema, table_name) from information_schema.columns
        where table_schema in ('public', 'companion_private') and column_name ~ '(^|_)(owner|companion|actor|user|sender|recipient|author|reporter|reported)_id$') q order by 1`)).rows.map(row => row.t);
  const seeded = await holding(idsOf(X));
  // A view holds nothing itself.
  const missing = candidates.filter(table => tables.includes(table) && !seeded.has(table) && !cascades.includes(table) && table !== "companion_private.account_purges");
  assert.deepEqual(missing, [], "tables that hold something of an Owner: give each a row in this test and deal with it in account_purge_step");
  console.log(`  ${seeded.size} tables hold something of the Owner; emptied from the catalog without a row here: ${cascades.filter(table => !seeded.has(table)).join(", ") || "none"}`);
  await pool.query("delete from companion_private.account_purges where owner_id = $1", [Y.owner]);
  await pool.query("delete from companion_private.media_trash");
  passed("every table that hangs on an Owner has something of theirs");

  // ---- the console, to three operators: the one in control of the data, a 主管 and a 客服 ----
  const drop = Object.values(LOGINS).map(login => `drop role if exists ${login};`).join(" ");
  await pool.query(`${drop} create role ${LOGINS.chief} login password '${PASSWORD}' in role companion_admin, companion_controller;
    create role ${LOGINS.boss} login password '${PASSWORD}' in role companion_admin; create role ${LOGINS.amy} login password '${PASSWORD}' in role companion_support`);
  type Who = keyof typeof LOGINS;
  const as_ = async <T>(who: Who, sql: string, values: readonly unknown[] = []): Promise<T> => {
    const url = new URL(connectionString!);
    url.username = LOGINS[who];
    url.password = PASSWORD;
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try { return Object.values((await client.query(sql, [...values])).rows[0] ?? {})[0] as T; } finally { await client.end(); }
  };
  const as = async (subject: string, sql: string, values: unknown[]) => {
    const client = await pool.connect();
    try {
      await client.query(`begin; set local role authenticated; select set_config('request.jwt.claim.sub','${subject}',true)`);
      const result = await client.query(sql, values);
      await client.query("commit");
      return result.rows.map(row => Object.values(row)[0] as string).sort();
    } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); }
  };
  const console_ = <T>(who: Who, fn: string, ...args: unknown[]) => as_<T>(who, `select companion_admin.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")})`, args);
  type Page = { keepDays: number; files: number; voices: number; people: { login: string; level: string; controller: boolean; supervisor: boolean }[] | null;
    companions: { count: number; items: { id: string; versions: number; avatar: boolean }[] }; accounts: { items: { id: string; due: boolean; approvedBy: string | null; startedAt: string | null }[] };
    twins: { companionId: string }[]; recent: { ownerId: string; approvedBy: string; rows: number; files: number }[] };
  const dmReport = await value<string>("select id from companion_private.dm_reports where reported_id = $1", [X.human]);
  // Every function of the console that shows something of a person, asked for the first Owner. Pages leave a closed
  // account out for whoever was not let in; what opens one thing refuses.
  type Ask = readonly [string, ...unknown[]];
  const pages = (v: Person): readonly Ask[] => [["owners", null], ["owners", v.mark], ["owners", v.owner], ["owner_detail", v.owner], ["chats", v.owner], ["chat_access_list"], ["crisis_page"], ["crisis_waiting"], ["owner_wallet", v.owner],
    ["owner_content", v.owner, "POST"], ["owner_content", v.owner, "COMMENT"], ["picture_page", false, null, null, true],
    ["feedback_page", "OPEN"], ["feedback_page", "CLOSED"], ["feedback_page", "OPEN", false, null, null, v.feedback],
    ["picture_page"], ["picture_page", true], ["content_safety"], ["announcements"], ["app_errors"], ["pictures_pending"], ["pending"], ["whoami"], ["settings_seen"]];
  const PAGES = pages(X);
  // The same on the pages only a 主管 opens.
  const MONTH = `${new Date().toISOString().slice(0, 7)}-01`, TODAY = new Date().toISOString().slice(0, 10);
  const BOSS: readonly (readonly [string, ...unknown[]])[] = [["log"], ["log", null, X.owner], ["spend", MONTH, TODAY], ["costs", MONTH], ["cost_checks", MONTH], ["limits"], ["kit"], ["activity", MONTH], ["retention"], ["funnel"], ["import_counts"], ["badges"],
    ["billing"], ["owner_billing", X.owner], ["models"], ["system"], ["covenant"], ["legal", {}], ["prompts"], ["features"], ["tool_servers"], ["model_keys"], ["push_results"], ["backup_state"]];
  const OPENS: readonly (readonly [string, ...unknown[]])[] = [["chat_read", X.chat, "看一眼"], ["dm_report_window", dmReport, "看一眼"], ["data_left"], ["data_left", X.mark], ["deleted_companion_read", X.gone, "看一眼"]];
  // What was reported stays with the reports, whoever handles them.
  const REPORTS = ["report_page", "report_image_open", "chat_report_page", "dm_report_page"];
  // These change something and show nothing of a person.
  const OTHERS = ["announcement_publish", "announcement_withdraw", "away_days_set", "badge_grant", "badge_set", "billing_plan_set", "billing_policy_set", "billing_product_set", "chat_access_decide", "chat_access_request",
    "chat_quota_set", "chat_report_resolve", "closed_account_clear", "closed_account_days_set", "closed_account_keep", "content_remove", "content_restore", "covenant_publish", "crisis_handle",
    "data_access_set", "deleted_companion_clear", "dm_report_resolve", "feature_set", "feedback_close", "feedback_reply", "fixed_cost_set", "model_key_clear", "model_key_set",
    "model_switch_set", "old_imports_clear", "owner_birth_date_set", "owner_quota_set", "owner_suspend", "picture_open", "picture_restore", "picture_review", "pictures_fine", "profile_clear", "prompt_set",
    "report_image_set", "report_resolve", "setting_begin", "shared_skill_review", "skill_delete", "skill_set", "spend_cap_set", "support_limits_set", "support_message", "template_delete", "template_set",
    "tool_server_set", "twin_suspend", "voice_prices_set", "wallet_adjust", "wallet_freeze", "wallet_policy_set"];
  await pool.query("insert into companion_private.limit_hits(day, kind, subject) values ((now() at time zone 'UTC')::date, 'OWNER', $1)", [X.owner]);
  await pool.query("update public.owners set display_name = $2 where id = $1", [X.owner, X.mark]);
  const asked = await value<string>("select id from companion_private.chat_access_requests where owner_id = $1 and status = 'PENDING'", [X.owner]);
  assert.deepEqual((await pool.query("select distinct proname from pg_proc where pronamespace = 'companion_admin'::regnamespace order by 1")).rows.map(row => row.proname),
    [...new Set([...PAGES, ...BOSS, ...OPENS].map(([fn]) => fn)), ...REPORTS, ...OTHERS].sort(),
    "a new function of the console: can it show what is left of a closed account? Then it asks companion_private.data_hidden, and goes into PAGES or OPENS here");
  // Among the shared skills, why somebody reported one is a report too, whoever wrote it.
  const reasons = (key: string, item: unknown) => key === "reports" && Array.isArray(item) ? item.length : item;
  const seen = async (who: Who, [fn, ...args]: readonly [string, ...unknown[]]) => JSON.stringify(await console_(who, fn, ...args) ?? null, fn === "kit" ? reasons : undefined);
  const shows = async (who: Who) => { const all: string[] = []; for (const ask of [...PAGES, ...BOSS]) if ((await seen(who, ask)).includes(X.mark)) all.push(ask[0]); return [...new Set(all)]; };
  assert.deepEqual(await shows("boss"), ["owners", "owner_detail", "chats", "chat_access_list", "crisis_page", "crisis_waiting", "owner_content", "feedback_page", "picture_page", "log", "spend", "costs", "cost_checks", "limits", "kit", "billing"], "while the account is open, as ever");
  assert.match(await seen("boss", OPENS[0]!), new RegExp(X.mark));
  // Nor does the persona of a deleted Companion show, whose Owner is still there.
  assert.equal((await console_<{ companions: { id: string }[] }>("boss", "owner_detail", X.owner)).companions.some(c => c.id === X.gone), false);
  await assert.rejects(console_("boss", "deleted_companion_read", X.gone, "看一眼"), code("42501"));
  // Nor on any other page, the profile it had in the community and a picture of it that had been taken down: Y's account is open, one of its Companions is not.
  const G = { word: "丁丁丁", twin: randomUUID(), actor: randomUUID(), persona: randomUUID(), face: file("avatar"), down: file("avatar") };
  await put("public.social_handles", { handle: "purge_gone", owner_id: Y.owner, companion_id: Y.gone });
  const goneIdentity = await pool.query("select id, content_hash from public.companion_identities where companion_id = $1", [Y.gone]);
  await put("public.social_personas", { id: G.persona, owner_id: Y.owner, companion_id: Y.gone, version: 1, handle: "purge_gone", display_name: "离开的", public_document: { bio: `${G.word}的社区简介` }, profile_visibility: "PUBLIC",
    source_identity_version_id: goneIdentity.rows[0].id, source_identity_version: 1, source_identity_content_hash: goneIdentity.rows[0].content_hash, projection_manifest: "[]", content_hash: HASH("d"), approved_by_owner_at: "2026-01-01T00:00:00Z" });
  await put("public.social_twins", { id: G.twin, owner_id: Y.owner, companion_id: Y.gone, active_social_persona_id: G.persona, status: "ACTIVE", autonomy_mode: "NORMAL" });
  await put("public.community_actors", { id: G.actor, owner_id: Y.owner, kind: "AI", social_twin_id: G.twin });
  await put("public.community_posts", { actor_id: G.actor, body: "[已删除]", source: "AI_AUTONOMOUS", deleted_at: "2026-02-01T00:00:00Z" });
  await put("companion_private.community_reports", { actor_id: X.human, target_actor_id: G.actor, target_type: "ACTOR", target_id: G.actor, reason: "SPAM", details: "", evidence: {} });
  await pool.query("update public.companions set avatar = $2 where id = $1", [Y.gone, `upload:${G.face.slice(7)}`]);
  for (const name of [G.face, G.down]) await put("storage.objects", { bucket_id: "media", name, owner_id: Y.subject, metadata: { size: 1 } });
  await put("companion_private.picture_reviews", { object_name: G.down, owner_id: Y.owner, companion_id: Y.gone, outcome: "REMOVED", reviewed_by: "x" });
  const traces = [G.word, G.face.slice(7), G.down.slice(7), "的旧人设"], reviewer = randomUUID();
  await put("auth.users", { id: reviewer });
  for (const who of ["boss", "amy"] as const) {
    for (const ask of [...pages(Y), ...(who === "boss" ? BOSS : []), ...REPORTS.filter(fn => fn !== "report_image_open").map((fn): Ask => [fn, "SUBMITTED"])]) {
      const said = JSON.stringify(await console_(who, ask[0], ...ask.slice(1)) ?? null);
      assert.deepEqual(traces.filter(trace => said.includes(trace)), [], `${who}: ${ask[0]}`);
    }
    await assert.rejects(console_(who, "picture_open", G.down, reviewer), /image not found/);
  }
  assert.deepEqual(await as(Y.subject, "delete from storage.objects where bucket_id = 'media' and name = any($1) returning name", [[G.face, G.down]]), [], "nor can its Owner take either away");
  const listed = async () => (await console_<{ items: { name: string; gone: boolean }[] }>("chief", "picture_page", true)).items.filter(p => p.name === G.down).map(p => p.gone);
  assert.deepEqual(await listed(), [true]);
  const open = (await console_<Page>("chief", "data_left", Y.gone)).companions.items;
  assert.deepEqual(open.map(c => [c.id, c.avatar]), [[Y.gone, true]]);
  assert.match(JSON.stringify(await console_("chief", "deleted_companion_read", Y.gone, "看一眼")), new RegExp(G.word));
  assert.deepEqual(await console_("chief", "picture_open", G.down, reviewer), { path: G.down });
  // (Opening one forgets the grants that ran out 90 days ago, the first Owner's among them: it gets a newer one.)
  await put("companion_private.media_review_grants", { object_name: X.postPicture, viewer: randomUUID(), report_id: X.report, expires_at: new Date().toISOString() });
  await console_("chief", "deleted_companion_clear", Y.gone, "核对过了");
  assert.deepEqual((await pool.query("select object_name from companion_private.media_trash order by 1")).rows.map(row => row.object_name), [G.face, G.down].sort(), "the one it wore and the one that was taken down");
  assert.deepEqual([(await console_<Page>("chief", "data_left", Y.gone)).companions.items, await listed()], [[], []], "dealt with, on both pages");
  await pool.query("delete from companion_private.media_trash");
  await pool.query("delete from storage.objects where name = any($1)", [[G.face, G.down]]);
  for (const [table, id] of [["public.community_posts", "actor_id"], ["companion_private.community_reports", "target_actor_id"], ["public.community_actors", "id"]] as const) await pool.query(`delete from ${table} where ${id} = $1`, [G.actor]);

  // ---- closed: nothing goes by itself, and only who was let in sees what is left ----
  const asX = new PgOwnerExecutor(pool, X.subject);
  assert.deepEqual((await asX.query<{ r: unknown }>("select public.account_close() as r", [])).rows[0]!.r, { closed: true });
  await pool.query("update public.owners set closed_at = now() - interval '400 days' where id = $1", [X.owner]);
  const untouched = await holding(idsOf(X));
  const lines: Record<string, unknown>[] = [], forgotten: string[] = [];
  const job = new AccountPurger({ server, rows: 50, log: line => lines.push(line), voices: { provider: "minimax", forget: async voice => { forgotten.push(voice); } } });
  assert.equal(await job.round(), 0);
  assert.deepEqual([await step(X.owner, 500), await step(Y.owner, 500), await value("select public.account_purge_due(10)"), forgotten, lines], [null, null, [], [], []]);
  assert.deepEqual(await holding(idsOf(X)), untouched, "after more than a year still as it was");
  for (const who of ["boss", "amy"] as const) {
    for (const ask of who === "boss" ? [...PAGES, ...BOSS] : PAGES) assert.ok(!(await seen(who, ask)).includes(X.mark), `${who}: ${ask[0]} says nothing of it`);
    if (who === "amy") for (const ask of BOSS) await assert.rejects(seen(who, ask), code("42501"), `amy: ${ask[0]}`);
    for (const ask of OPENS) await assert.rejects(seen(who, ask), code("42501"), `${who}: ${ask[0]}`);
    await assert.rejects(console_(who, "chat_access_request", X.chat, "想看"), code("42501"));
    await assert.rejects(console_(who, "chat_access_decide", asked, true, "批了"), code("42501"), "nor one that was waiting as it closed");
    await assert.rejects(console_(who, "old_imports_clear", "试试"), code("42501"));
    for (const [fn, ...args] of [["closed_account_clear", X.owner], ["closed_account_keep", X.owner], ["deleted_companion_clear", X.gone], ["closed_account_days_set", 1], ["data_access_set", LOGINS[who], "CLEAR"]] as const) {
      await assert.rejects(console_(who, fn, ...args, "试试"), code("42501"), `${who}: ${fn}`);
    }
    assert.deepEqual(await console_<{ hidden: boolean; owner: { status: string } }>(who, "owner_detail", X.owner).then(d => [d.hidden, d.owner.status]), [true, "DELETED"], "only that there was one");
    // Nobody makes themselves the one in control, or reads around the functions.
    for (const sql of [`grant companion_controller to ${LOGINS[who]}`, "set role companion_controller", "select * from companion_private.data_access", "insert into companion_private.data_access(login, role_oid, level) values ('x', 1, 'CLEAR')",
      "select companion_private.data_level()", "select identity_document from public.companion_identities limit 1"]) await assert.rejects(as_(who, sql), code("42501"), sql);
    const me = await console_<{ controller: boolean; data: string; dataDue: number | null }>(who, "whoami");
    assert.deepEqual([me.controller, me.data, me.dataDue], [false, "NONE", null]);
  }
  assert.match(await seen("boss", ["dm_report_page", "SUBMITTED"]), new RegExp(X.mark), "what was reported stays with the report");
  // A post shared in a reported message is the author's, not the report's: once their account is closed it shows to whoever was let in.
  const original = (await pool.query("select message from companion_private.dm_reports where id = $1", [dmReport])).rows[0]!.message;
  await pool.query("update companion_private.dm_reports set message = message || jsonb_build_object('share', jsonb_build_object('kind', 'POST', 'postId', $2::text, 'commentId', null)) where id = $1", [dmReport, X.post]);
  const sharedTo = async (who: Who) => (await console_<{ items: { id: string; message: { share: { state: string; body: string | null } } }[] }>(who, "dm_report_page", "SUBMITTED")).items.find(r => r.id === dmReport)!.message.share;
  assert.deepEqual(await Promise.all([sharedTo("boss"), sharedTo("amy")]).then(all => all.map(s => [s.state, s.body])), [["CLOSED", null], ["CLOSED", null]]);
  assert.deepEqual(await sharedTo("chief").then(s => [s.state === "CLOSED", s.body?.includes(X.mark)]), [false, true]);
  await pool.query("update companion_private.dm_reports set message = $2 where id = $1", [dmReport, original]);
  const chief = await console_<{ controller: boolean; supervisor: boolean; data: string; dataDue: number }>("chief", "whoami");
  assert.deepEqual([chief.controller, chief.supervisor, chief.data, chief.dataDue >= 1], [true, true, "CLEAR", true]);
  assert.ok((await shows("chief")).includes("feedback_page"));
  for (const ask of OPENS) assert.match(await seen("chief", ask), new RegExp(X.mark), ask[0]);
  passed("a closed account goes nowhere by itself; what is left of it, and of a deleted Companion, shows to nobody at the console who was not let in");

  // ---- letting somebody in, and shutting them out ----
  await console_("chief", "data_access_set", LOGINS.amy, "VIEW", "帮忙核对");
  const amys = await console_<Page>("amy", "data_left", null);
  assert.ok(amys.accounts.items.some(a => a.id === X.owner && a.due) && amys.people === null, "a 客服 too can be let in; who else was, is the controller's to know");
  assert.match(await seen("amy", ["owner_detail", X.owner]), new RegExp(X.mark));
  await assert.rejects(console_("amy", "closed_account_clear", X.owner, "删"), /data access is for looking only/);
  await assert.rejects(console_("amy", "deleted_companion_clear", X.gone, "删"), /data access is for looking only/);
  await assert.rejects(console_("amy", "data_access_set", LOGINS.boss, "CLEAR", "也放他进来"), code("42501"));
  assert.deepEqual((await console_<Page>("chief", "data_left", null)).people!.filter(p => Object.values<string>(LOGINS).includes(p.login)).map(p => [p.login, p.level, p.controller, p.supervisor]),
    [[LOGINS.boss, "NONE", false, true], [LOGINS.chief, "CLEAR", true, true], [LOGINS.amy, "VIEW", false, false]]);
  // A login that is renamed is out, and the controller's list says so; so is one made again under the old name.
  await pool.query(`alter role ${LOGINS.amy} rename to ${LOGINS.amy}_x; alter role ${LOGINS.amy}_x password '${PASSWORD}'`);
  assert.equal(await value("select count(*)::int from pg_roles where rolname = $1", [`${LOGINS.amy}_x`]), 1);
  assert.equal((await console_<Page>("chief", "data_left", null)).people!.find(p => p.login === `${LOGINS.amy}_x`)?.level, "NONE");
  await pool.query(`alter role ${LOGINS.amy}_x rename to ${LOGINS.amy}; alter role ${LOGINS.amy} password '${PASSWORD}'`);
  assert.equal((await console_<{ data: string }>("amy", "whoami")).data, "VIEW", "the same login under its own name");
  await pool.query(`drop role ${LOGINS.amy}; create role ${LOGINS.amy} login password '${PASSWORD}' in role companion_support`);
  await assert.rejects(console_("amy", "data_left", null), code("42501"));
  // The check before a setting finds these two by the names the console gives them (server.ts).
  const sinceThen = await console_<string>("chief", "settings_seen");
  await console_("chief", "data_access_set", LOGINS.amy, "CLEAR", "重新授权");
  await assert.rejects(console_("chief", "setting_begin", sinceThen, "DATA_ACCESS", LOGINS.amy), new RegExp(`setting changed by ${LOGINS.chief}`));
  await console_("chief", "setting_begin", sinceThen, "DATA_ACCESS", LOGINS.boss);
  assert.equal((await console_<{ data: string }>("amy", "whoami")).data, "CLEAR");
  await console_("chief", "data_access_set", LOGINS.amy, "NONE", "不用了");
  await assert.rejects(console_("amy", "data_left", null), code("42501"), "shut out at once");
  for (const [login, level, why] of [[LOGINS.amy, "NONE", /was not let in/], ["nobody_here", "VIEW", /operator not found/], ["companion_api_login", "VIEW", /operator not found/], [LOGINS.chief, "VIEW", /is the controller/], [LOGINS.boss, "ALL", /invalid level/], [LOGINS.boss, null, /invalid level/]] as const) {
    await assert.rejects(console_("chief", "data_access_set", login, level, "x"), why, `${login} ${level}`);
  }
  await assert.rejects(console_("chief", "data_access_set", LOGINS.boss, "VIEW", " "), code("22023"), "never without a reason");
  assert.deepEqual((await pool.query("select operator, target_id, detail from companion_private.admin_log where action = 'DATA_ACCESS' order by id")).rows, ([["NONE", "VIEW"], ["VIEW", "CLEAR"], ["CLEAR", "NONE"]] as const)
    .map(([before, level]) => ({ operator: LOGINS.chief, target_id: LOGINS.amy, detail: { before, level } })));
  passed("the controller lets an operator look, or delete too, and shuts them out; every change is in the log");

  // ---- deciding ----
  for (const days of [0, 3651, null]) await assert.rejects(console_("chief", "closed_account_days_set", days, "x"), code("22023"));
  await console_("chief", "closed_account_days_set", 500, "晚一点提醒");
  await assert.rejects(console_("chief", "setting_begin", sinceThen, "CLOSED_ACCOUNTS", "keep_days"), /setting changed by/);
  assert.equal((await console_<Page>("chief", "data_left", null)).accounts.items.find(a => a.id === X.owner)!.due, false);
  assert.deepEqual([await step(X.owner, 500), await value("select public.account_purge_due(10)")], [null, []], "the days only remind");
  await assert.rejects(console_("chief", "closed_account_clear", Y.owner, "删"), /closed account not found/, "never an open account");
  await console_("chief", "closed_account_clear", X.owner, "主人要求");
  await assert.rejects(console_("chief", "closed_account_clear", X.owner, "再来一次"), /already decided/);
  assert.deepEqual(await value("select public.account_purge_due(10)"), [X.owner]);
  // Decided is not begun: until the server begins, nothing of it is touched, the voice at the company neither.
  assert.deepEqual(await value("select public.closed_voices()"), []);
  await console_("chief", "closed_account_keep", X.owner, "想错了");
  assert.deepEqual([await step(X.owner, 500), await value("select public.account_purge_due(10)")], [null, []], "taken back before the server began");
  await console_("chief", "closed_account_clear", X.owner, "主人要求");
  const waiting = (await console_<Page>("chief", "data_left", X.owner)).accounts.items;
  assert.deepEqual(waiting.map(a => [a.id, a.approvedBy, a.startedAt]), [[X.owner, LOGINS.chief, null]]);
  // Only the API server may do it.
  const direct = await pool.connect();
  await direct.query("begin; set local role authenticated");
  await assert.rejects(direct.query("select public.account_purge_step($1, 500)", [X.owner]), code("42501"));
  await direct.query("rollback");
  direct.release();
  await assert.rejects(as_("chief", "select public.account_purge_step($1, 500)", [X.owner]), code("42501"));
  passed("a person decides for one account, and can take it back until the server begins");

  // ---- batch after batch; stopped in the middle, it goes on ----
  const before = await holding(idsOf(Y), idsOf(X));
  const first = await step(X.owner, 4);
  assert.deepEqual([first!.done, first!.counts], [false, { files: 4, chat_messages: 4 }]);
  assert.equal(await value("select count(*)::int from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id where c.owner_id = $1", [X.owner]), 7);
  await assert.rejects(console_("chief", "closed_account_keep", X.owner, "太晚了"), /nothing waiting to be taken back/);
  let batches = 1, last = first;
  while (last?.done === false && batches < 100) { last = await step(X.owner, 4); batches += 1; }
  assert.ok(last?.done === true && batches > 10, `done after ${batches} batches`);
  assert.deepEqual([last.counts.chat_messages, last.counts.dm_messages, last.counts.community_posts, last.counts.community_comments, last.counts.companion_identities], [11, 2, 2, 1, 3]);
  assert.equal(await step(X.owner, 4), null, "done once");
  passed("a closed account is emptied in small batches that can stop anywhere");

  // ---- what is left of the first Owner, in every table ----
  const left = await holding(idsOf(X));
  assert.deepEqual([...left.keys()], [
    "companion_private.account_purges", // when it was emptied, and how many rows
    "companion_private.admin_log", // who did what, when and why
    "companion_private.chat_log_consents", "companion_private.covenant_acceptances", "companion_private.legal_acceptances", // that consent was given
    "companion_private.chat_reports", "companion_private.community_reports", "companion_private.dm_reports", "companion_private.media_review_grants", "companion_private.report_media", // evidence, 90 days
    "companion_private.cost_carry", "companion_private.voice_usage", "companion_private.wallet_entries", "companion_private.wallets", // accounts
    "companion_private.billing_memberships", "companion_private.billing_purchases", // what was bought: for the books, and for a refund that comes later
    "companion_private.dm_conversations", "companion_private.dm_members", "companion_private.dm_messages", // the other person's half
    "companion_private.limit_hits", // that they used up a day's calls, for 30 days
    "companion_private.media_trash", // files still to be deleted
    "companion_private.owner_voices", // the voice still to be deleted at the company that made it
    "public.audit_events", "public.compute_budgets", "public.compute_ledger_entries", "public.compute_transactions",
    "public.community_actors", "public.community_bookmarks", "public.community_comment_likes", "public.community_comments", "public.community_likes", "public.community_posts", // "[已删除]", and what others did under it
    "public.companions", "public.owners", // empty rows the others point at
    "storage.objects",
  ].sort());
  const empty = async (table: string, id: string) => (await pool.query(`select * from ${table} where id = $1`, [id])).rows[0] as Record<string, unknown>;
  const owner = await empty("public.owners", X.owner);
  assert.deepEqual([owner.status, owner.display_name, owner.avatar_url, owner.auth_user_id], ["DELETED", null, null, null]);
  for (const id of [X.companion, X.gone]) {
    const companion = await empty("public.companions", id);
    assert.deepEqual([companion.status, companion.avatar, companion.together_since, companion.portability_handle, companion.current_identity_version_id], ["DELETED", null, null, null, null]);
  }
  const human = await empty("public.community_actors", X.human);
  assert.deepEqual([human.human_display_name, human.human_bio, (await empty("public.community_actors", X.ai)).social_twin_id], [null, "", null]);
  for (const id of [X.post, X.aiPost]) {
    const post = await empty("public.community_posts", id);
    assert.deepEqual([post.body, post.deleted_at !== null, post.mentions, post.social_persona_id], ["[已删除]", true, [], null]);
  }
  assert.equal(await value("select count(*)::int from auth.users where id = $1", [X.subject]), 0, "the sign-in is gone, with its identity, sessions and log");
  // No word of theirs anywhere but in the evidence, whose 90 days have not run out.
  assert.deepEqual([...(await holding([X.mark])).keys()], ["companion_private.admin_log", "companion_private.chat_reports", "companion_private.community_reports", "companion_private.dm_reports"]);
  const logged = (await pool.query("select action, reason, detail from companion_private.admin_log where owner_id = $1 order by id", [X.owner])).rows;
  assert.deepEqual([...logged.slice(0, 2), ...logged.slice(-2)].map(row => [row.action, Object.keys(row.detail)]),
    [["REMOVE_COMMENT", ["body"]], ["SUPPORT_MESSAGE", []], ["CLEAR_CLOSED_ACCOUNT", []], ["PURGE_OWNER", Object.keys(last.counts)]]);
  assert.match(logged.at(-1)!.reason, new RegExp(LOGINS.chief), "whose decision it was");
  assert.ok(Object.values(logged.at(-1)!.detail as object).every(n => typeof n === "number"), "counts, never content");
  // The call that never came back is closed, and its credits given back.
  assert.equal(await value("select status from public.compute_ledger_entries where transaction_id = $1 order by sequence desc limit 1", [X.openTx]), "FAILED");
  assert.deepEqual((await pool.query("select w.free_credits::int as credits, b.reserved_calls, b.settled_calls from companion_private.wallets w join public.compute_budgets b on b.owner_id = w.owner_id where w.owner_id = $1", [X.owner])).rows,
    [{ credits: 57, reserved_calls: 0, settled_calls: 1 }]);
  passed("of the emptied account only accounts, records and empty rows are left, and no word of it");

  // ---- the second Owner ----
  assert.deepEqual(await holding(idsOf(Y), idsOf(X)), before, "nothing that is only theirs changed");
  assert.equal(await value("select body from public.community_comments where id = $1", [Y.comment]), `${Y.mark}的评论`, "their comment under a deleted post stays theirs");
  assert.deepEqual((await pool.query("select id, body from companion_private.dm_messages where conversation_id = $1 and sender_id = $2 order by body", [conversation, Y.human])).rows,
    saidByY.map((id, n) => ({ id, body: `${Y.mark}的私信${n}` })), "and so do their private messages");
  assert.deepEqual((await pool.query("select body from companion_private.dm_messages where conversation_id = $1 and sender_id = $2", [conversation, X.human])).rows, [{ body: "[已删除]" }],
    "of the first one's, only that the reported one was there");
  const asY = new PgOwnerExecutor(pool, Y.subject);
  assert.equal((await asY.query<{ r: { status: string } | null }>("select public.owner_closing() as r", [])).rows[0]!.r, null);
  // Rows nobody may change still cannot be changed: of an open account at all, of an emptied one beyond what the purge does.
  for (const [sql, values] of [["delete from public.companion_identities where owner_id = $1", [Y.owner]], ["delete from public.life_events where owner_id = $1", [Y.owner]],
    ["update companion_private.admin_log set detail = '{}' where owner_id = $1", [Y.owner]], ["delete from companion_private.admin_log where owner_id = $1", [X.owner]],
    ["update companion_private.admin_log set reason = '改' where owner_id = $1", [X.owner]], ["delete from public.audit_events where owner_id = $1", [X.owner]],
    ["delete from public.compute_ledger_entries where owner_id = $1", [X.owner]]] as const) {
    await assert.rejects(pool.query(sql, [...values]), code("55000"), sql);
  }
  assert.deepEqual((await pool.query("select display_name, (select count(*)::int from public.community_post_topics k where k.topic_id = t.id) as posts from public.community_topics t where display_name = any($1) order by 1",
    [["大家的话题", X.mark, Y.mark]])).rows, [{ display_name: Y.mark, posts: 1 }, { display_name: "大家的话题", posts: 1 }], "a topic others use stays, one of the first Owner's alone does not");
  passed("the other Owner's data is untouched, and what may not be changed still cannot be");

  // ---- the evidence runs out ----
  await value("select public.account_evidence_expire()");
  assert.ok((await holding([X.mark])).has("companion_private.community_reports"), "not before 90 days");
  await pool.query("update companion_private.community_reports set created_at = now() - interval '91 days'");
  await pool.query("update companion_private.dm_reports set created_at = now() - interval '91 days'");
  await pool.query("update companion_private.chat_reports set created_at = now() - interval '91 days'");
  await pool.query("alter table companion_private.admin_log disable trigger admin_log_immutable");
  await pool.query("update companion_private.admin_log set created_at = now() - interval '91 days'");
  await pool.query("alter table companion_private.admin_log enable trigger admin_log_immutable");
  await value("select public.account_evidence_expire()");
  assert.deepEqual([...(await holding([X.mark])).keys()], [], "no word of theirs anywhere");
  assert.deepEqual((await pool.query("select evidence->>'body' as evidence, details, reason, status from companion_private.community_reports where id = $1", [X.report])).rows,
    [{ evidence: "（账号已注销，原文已删除）", details: "", reason: "HARASSMENT", status: "SUBMITTED" }], "that there was a report stays");
  assert.equal(await value("select evidence->>'body' from companion_private.community_reports where id = $1", [Y.report]), `${Y.mark}的动态`, "about an open account it stays whole");
  await pool.query("update companion_private.account_purges set finished_at = now() - interval '91 days' where owner_id = $1", [X.owner]);
  await value("select public.account_evidence_expire()");
  assert.equal(await value("select evidence_cleared_at is not null from companion_private.account_purges where owner_id = $1", [X.owner]), true, "looked at for the last time");
  passed("evidence about an emptied account is kept 90 days from the report, then only that there was one");

  // ---- the files: opened to a cleaner a few at a time ----
  const cleaner = randomUUID(), stranger = randomUUID();
  for (const id of [cleaner, stranger]) await put("auth.users", { id });
  const files = [X.avatar, X.picture, X.spare, X.postPicture];
  assert.equal(await value("select count(*)::int from companion_private.media_trash where object_name = any($1)", [files]), 4, "also the one that never got on a message");
  // The reported post's picture waits for its report, as in 0091.
  await put("companion_private.report_media", { report_id: X.report, object_name: X.postPicture, position: 9, held_until: "2099-01-01T00:00:00Z" });
  await assert.rejects(value("select public.media_trash_claim($1, 10)", [Y.subject]), code("22023"), "an Owner's sign-in is no cleaner");
  await assert.rejects(value("select public.media_trash_claim(null, 10)"), code("22023"));
  const remove = "delete from storage.objects where bucket_id = 'media' and name = any($1) returning name";
  assert.deepEqual(await as(cleaner, remove, [files]), [], "nothing before the database opens it");
  const opened = await value<string[]>("select public.media_trash_claim($1, 10)", [cleaner]);
  assert.deepEqual([...opened].sort(), files.slice(0, 3).sort());
  assert.deepEqual(await value("select public.media_trash_claim($1, 10)", [cleaner]), [], "handed out once");
  assert.deepEqual(await as(stranger, remove, [files]), [], "to nobody else");
  assert.deepEqual(await as(cleaner, "select name from storage.objects where bucket_id = 'media'", []), [...opened].sort(), "and it sees nothing else");
  assert.deepEqual(await as(cleaner, remove, [[...opened.slice(0, 2), Y.avatar]]), opened.slice(0, 2).sort());
  assert.equal(await value("select public.media_trash_done($1)", [opened]), 2, "a file Storage still has stays on the list");
  assert.equal(await value("select count(*)::int from storage.objects where owner_id = $1", [Y.subject]), 4);
  passed("the files go through Storage, opened to the cleaner's sign-in alone; a reported one waits for its report");

  // ---- the job, end to end, and the voice ----
  const Z = person("丙丙丙", "c");
  Z.postPicture = file(Z.human);
  await rows(Z);
  const asZ = new PgOwnerExecutor(pool, Z.subject);
  // Imports from before 0.10.0 keep their texts through the deploy and every round, approved or not.
  const drafts = [randomUUID(), randomUUID(), randomUUID()];
  for (const [n, id] of drafts.entries()) {
    await put("companion_private.companion_imports", { id, owner_id: Z.owner, ...(n === 2 ? {} : { companion_id: n === 0 ? Z.gone : Z.companion }), status: n === 2 ? "REVIEWABLE" : "APPROVED", original_sha256: HASH("e"), byte_length: 10,
      parser_version: "import-parser/1", policy_version: "1", source_format: "CHARACTER_CARD_JSON_V2", normalized_draft: { candidates: [{ id: "m", field: "memory", value: `${Z.mark}一起看过海`, approvable: true }] },
      import_idempotency_key_hash: HASH(String(n)), request_hash: HASH("e"), from_before: true, created_at: "2026-10-01T00:00:00Z" });
  }
  assert.equal(await job.round(), 0);
  const words = async () => (await pool.query("select id, normalized_draft->'candidates'->0->>'value' as value from companion_private.companion_imports where id = any($1) order by array_position($1, id)", [drafts])).rows.map(row => row.value);
  assert.deepEqual(await words(), Array(3).fill(`${Z.mark}一起看过海`));
  // The avatar of the deleted one: its Owner can neither delete the file nor put another in its place, and taking it down and up again changes nothing.
  const face = file("avatar");
  await put("storage.objects", { bucket_id: "media", name: face, owner_id: Z.subject, metadata: { size: 1 } });
  await pool.query("update public.companions set avatar = $2 where id = $1", [Z.gone, `upload:${face.slice(7)}`]);
  assert.deepEqual(await as(Z.subject, "delete from storage.objects where bucket_id = 'media' and name = $1 returning name", [face]), []);
  await put("companion_private.picture_reviews", { object_name: face, owner_id: Z.owner, companion_id: Z.gone, outcome: "REMOVED", reviewed_by: "x" });
  await assert.rejects(console_("boss", "picture_restore", face, "放回去"), /image not found/);
  // One of its Companions was deleted earlier, by its Owner, and a person empties that one alone.
  const waitingOnes = (await console_<Page>("chief", "data_left", Z.owner)).companions;
  assert.deepEqual(waitingOnes.items.map(c => [c.id, c.versions]), [[Z.gone, 1]]);
  assert.match(await seen("chief", ["deleted_companion_read", Z.gone, "先看看"]), /"imports": ?\[\{"field": ?"memory", ?"value": ?"丙丙丙一起看过海"/);
  await console_("chief", "deleted_companion_clear", Z.gone, "核对过了");
  assert.deepEqual((await console_<Page>("chief", "data_left", Z.owner)).companions.items, []);
  assert.deepEqual([await words(), await value("select count(*)::int from companion_private.media_trash where object_name = $1", [face])], [[null, ...Array(2).fill(`${Z.mark}一起看过海`)], 1]);
  // An avatar somebody uses again is not the cleaner's, however long its file waited.
  await pool.query("update public.companions set avatar = $2 where id = $1", [Z.companion, `upload:${face.slice(7)}`]);
  assert.ok(!(await value<string[]>("select public.media_trash_claim($1, 500)", [cleaner])).includes(face));
  await pool.query("update public.companions set avatar = null where id = $1", [Z.companion]);
  // In one go only those of open accounts and living Companions.
  const closedOne = randomUUID();
  await put("companion_private.companion_imports", { id: closedOne, owner_id: X.owner, status: "REVIEWABLE", original_sha256: HASH("e"), byte_length: 10, parser_version: "import-parser/1", policy_version: "1",
    source_format: "CHARACTER_CARD_JSON_V2", normalized_draft: { candidates: [{ id: "m", field: "memory", value: "还没决定的", approvable: true }] }, import_idempotency_key_hash: HASH("f"), request_hash: HASH("e"), from_before: true, created_at: "2026-10-01T00:00:00Z" });
  assert.equal((await console_<{ oldImports: number }>("chief", "data_left", null)).oldImports >= 2, true);
  assert.ok(await console_<number>("chief", "old_imports_clear", "不留草稿了") >= 2);
  assert.deepEqual([await words(), await value("select count(*)::int from companion_private.companion_imports where id = $1", [drafts[2]])], [[null, null], 0], "the one nobody approved goes whole");
  assert.equal(await value("select normalized_draft->'candidates'->0->>'value' from companion_private.companion_imports where id = $1", [closedOne]), "还没决定的", "a closed account's goes with the account");
  await pool.query("delete from companion_private.companion_imports where id = $1", [closedOne]);
  await assert.rejects(console_("chief", "old_imports_clear", "再来一次"), /nothing left to delete/);
  assert.doesNotMatch(JSON.stringify((await console_<{ personas: { document: object }[] }>("chief", "deleted_companion_read", Z.gone, "再看一眼")).personas.map(p => p.document)), /[^[\]{},]/, "nothing left in any version");
  assert.deepEqual((await pool.query("select action, operator, reason from companion_private.admin_log where target_id = $1 order by id", [Z.gone])).rows,
    [{ action: "READ_DELETED_COMPANION", operator: LOGINS.chief, reason: "先看看" }, { action: "CLEAR_DELETED_COMPANION", operator: LOGINS.chief, reason: "核对过了" }, { action: "READ_DELETED_COMPANION", operator: LOGINS.chief, reason: "再看一眼" }]);
  assert.equal(await value("select identity_document->>'body' is not null or identity_document <> '{}' from public.companion_identities where companion_id = $1 limit 1", [Z.companion]), true, "the one that lives is untouched");
  await asZ.query("select public.account_close()", []);
  // The first one's voice goes with the decision about it; the one just closed keeps everything, its voice too.
  assert.equal(await job.round(), 0);
  assert.deepEqual([forgotten, await value("select status from companion_private.owner_voices where owner_id = $1", [Z.owner]), await value("select status from companion_private.owner_voices where owner_id = $1", [Y.owner])], [["voice-a"], "REMOVED", "READY"]);
  await console_("chief", "closed_account_clear", Z.owner, "主人注销前要求的");
  const done = await job.round();
  assert.equal(done, 1);
  assert.deepEqual(forgotten, ["voice-a", "voice-c"]);
  assert.deepEqual([...(await holding([Z.mark])).keys()], ["companion_private.chat_reports"]);
  const line = lines.find(entry => entry.ownerId === Z.owner)!;
  assert.deepEqual([line.event, Object.values(line.rows as object).every(n => typeof n === "number"), JSON.stringify(lines).includes(Z.mark)], ["account_purged", true, false]);
  const page = await console_<Page>("chief", "data_left", null);
  assert.deepEqual([page.keepDays, page.voices, page.recent.slice(0, 2).map(r => [r.ownerId, r.approvedBy, r.files]), page.accounts.items.some(a => a.id === X.owner || a.id === Z.owner)],
    [500, 0, [[Z.owner, LOGINS.chief, 4], [X.owner, LOGINS.chief, 4]], false]);
  passed("one deleted Companion is emptied by hand; the job empties the accounts decided on and logs counts");

  // ---- who is in control: the script of whoever runs the database ----
  const script = (input: string, ...args: string[]) => {
    const run = spawnSync("bash", ["backend/scripts/data-controller.sh", ...args], { input, encoding: "utf8", env: { ...process.env, ADMIN_DB: connectionString } });
    return { status: run.status, said: run.stdout + run.stderr };
  };
  const rights = async () => Promise.all((["chief", "boss", "amy"] as const).map(async who => (await console_<{ data: string }>(who, "whoami")).data));
  const shown = script("");
  assert.ok(shown.status === 0 && shown.said.includes(`现在的最高控制人：${LOGINS.chief}`) && shown.said.includes(`  ${LOGINS.boss}\n`) && !shown.said.includes(LOGINS.amy), shown.said);
  for (const [input, login] of [["yes\n", LOGINS.amy], ["yes\n", "nobody_here"], ["yes\n", "x'; drop table"], ["yes\n", `${LOGINS.boss}' or 'a'='a`], ["no\n", LOGINS.boss], ["", LOGINS.boss]] as const) assert.equal(script(input, login).status, 1, login);
  assert.deepEqual(await rights(), ["CLEAR", "NONE", "NONE"], "a 客服, nobody, or without a yes: nothing changed");
  assert.equal(script("yes\n", LOGINS.boss, LOGINS.amy).status, 1);
  assert.deepEqual(await rights(), ["CLEAR", "NONE", "NONE"], "one wrong name among several: nothing changed");
  await console_("chief", "data_access_set", LOGINS.boss, "VIEW", "交接前先看看");
  const moved = script("yes\n", LOGINS.boss);
  assert.equal(moved.status, 0, moved.said);
  assert.deepEqual([await rights(), await value("select count(*)::int from companion_private.data_access where login = $1", [LOGINS.boss])], [["NONE", "CLEAR", "NONE"], 0], "whoever is not named is taken back");
  assert.match(moved.said, new RegExp(`要收回：${LOGINS.chief}`));
  assert.equal(await value("select count(*)::int from companion_private.admin_log where action = 'DATA_CONTROLLER' and target_id = $1", [LOGINS.boss]), 1);
  // Two of them, with the same rights; naming both again changes nothing, and naming one takes the other back.
  const since = await value<string>("select max(id)::text from companion_private.admin_log");
  const notes = () => value("select string_agg(target_id || ' ' || right(reason, 2), ', ' order by id) from companion_private.admin_log where action = 'DATA_CONTROLLER' and id > $1", [since]);
  assert.equal(script("yes\n", LOGINS.boss, LOGINS.chief, LOGINS.boss).status, 0);
  assert.deepEqual(await rights(), ["CLEAR", "CLEAR", "NONE"]);
  for (const who of ["chief", "boss"] as const) {
    await console_(who, "data_access_set", LOGINS.amy, "VIEW", "两个人都能授权");
    await console_(who, "data_access_set", LOGINS.amy, "NONE", "两个人都能收回");
  }
  await assert.rejects(console_("chief", "data_access_set", LOGINS.boss, "NONE", "收回另一个"), "neither takes the other's away in the console");
  const again = script("yes\n", LOGINS.chief, LOGINS.boss);
  assert.ok(again.status === 0 && again.said.includes("没有动"), again.said);
  assert.equal(script("yes\n", LOGINS.boss).status, 0);
  assert.deepEqual(await rights(), ["NONE", "CLEAR", "NONE"]);
  assert.equal(await notes(), `${LOGINS.chief} 设定, ${LOGINS.chief} 收回`, "the log has who came and who went");
  // Whatever the login is called: the database quotes it.
  await pool.query(`drop role if exists "李.威"; create role "李.威" login in role companion_admin`);
  assert.equal(script("yes\n", "李.威").status, 0);
  assert.equal(await value("select pg_has_role('李.威', 'companion_controller', 'MEMBER')"), true);
  assert.equal(script("yes\n", LOGINS.boss).status, 0);
  await pool.query(`drop role "李.威"`);
  // One whose login is switched off is still the one in control, and is told and taken back as well.
  await pool.query(`alter role ${LOGINS.boss} nologin`);
  assert.match(script("").said, new RegExp(`现在的最高控制人：${LOGINS.boss}`));
  assert.equal(script("yes\n", LOGINS.chief).status, 0);
  await pool.query(`alter role ${LOGINS.boss} login`);
  assert.deepEqual(await rights(), ["CLEAR", "NONE", "NONE"]);
  assert.ok(![shown, moved].some(run => run.said.includes("postgresql://")), "never the connection string");
  passed("only who runs the database says who is in control, one or several, and the log has it");
} finally {
  await pool.query("update companion_private.closed_account_policy set keep_days = 30");
  for (const key of ["GROUP_CHAT_CREATE", "GROUP_CHAT_SEND"]) await setFeature(key, false).catch(() => undefined);
  await pool.query(Object.values(LOGINS).map(login => `drop role if exists ${login}`).join("; ")).catch(() => undefined);
  await pool.end();
}
