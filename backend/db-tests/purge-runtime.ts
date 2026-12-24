/**
 * Closed accounts (migration 0139), against the seeded development database: two Owners with something
 * in every table that hangs on an Owner; one closes the account, the days run out, and what is left of
 * them afterwards is read back from every table there is.
 *
 * Adding a table that holds something of an Owner? With `owner_id references public.owners on delete
 * cascade` (or the id of a Companion, or of a chat or anything else that is deleted, the same way) it is
 * emptied without a word here. Anything else fails this suite until account_purge_step deals with it,
 * and `rows` below has one.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { AccountPurger } from "../src/accounts/purge.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const server = new PgOwnerExecutor(pool, null);
const LOGINS = { boss: "purge_test_boss", amy: "purge_test_support" } as const, PASSWORD = "purge-test-only";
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
  await put("companion_private.skills", { id: v.skill, title: mark, summary: mark, body: mark, author_id: owner, status: "APPROVED" });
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

  // ---- closing, and the days in between ----
  const asX = new PgOwnerExecutor(pool, X.subject);
  await setFeature("CLOSED_ACCOUNT_PURGE", true);
  const closed = (await asX.query<{ r: { purgeAfter: string } }>("select public.account_close() as r", [])).rows[0]!.r;
  assert.ok(Math.abs(Date.parse(closed.purgeAfter) - Date.now() - 30 * 86_400_000) < 60_000);
  assert.deepEqual([await step(X.owner, 500), await value("select public.account_purge_due(10)")], [null, []], "not before its day");
  assert.deepEqual(await step(Y.owner, 500), null, "nor ever an open account");
  // The day the Owner was told stands, whatever the operators set afterwards.
  await pool.query("update companion_private.closed_account_policy set keep_days = 1");
  await pool.query("update public.owners set closed_at = now() - interval '5 days' where id = $1", [X.owner]);
  const standing = (await asX.query<{ r: { purgeAfter: string } }>("select public.owner_closing() as r", [])).rows[0]!.r;
  assert.deepEqual([await step(X.owner, 500), Date.parse(standing.purgeAfter)], [null, Date.parse(closed.purgeAfter)]);
  await pool.query("update companion_private.closed_account_policy set keep_days = 30");
  await pool.query("update public.owners set closed_at = now() - interval '31 days', purge_promised = now() - interval '1 day' where id = $1", [X.owner]);
  await setFeature("CLOSED_ACCOUNT_PURGE", false);
  assert.deepEqual([await step(X.owner, 500), await value("select public.account_purge_due(10)")], [null, []], "nor while the operators' switch is off");
  await setFeature("CLOSED_ACCOUNT_PURGE", true);
  assert.ok((await value<string[]>("select public.account_purge_due(10)")).includes(X.owner));
  // Only the API server may ask for it.
  const direct = await pool.connect();
  await direct.query("begin; set local role authenticated");
  await assert.rejects(direct.query("select public.account_purge_step($1, 500)", [X.owner]), code("42501"));
  await direct.query("rollback");
  direct.release();
  passed("nothing is deleted before its day, of an open account, or while the switch is off");

  // ---- batch after batch; stopped in the middle, it goes on ----
  const before = await holding(idsOf(Y), idsOf(X));
  const first = await step(X.owner, 4);
  assert.deepEqual([first!.done, first!.counts], [false, { files: 4, chat_messages: 4 }]);
  assert.equal(await value("select count(*)::int from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id where c.owner_id = $1", [X.owner]), 7);
  await setFeature("CLOSED_ACCOUNT_PURGE", false);
  assert.equal(await step(X.owner, 4), null, "switched off in the middle: it stops");
  await setFeature("CLOSED_ACCOUNT_PURGE", true);
  let batches = 1, last = first;
  while (last?.done === false && batches < 100) { last = await step(X.owner, 4); batches += 1; }
  assert.ok(last?.done === true && batches > 10, `done after ${batches} batches`);
  assert.deepEqual([last.counts.chat_messages, last.counts.dm_messages, last.counts.community_posts, last.counts.community_comments, last.counts.companion_identities], [11, 2, 2, 1, 2]);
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
    "companion_private.dm_conversations", "companion_private.dm_members", "companion_private.dm_messages", // the other person's half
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
  assert.deepEqual(logged.map(row => [row.action, Object.keys(row.detail)]), [["REMOVE_COMMENT", ["body"]], ["SUPPORT_MESSAGE", []], ["PURGE_OWNER", Object.keys(last.counts)]]);
  assert.ok(Object.values(logged[2].detail as object).every(n => typeof n === "number"), "counts, never content");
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
  const as = async (subject: string, sql: string, values: unknown[]) => {
    const client = await pool.connect();
    try {
      await client.query(`begin; set local role authenticated; select set_config('request.jwt.claim.sub','${subject}',true)`);
      const result = await client.query(sql, values);
      await client.query("commit");
      return result.rows.map(row => Object.values(row)[0] as string).sort();
    } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); }
  };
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
  // Closed while deletion was off: told no day, so the operators' number of days goes for it, also a later one.
  await setFeature("CLOSED_ACCOUNT_PURGE", false);
  assert.equal((await new PgOwnerExecutor(pool, Z.subject).query<{ r: { purgeAfter: null } }>("select public.account_close() as r", [])).rows[0]!.r.purgeAfter, null);
  await setFeature("CLOSED_ACCOUNT_PURGE", true);
  await pool.query("update public.owners set closed_at = now() - interval '10 days' where id = $1", [Z.owner]);
  const forgotten: string[] = [], lines: Record<string, unknown>[] = [];
  const job = new AccountPurger({ server, rows: 50, log: line => lines.push(line), voices: { provider: "minimax", forget: async voice => { forgotten.push(voice); } } });
  assert.equal(await job.round(), 0);
  assert.deepEqual([forgotten.filter(voice => voice.startsWith("voice-")).sort(), await value("select count(*)::int from companion_private.owner_voices where owner_id = any($1)", [[X.owner, Z.owner]])], [["voice-a", "voice-c"], 0],
    "a closed account's voice is deleted at the company at once, not after the days");
  assert.equal(await value("select status from companion_private.owner_voices where owner_id = $1", [Y.owner]), "READY");

  // ---- the console ----
  await pool.query(`drop role if exists ${LOGINS.boss}; drop role if exists ${LOGINS.amy};
    create role ${LOGINS.boss} login password '${PASSWORD}' in role companion_admin; create role ${LOGINS.amy} login password '${PASSWORD}' in role companion_support`);
  const console_ = async <T>(who: keyof typeof LOGINS, sql: string, values: unknown[] = []): Promise<T> => {
    const url = new URL(connectionString!);
    url.username = LOGINS[who];
    url.password = PASSWORD;
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try { return Object.values((await client.query(sql, values)).rows[0] ?? {})[0] as T; } finally { await client.end(); }
  };
  type Page = { enabled: boolean; keepDays: number; kept: number; due: number; files: number; voices: number; recent: { ownerId: string; finishedAt: string | null; rows: number; files: number }[] };
  const page = await console_<Page>("boss", "select companion_admin.closed_accounts()");
  assert.deepEqual([page.enabled, page.keepDays, page.voices, page.recent[0]!.ownerId, page.recent[0]!.files, page.recent[0]!.finishedAt !== null], [true, 30, 0, X.owner, 4, true]);
  assert.equal(page.files, 2);
  await assert.rejects(console_("amy", "select companion_admin.closed_accounts()"), code("42501"));
  await assert.rejects(console_("amy", "select companion_admin.closed_account_days_set(1, 'x')"), code("42501"));
  for (const days of [0, 3651, null]) await assert.rejects(console_("boss", "select companion_admin.closed_account_days_set($1, 'x')", [days]), code("22023"));
  await console_("boss", "select companion_admin.closed_account_days_set(7, '改成一周')");
  assert.deepEqual((await pool.query("select operator, reason, detail from companion_private.admin_log where action = 'CLOSED_ACCOUNT_DAYS'")).rows,
    [{ operator: LOGINS.boss, reason: "改成一周", detail: { before: 30, days: 7 } }]);
  const due = await console_<Page>("boss", "select companion_admin.closed_accounts()");
  assert.equal(due.due, page.due + 1, "ten days are now enough");
  const done = await job.round();
  assert.ok(done >= 1, String(done));
  assert.deepEqual([...(await holding([Z.mark])).keys()], ["companion_private.chat_reports"]);
  const line = lines.find(entry => entry.ownerId === Z.owner)!;
  assert.deepEqual([line.event, Object.values(line.rows as object).every(n => typeof n === "number"), JSON.stringify(lines).includes(Z.mark)], ["account_purged", true, false]);
  passed("the job empties what is due and logs counts; the days are a 主管's to set");
} finally {
  await pool.query("update companion_private.closed_account_policy set keep_days = 30");
  for (const key of ["CLOSED_ACCOUNT_PURGE", "GROUP_CHAT_CREATE", "GROUP_CHAT_SEND"]) await setFeature(key, false).catch(() => undefined);
  await pool.query(`drop role if exists ${LOGINS.boss}; drop role if exists ${LOGINS.amy}`).catch(() => undefined);
  await pool.end();
}
