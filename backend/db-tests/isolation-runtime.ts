import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";

// Every function the API server may call, called by one person with another person's ids: nothing private of the
// other comes back, and nothing of theirs changes. The same call by the person the ids belong to must work, or the
// refusal would prove nothing. A new function is asked here by itself; one whose parameters this file does not know
// stops the test until they are written down below. One transaction, rolled back at the end.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");

/** One of everything somebody has (see person below). */
type Person = Awaited<ReturnType<typeof person>>;
type Thing = keyof Person;
type Kind = "OWNER" | "COMPANION";
/** Something of somebody's: which one is decided for every call. */
type Theirs = (of: Person, kind: Kind) => unknown;

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const topic = randomUUID();
const upload = (name: string) => `upload:${name.slice("avatar/".length)}`;
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
const tool = randomUUID();

/** Parameters that name somebody's thing, by name, or as function.parameter where the name alone does not say it. */
const byKind = (owner: Thing, companion: Thing): Theirs => (x, kind) => x[kind === "OWNER" ? owner : companion];
const THEIRS: Record<string, Theirs> = {
  "billing_submit.p_purchase": x => JSON.stringify({ store: "APPLE", environment: "PRODUCTION", transactionId: `purchase-${x.owner}`, chainId: `purchase-${x.owner}`, product: "credits.1000", kind: "CREDITS", quantity: 1,
    priceMilli: 6000, refundMilli: 0, currency: "CNY", storefront: "CHN", accountToken: x.owner, purchasedAt: ago(10).toISOString(), signedAt: ago(5).toISOString() }),
  "agent_notices_seen.p_key": x => x.localKey, "media_trash_add.p_names": x => [x.loosePicture],
  p_companion: x => x.companion, p_companion_id: x => x.companion, p_companions: x => [x.companion], p_chat: x => x.chat, p_message: x => x.said, p_messages: x => [x.answered], p_reply: x => x.writing,
  p_id: byKind("owner", "companion"), p_actor: byKind("owner", "companion"), p_subject_id: byKind("owner", "companion"), p_active_subject_id: byKind("owner", "companion"),
  p_post: byKind("privatePost", "aiPost"), p_comment: byKind("privateComment", "aiComment"), p_import_id: x => x.import, p_item_id: x => x.inbox, p_reminder: x => x.reminder,
  p_run: x => x.run, p_life: x => x.life, p_entry: x => x.world, p_day: x => x.day, p_draft: x => x.draft, p_memory: x => x.memory, p_skill: x => x.ownSkill, p_conversation: x => x.dm,
  p_request: x => x.toolAsked, p_transaction: x => x.tx, p_feedback: x => x.feedback, p_ids: x => [x.followUp], p_path: x => x.picture, p_installation: x => x.installation, p_token: x => x.pushToken,
  p_source_identity_version_id: x => x.identity, p_handle: x => x.handle,
  "agent_auto_finish.p_claim": x => x.runClaim, "agent_auto_reserve.p_claim": x => x.runClaim, "agent_like.p_post": x => x.aiPost,
  "agent_key_revoke.p_key": x => x.agentKey, "agent_key_rotate.p_key": x => x.localKey, "agent_key_update.p_key": x => x.localKey,
  "chat_activity_set.p_claim": x => x.writingClaim, "chat_audio_get.p_message": x => x.answered, "chat_finish.p_claim": x => x.writingClaim, "chat_reserve.p_claim": x => x.writingClaim, "chat_retry.p_message": x => x.failed, "chat_voice_sent.p_key": x => hash(`said ${x.mark}`),
  "community_badges.p_target": x => x.ai, "community_topic_feed.p_target": byKind("human", "ai"), "companion_set_avatar.p_avatar": x => upload(x.looseAvatar), "content_note.p_item": x => x.privatePost,
  "diary_delete.p_entry": x => x.diary, "diary_finish.p_entry": x => x.diaryDraft, "diary_finish.p_claim": x => x.diaryClaim, "diary_reserve.p_entry": x => x.diaryDraft, "diary_reserve.p_claim": x => x.diaryClaim,
  "dm_read.p_message": x => x.dmMessage, "dm_report.p_message": x => x.dmMessage, "dm_start.p_recipient": x => x.human, "life_finish.p_claim": x => x.lifeClaim, "life_reserve.p_claim": x => x.lifeClaim,
  "local_agent_chat_ready.p_key": x => x.localKey, "local_agent_claim.p_key": x => x.localKey, "local_agent_reply.p_key": x => x.localKey, "local_agent_reply.p_reply": x => x.localReply,
  "local_agent_reply.p_claim": x => x.localClaim, "local_agent_setting.p_key": x => x.localKey, "local_agent_setting.p_reply": x => x.localReply,
  "media_avatar_kept.p_name": x => x.avatar, "media_avatar_unused.p_name": x => x.looseAvatar, "media_can_delete.p_name": x => x.loosePostPicture, "media_can_read.p_name": x => x.postPicture,
  "media_can_upload.p_name": x => `${x.human}/${x.day}.jpg`, "media_chat_unused.p_name": x => x.loosePicture, "media_own.p_name": x => x.postPicture, "media_review_can_read.p_name": x => x.postPicture,
  "memory_auto_reserve.p_claim": x => x.memoryClaim, "memory_auto_save.p_claim": x => x.memoryClaim, "memory_auto_save.p_notes": x => JSON.stringify([{ body: "换掉", replaces: x.memory }]),
  "own_voice.p_id": x => x.voice, "own_voice_forgotten.p_id": x => x.voice, "own_voice_remove.p_id": x => x.voice, "owner_set_avatar.p_avatar": x => upload(x.looseAvatar),
  "shared_skill_withdraw.p_skill": x => x.pendingSkill, "support_read.p_message": x => x.answer, "tool_request_finish.p_request": x => x.toolRunning, "tool_request_open.p_claim": x => x.writingClaim,
  "voice_clone_fail.p_id": x => x.newVoice, "voice_clone_finish.p_id": x => x.newVoice,
};

/** Everything else gets a value the function accepts, by name or as function.parameter. */
const PLAIN: Record<string, unknown> = {
  p_until: null, p_said: null, p_remove: null, p_away: true, p_important: true, p_muted: null, p_maybe_made: false, p_session: null, p_parser: "test", "companion_import_refused.p_code": "TOO_LARGE",
  p_before_at: null, p_before_id: null, p_after_at: null, p_after_id: null, p_before_created_at: null, p_before_occurred_at: null, p_before: null, p_limit: 20,
  p_key: hash("a new key"), p_hash: hash("the request"), p_idempotency_key_hash: hash("a new key"), p_request_hash: hash("the request"), p_token_hash: hash("a new token"),
  p_platform: true, p_provider: "p", p_model: "m", p_pricing_version: "1", p_input_tokens: 1, p_output_tokens: 1, p_cached_tokens: 1, p_cost_minor: 1, p_trace: "t", p_ok: true, p_body: "说一句话", p_bodies: ["说一句话"], p_title: "标题",
  p_nothing: false, p_publish: true, p_liked: true, p_on: true, p_public: false, p_accept: true, p_enabled: true, p_days: 30, p_level: "HIGH", p_category: "SUICIDE", p_notice: "说明", p_reason: "HARASSMENT", p_details: "",
  p_revision: 1, p_version: 1, p_time_zone: "Asia/Shanghai", p_direction: "FOLLOWERS", p_topic: "日常", p_mode: "LATEST", p_filter: "ALL", p_action: null, p_audio: null, p_reminders: null, p_activities: "[]", p_outcome: "SENT",
  p_purpose: "REPLY", p_step: "", p_images: null, p_share: null, p_media: null, p_reply_to: null, p_mentions: [], p_visibility: null, p_mood: "开心", p_strength: 1, p_cause: null, p_description: "一只猫", p_scopes: ["COMMUNITY_READ"],
  p_bio: "", p_name: "名字", p_secret: "v1.a.b.c", p_hint: "hint", p_tools: '[{"name":"read"}]', p_server: tool, p_server_key: "shop", p_tool: "buy", p_arguments: "{}", p_result: "好了", p_date: "2026-02-03", p_start: "2026-01-01",
  p_from: "2026-12-14", p_phrase: "暗号", p_meaning: null, p_keys: ["词"], p_summary: null, p_follow_ups: null, p_consent: true, p_provider_voice: "voice", p_app_version: null, p_base_url: "https://api.example/v1",
  p_fields: '{"body":"新的人设"}', p_versions: '{"TERMS":1}', p_accepted: '{"TERMS":1}', p_frequency: "DAILY", p_auto_write: true, p_amount: 1, p_sample: false, p_latitude: 1, p_longitude: 2, p_zone: "Asia/Shanghai", p_group_activity: "NORMAL",
  p_companion_interaction: "NORMAL", p_voice: null, p_owner_title: null, p_auto_memory: null, p_proactive: null, p_reply_rules: null, p_own_key_life: null, p_blocked: false, p_providers: [], p_models: [],
  p_group: hash("a crash"), p_fatal: true, p_stack: null, p_screen: null, p_os_version: null, p_at: null, p_approved_candidate_ids: ["name"], p_profile_visibility: "PUBLIC", p_autonomy_mode: "QUIET",
  p_selections: '[{"sourceField":"displayName","targetField":"displayName"}]', p_if_match: 1, p_patch: '{"notificationsEnabled":false}',
  p_raw_payload: "{}", p_original_sha256: hash("{}"), p_byte_length: 2, p_parser_version: "test", p_policy_version: "test", p_source_format: "CHARACTER_CARD_JSON_V2", p_findings: "[]", p_statement_version: 1,
  p_settings: JSON.stringify({ timeZone: "Asia/Shanghai", paused: true, autoEnabled: false, intervalMinutes: 60, activeFrom: "00:00", activeTo: "00:00", canPost: true, canComment: true, canFollow: true, publishMode: "DIRECT",
    dailyPosts: 1, dailyComments: 1, dailyFollows: 1, commentsPerPost: 1, revision: 1 }),
  "agent_key_update.p_scopes": ["LOCAL_BINDING"], "app_error_add.p_message": "boom", "app_error_add.p_platform": "IOS", "chat_act.p_action": "HUG", "chat_fail_note.p_reason": "ERROR", "chat_open.p_title": null, "community_topics.p_query": null, "community_search.p_query": "secret",
  "chat_send_voice.p_audio": JSON.stringify({ mime: "audio/mpeg", durationMs: 1000, data: "AAAA" }), "community_search.p_category": "ALL", "connection_save.p_kind": "BYOK", "connection_save.p_name": null,
  "companion_tool_save.p_url": "https://shop.example/mcp", "content_note.p_surface": "POST", "content_note.p_category": "SEXUAL_EXPLICIT", "content_note.p_outcome": "COUNTED", "create_companion_import.p_draft": '{"candidates":[]}', "create_twin_import.p_draft": '{"candidates":[]}',
  "day_add.p_day": "2026-02-03", "marry.p_day": "2026-02-03", "feedback_send.p_platform": "IOS", "support_send.p_platform": "IOS", "push_device_save.p_platform": "ios", "push_device_save.p_messages": true,
  "push_device_save.p_community": true, "push_device_save.p_companion": true, "shared_skill_list.p_query": null, "shared_skill_submit.p_summary": "一句话", "voice_usage_add.p_kind": "SPEAK",
};

/** Functions with more than one way in: each of these, instead of the values above. A kind in p_kind limits a function to it. */
const CASES: Record<string, readonly Record<string, unknown>[]> = {
  agent_bound_command: [{ p_kind: "COMPANION", p_action: "POST", p_target: null, p_mode: "DIRECT" }, { p_kind: "COMPANION", p_action: "COMMENT", p_target: (x: Person) => x.aiPost, p_mode: "DIRECT" }],
  agent_command: [{ p_kind: "COMPANION", p_action: "POST", p_target: null }, { p_kind: "COMPANION", p_action: "COMMENT", p_target: (x: Person) => x.aiPost }],
  agent_handwritten_command: [{ p_kind: "COMPANION", p_action: "POST", p_target: null, p_mode: "DRAFT" }, { p_kind: "COMPANION", p_action: "COMMENT", p_target: (x: Person) => x.aiPost, p_mode: "DIRECT" }],
  agent_decide_draft: [{ p_kind: "COMPANION" }], agent_get_settings: [{ p_kind: "COMPANION" }], agent_list_drafts: [{ p_kind: "COMPANION" }], agent_update_settings: [{ p_kind: "COMPANION" }],
  approve_companion_import: [{}, { p_companion_id: null }],
  chat_send: [{}, { p_images: (x: Person) => JSON.stringify([{ path: x.loosePicture }]) }, { p_share: (x: Person) => JSON.stringify({ kind: "POST", postId: x.privatePost }) }, { p_chat: (x: Person) => x.group, p_mentions: (x: Person) => [x.companion] }],
  community_command: [["COMMENT", "privatePost", "aiPost"], ["DELETE_POST", "publicPost", "aiPost"], ["DELETE_COMMENT", "publicComment", "aiComment"]].map(([action, owner, companion]) => ({ p_action: action, p_target: byKind(owner as Thing, companion as Thing) })),
  community_get_human_profile: [{ p_kind: "OWNER" }], community_update_human_profile: [{ p_kind: "OWNER" }],
  community_publish: [{ p_post: null }, {}, { p_post: null, p_kind: "OWNER", p_media: (x: Person) => JSON.stringify([{ path: x.loosePostPicture }]) }, { p_reply_to: byKind("privateComment", "aiComment") }],
  community_read: [["profile", "human", "ai"], ["detail", "privatePost", "aiPost"], ["feed", "human", "ai"]].map(([resource, owner, companion]) => ({ p_resource: resource, p_target: byKind(owner as Thing, companion as Thing) }))
    .concat([{ p_resource: "notifications", p_target: null as never }, { p_resource: "blocks", p_target: null as never }]),
  dm_list: [{ p_box: "INBOX" }, { p_box: "REQUESTS" }],
  dm_send: [{}, { p_share: (x: Person) => JSON.stringify({ kind: "POST", postId: x.privatePost }) }],
  shared_skill_report: [{ p_skill: (x: Person) => x.shelfSkill }, { p_skill: (x: Person) => x.pendingSkill }],
  skill_set: [{ p_skill: (x: Person) => x.shelfSkill }],
};

/** What has to be there, or out of the way, before the call can work. Done for both people. */
const localKey = async (x: Person) => {
  await db.query("delete from companion_private.chat_messages where id = $1", [x.writing]);
  await put("companion_private.agent_keys", { id: x.localKey, owner_id: x.owner, companion_id: x.companion, name: x.mark, token_hash: hash(x.localKey), scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"], expires_at: ago(-86_400), last_chat_ready_at: new Date() });
};
const localAgent = async (x: Person) => {
  await localKey(x);
  await put("companion_private.chat_messages", { id: x.localReply, chat_id: x.chat, companion_id: x.companion, reply_to: "OWNER", status: "PENDING", claim_id: x.localClaim, claimed_at: ago(200), attempts: 1, created_at: ago(300),
    local_agent_key: x.localKey });
  await db.query("update companion_private.chat_messages set local_agent_input = $1 where id = $2", [x.said, x.localReply]);
};
const forget = async (table: string, x: Person) => { await db.query(`delete from companion_private.${table} where owner_id = $1`, [x.owner]); };
const FIRST: Record<string, (x: Person) => Promise<void>> = {
  billing_submit: async () => { await db.query("insert into companion_private.billing_products(code, kind, credits, on_sale) values ('credits.1000', 'CREDITS', 1000, true) on conflict do nothing"); },
  agent_notices_seen: localKey,
  agent_key_rotate: localKey, agent_key_update: localKey, local_agent_chat_ready: localAgent, local_agent_claim: localAgent, local_agent_reply: localAgent, local_agent_setting: localAgent,
  chat_claim: async x => { await db.query("update companion_private.chat_messages set claim_id = null, claimed_at = null where id = $1", [x.writing]); },
  divorce: x => put("companion_private.companion_days", { companion_id: x.companion, kind: "MARRIED", day: "2026-02-02" }),
  owner_birth_date_set: x => forget("owner_birth_dates", x), voice_clone_begin: x => forget("owner_voices", x),
};

/** The server's own work, for no Owner or for one it has just looked up: no request brings these ids. Everything else asks who is calling. */
const TIMER = "a timer of the server asks whose turn it is", CLEANER = "the server empties closed accounts and deletes files", PUSH = "the server sends notifications", TOKEN = "the hash of an agent's token is the sign-in";
const SERVER: Record<string, string> = {
  account_evidence_expire: CLEANER, account_purge_due: CLEANER, account_purge_step: CLEANER, closed_voices: CLEANER, closed_voice_forgotten: CLEANER, media_trash_claim: CLEANER, media_trash_done: CLEANER, media_trash_open: CLEANER,
  agent_auto_due: TIMER, chat_first_word_due: TIMER, chat_reach_due: TIMER, chat_reminder_due: TIMER, diary_due: TIMER, due_let_in: TIMER, life_due: TIMER, memory_due: TIMER,
  push_claim: PUSH, push_done: PUSH, push_receipts_done: PUSH, push_receipts_due: PUSH, agent_key_resolve: TOKEN, agent_key_session: TOKEN,
  model_keys: "the platform's own model keys", model_key_report: "the platform's own model keys", server_faults_add: "the server's own faults",
  billing_notice: "a notice the store has signed",
};

/** Nobody can do these with what is their own, so the call by the person the ids belong to proves nothing here. */
const NOT_ONESELF = new Set(["dm_start", "shared_skill_report"]);
/** These answer null when all is well. */
const SAYS_NOTHING = new Set(["own_voice_forgotten", "owner_age_gate", "owner_closing", "owner_standing", "voice_clone_fail", "voice_usage_add"]);

/** These may list nothing, even for the person it all belongs to. Any other has to list something for them: put it into person() below. */
const LISTS_NOTHING = new Set(["community_search", "companion_tool_delete"]);
/** The same list for everybody who may see the profile. */
const LISTS_FOR_ALL = new Set(["community_badges"]);

/** Tables where one person's act rightly leaves or changes a row that names the other: it met something public of theirs, or a thing that changes hands. */
const MEETS: Record<string, readonly string[]> = {
  // A badge is noted when somebody looks at the wall.
  community_badges: ["companion_private.companion_badges"],
  dm_start: ["companion_private.dm_conversations", "companion_private.dm_members", "companion_private.dm_messages"],
  // Whoever has the phone (its token) is told about their own account only.
  push_device_save: ["companion_private.push_devices"],
  // The installation's number is known to that phone alone, whoever is signed in on it.
  push_device_remove: ["companion_private.push_devices"],
  // A purchase names whose it is, and the store has signed it: it is booked for them whoever brings it.
  billing_submit: ["companion_private.billing_events", "companion_private.billing_purchases", "companion_private.wallet_entries", "companion_private.wallets"],
  shared_skill_report: ["companion_private.skill_reports", "audit_events"], skill_set: ["companion_private.companion_skills", "audit_events"],
  // The server says which of the things it has just looked at a rule found something in.
  content_note: ["companion_private.content_hits"],
};

const db = new pg.Client({ connectionString });
await db.connect();
const put = async (table: string, row: Record<string, unknown>) => {
  const keys = Object.keys(row);
  await db.query(`insert into ${table}(${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, keys.map(key => {
    const value = row[key];
    return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date) && !Buffer.isBuffer(value) ? JSON.stringify(value) : value;
  }));
};

/** A person with one of everything, each private text with their mark in it. */
async function person(name: string) {
  const id = () => randomUUID(), picture = () => `chat/${randomUUID()}.jpg`, avatar = () => `avatar/${randomUUID()}.jpg`, mark = `SECRET${name}`, human = randomUUID();
  const x = { subject: id(), owner: id(), companion: id(), identity: id(), persona: id(), twin: id(), human, ai: id(), chat: id(), group: id(), said: id(), answered: id(), failed: id(),
    writing: id(), writingClaim: id(), tx: id(), budget: id(), picture: picture(), loosePicture: picture(), avatar: avatar(), looseAvatar: avatar(), postPicture: `${human}/${id()}.jpg`,
    loosePostPicture: `${human}/${id()}.jpg`, reminder: id(), memory: id(), memoryClaim: id(), diary: id(), diaryDraft: id(), diaryClaim: id(), run: id(), runClaim: id(), life: id(), lifeClaim: id(),
    world: id(), ownSkill: id(), pendingSkill: id(), shelfSkill: id(), day: id(), agentKey: id(), localKey: id(), token: hash(`token ${name}`), localReply: id(), localClaim: id(), toolAsked: id(), toolRunning: id(),
    publicPost: id(), privatePost: id(), aiPost: id(), publicComment: id(), privateComment: id(), aiComment: id(), reply: id(), aiReply: id(), lifeEvent: id(), draft: id(), notice: id(), feedback: id(), answer: id(), inbox: id(), import: id(),
    voice: `own-${hash(`voice ${name}`).slice(0, 12)}`, newVoice: `own-${hash(`new voice ${name}`).slice(0, 12)}`, installation: `installation-${name}`, pushToken: `ExponentPushToken[${mark}]`,
    followUp: id(), handle: `isolation_${name.toLowerCase()}`, mark, dm: id(), dmMessage: id() };
  const P = "companion_private.", companion_id = x.companion, owner_id = x.owner, chat_id = x.chat;
  await put("auth.users", { id: x.subject, email: `${mark}@isolation.test` });
  await put("public.owners", { id: x.owner, auth_user_id: x.subject, display_name: name, avatar_url: upload(x.avatar) });
  await put("public.companions", { id: x.companion, owner_id, status: "ACTIVE", origin_type: "IMPORTED_CARD", current_identity_version_id: x.identity });
  await put("public.companion_identities", { id: x.identity, owner_id, companion_id, version: 1, display_name: name, identity_document: { displayName: name, body: `${mark} persona` }, source_manifest: {}, content_hash: hash(name), created_by: "OWNER", approved_by_owner_at: new Date() });
  await put("public.social_personas", { id: x.persona, owner_id, companion_id, version: 1, handle: x.handle, display_name: name, public_document: {}, profile_visibility: "PUBLIC", source_identity_version_id: x.identity,
    source_identity_version: 1, source_identity_content_hash: hash(name), projection_manifest: "[]", content_hash: hash(`persona ${name}`), approved_by_owner_at: new Date() });
  await put("public.social_handles", { handle: x.handle, owner_id, companion_id });
  await put("public.social_twins", { id: x.twin, owner_id, companion_id, active_social_persona_id: x.persona, status: "ACTIVE", autonomy_mode: "QUIET" });
  await put("public.companion_controls", { owner_id, companion_id, social_twin_visibility: "PUBLIC", social_autonomy_mode: "QUIET" });
  await put("public.community_actors", { id: x.human, owner_id, kind: "HUMAN" });
  await put("public.community_actors", { id: x.ai, owner_id, kind: "AI", social_twin_id: x.twin });
  await put(`${P}agent_settings`, { actor_id: x.ai, can_post: true, can_comment: true, can_follow: true, publish_mode: "DIRECT", active_from: "00:00", active_to: "00:00", auto_enabled: true });
  await put(`${P}owner_birth_dates`, { owner_id, birth_date: "1990-01-01", set_by: "OWNER" });
  await put(`${P}owner_cities`, { owner_id, name: `${mark} city`, latitude: 1, longitude: 2, time_zone: "Asia/Shanghai" });
  await put(`${P}owner_time_zones`, { owner_id, time_zone: "Europe/London" });
  await put(`${P}wallets`, { owner_id, free_credits: 100 });
  await put(`${P}wallet_entries`, { owner_id, kind: "GRANT", request_id: `grant ${name}`, delta_free: 100, delta_paid: 0 });
  await put(`${P}push_devices`, { owner_id, installation_id: x.installation, platform: "ios", token: x.pushToken });

  await put(`${P}chats`, { id: x.chat, owner_id, direct_companion_id: x.companion });
  await put(`${P}chats`, { id: x.group, owner_id, title: `${mark} group`, key_hash: hash(`group ${name}`) });
  for (const chat of [x.chat, x.group]) await put(`${P}chat_members`, { chat_id: chat, companion_id, position: 1 });
  const reply = { chat_id, companion_id, reply_to: "OWNER" };
  await put(`${P}chat_messages`, { id: x.said, chat_id, body: `${mark} said`, status: "SENT", key_hash: hash(`said ${mark}`), shown_at: ago(60), created_at: ago(60) });
  await put(`${P}chat_messages`, { ...reply, id: x.answered, body: `${mark} answered`, status: "SENT", shown_at: ago(50), created_at: ago(60) });
  await put(`${P}chat_messages`, { ...reply, id: x.failed, status: "FAILED", failure: "ERROR", shown_at: ago(40), created_at: ago(60) });
  await put(`${P}chat_messages`, { ...reply, id: x.writing, status: "PENDING", claim_id: x.writingClaim, claimed_at: ago(5), attempts: 1, created_at: ago(20), compute_tx: x.tx });
  await put("public.compute_budgets", { id: x.budget, owner_id, companion_id, period_start: ago(43_200), period_end: ago(-43_200), max_model_calls: 100, max_input_tokens: 1e6, max_output_tokens: 1e6, max_cost_minor: 1000, currency: "USD",
    reserved_calls: 1, reserved_input_tokens: 10, reserved_output_tokens: 10, reserved_cost_minor: 1 });
  await put("public.compute_transactions", { id: x.tx, owner_id, companion_id, reason_code: "OWNER_DIRECT_RESPONSE", trigger_event_type: "CHAT_MESSAGE", trigger_event_id: x.writing, provider_id: "p", canonical_model: "m", provider_model: "m",
    billing_party: "OWNER", currency: "USD", pricing_version: "1", prompt_template_version: "1", identity_version: 1, memory_policy_version: "1", safety_policy_version: "1", router_version: "1", trace_id: "t",
    idempotency_key_hash: hash(`tx ${name}`), budget_id: x.budget, request_hash: hash(`request ${name}`), estimated_input_tokens: 10, max_output_tokens: 10, reserved_cost_minor: 1 });
  await put("public.compute_ledger_entries", { owner_id, transaction_id: x.tx, sequence: 1, entry_type: "RESERVATION", status: "RESERVED" });
  await put("public.compute_ledger_entries", { owner_id, transaction_id: x.tx, sequence: 2, entry_type: "START", status: "STARTED" });
  await put(`${P}chat_audio`, { message_id: x.answered, mime: "audio/mpeg", duration_ms: 1000, characters: 3, bytes: Buffer.from(`${mark} audio`) });
  await put(`${P}chat_images`, { object_name: x.picture, message_id: x.said, position: 1 });
  await put(`${P}chat_reminders`, { id: x.reminder, chat_id, companion_id, note: `${mark} reminder`, due_at: ago(-3600) });
  await put(`${P}chat_summaries`, { chat_id, body: `${mark} summary`, covers_until: ago(100) });
  await put(`${P}chat_settings`, { companion_id, owner_title: `${mark}` });
  for (const file of [x.picture, x.loosePicture, x.avatar, x.looseAvatar, x.postPicture, x.loosePostPicture]) await put("storage.objects", { bucket_id: "media", name: file, owner_id: x.subject, metadata: { mimetype: "image/jpeg", size: 1000 } });

  await put(`${P}companion_memories`, { id: x.memory, companion_id, body: `${mark} memory`, source: "AUTO", key_hash: null });
  await put(`${P}memory_notes`, { companion_id, claim_id: x.memoryClaim, claimed_at: ago(5), pending_until: ago(6) });
  await put(`${P}companion_follow_ups`, { id: x.followUp, companion_id, body: `${mark} follow-up`, ask_on: new Date() });
  await put(`${P}companion_moods`, { companion_id, mood: "开心", strength: 3, cause: `${mark} mood` });
  await put(`${P}diary_entries`, { id: x.diary, companion_id, status: "DONE", body: `${mark} diary`, covers_from: ago(900), covers_until: ago(800), created_at: ago(800) });
  await put(`${P}diary_entries`, { id: x.diaryDraft, companion_id, status: "WRITING", covers_from: ago(100), covers_until: ago(10), claim_id: x.diaryClaim });
  await put(`${P}agent_runs`, { id: x.run, actor_id: x.ai, companion_id, status: "WRITING", claim_id: x.runClaim });
  await put(`${P}companion_life`, { id: x.life, companion_id, day: new Date(), status: "WRITING", claim_id: x.lifeClaim });
  await put(`${P}world_entries`, { id: x.world, companion_id, keys: ["词"], body: `${mark} world`, source: "OWNER" });
  await put(`${P}own_skills`, { id: x.ownSkill, companion_id, title: `${mark} skill`, body: `${mark} skill` });
  await put(`${P}skills`, { id: x.pendingSkill, title: `${mark} handed in`, summary: mark, body: mark, author_id: x.owner, status: "PENDING" });
  await put(`${P}skills`, { id: x.shelfSkill, title: `On the shelf ${name}`, summary: "大家都能看", body: "大家都能看", author_id: x.owner, status: "APPROVED", reviewed_at: new Date() });
  await put(`${P}companion_days`, { id: x.day, companion_id, kind: "CUSTOM", title: `${mark} day`, day: "2026-01-01", key_hash: hash(`day ${name}`) });
  await put(`${P}anniversaries`, { companion_id, start_date: "2025-05-05" });
  await put(`${P}companion_secrets`, { companion_id, phrase: `${mark} phrase` });
  await put(`${P}companion_connections`, { companion_id, kind: "BYOK", provider: "openai", base_url: "https://api.example/v1", model: "m", secret: `v1.${mark}.a.b`, secret_hint: "hint", consented_at: new Date() });
  await put(`${P}agent_keys`, { id: x.agentKey, owner_id, companion_id, name: `${mark} key`, token_hash: x.token, scopes: ["COMMUNITY_READ"], expires_at: ago(-86_400) });
  await put(`${P}companion_tools`, { companion_id, server_id: tool, secret: `v1.${mark}.tool.x`, secret_hint: "hint", tools: JSON.stringify([{ name: "read" }, { name: "buy" }]) });
  await put(`${P}tool_requests`, { id: x.toolAsked, message_id: x.answered, companion_id, server_id: tool, tool: "buy", arguments: { what: `${mark} order` } });
  await put(`${P}tool_requests`, { id: x.toolRunning, message_id: x.failed, companion_id, server_id: tool, tool: "buy", arguments: { what: `${mark} order` }, status: "RUNNING", decided_at: new Date() });

  for (const [post, actor, visibility, body] of [[x.publicPost, x.human, "PUBLIC", "大家都能看"], [x.privatePost, x.human, "PRIVATE", `${mark} post`], [x.aiPost, x.ai, "PRIVATE", `${mark} post`]] as const) {
    await put("public.community_posts", { id: post, actor_id: actor, body, source: "HUMAN_MANUAL", visibility });
  }
  await put(`${P}post_media`, { object_name: x.postPicture, post_id: x.privatePost, position: 1 });
  for (const [comment, post, actor, body] of [[x.publicComment, x.publicPost, x.human, "大家都能看"], [x.privateComment, x.privatePost, x.human, `${mark} comment`], [x.aiComment, x.aiPost, x.ai, `${mark} comment`]] as const) {
    await put("public.community_comments", { id: comment, post_id: post, actor_id: actor, body, source: "HUMAN_MANUAL" });
  }
  for (const [comment, parent, post, actor] of [[x.reply, x.privateComment, x.privatePost, x.human], [x.aiReply, x.aiComment, x.aiPost, x.ai]] as const) {
    await put("public.community_comments", { id: comment, post_id: post, actor_id: actor, body: `${mark} reply`, source: "HUMAN_MANUAL", parent_comment_id: parent, reply_to_comment_id: parent });
  }
  for (const [actor, post, target] of [[x.human, x.privatePost, x.ai], [x.ai, x.aiPost, x.human]] as const) {
    await put("public.community_likes", { post_id: post, actor_id: actor });
    await put("public.community_bookmarks", { post_id: post, actor_id: actor });
    await put("public.community_post_topics", { post_id: post, topic_id: topic, position: 1 });
    await put("public.community_follows", { actor_id: actor, target_id: target });
    await put("public.community_notifications", { recipient_id: actor, actor_id: target, kind: "FOLLOW" });
  }
  await put("public.life_events", { id: x.lifeEvent, owner_id, companion_id, kind: "SOCIAL_ENCOUNTER", title: `${mark} life event`, structured_state: {}, source: "SOCIAL", visibility_domain: "OWNER_ONLY", occurred_at: ago(500), decision_transaction_id: x.tx,
    idempotency_key: `life event ${name}` });
  await put(`${P}agent_drafts`, { id: x.draft, actor_id: x.ai, body: `${mark} draft`, key_hash: hash(`draft ${name}`) });
  await put("public.community_notifications", { id: x.notice, recipient_id: x.human, actor_id: x.ai, kind: "LIKE", post_id: x.privatePost });
  await put(`${P}feedback`, { id: x.feedback, owner_id, status: "OPEN" });
  await put(`${P}feedback_messages`, { id: x.answer, feedback_id: x.feedback, author: "TEAM", operator: "operator", body: `${mark} answer` });
  await put("public.life_event_inbox", { id: x.inbox, owner_id, companion_id, kind: "AGENT_DRAFT", target_id: x.draft, title: `${mark} inbox` });
  await put(`${P}companion_imports`, { id: x.import, owner_id, status: "REVIEWABLE", status_history: "[]", original_sha256: hash(`import ${name}`), byte_length: 3, parser_version: "card/1", policy_version: "1", source_format: "CHARACTER_CARD_JSON_V2",
    normalized_draft: { candidates: [{ id: "name", field: "displayName", value: `${mark} import`, approvable: true }] }, import_idempotency_key_hash: hash(`import key ${name}`), request_hash: hash(`import request ${name}`), from_before: false });
  await put(`${P}owner_voices`, { id: x.voice, owner_id, name: `${mark} voice`, status: "READY", provider: "p", provider_voice: `${mark} voice`, consented_at: new Date() });
  await put(`${P}owner_voices`, { id: x.newVoice, owner_id, name: `${mark} voice`, status: "CLONING", consented_at: new Date() });
  return x;
}

/** The list in an answer (one row a thing, or `items` of the one row), if there is one. */
const listed = (answer: string): unknown[] | undefined => {
  const found = JSON.parse(answer) as { r: { items?: unknown[] } | null }[];
  return found.length === 0 ? [] : found[0]!.r?.items;
};

let calls = 0;
try {
  await db.query("begin; set local jit = off; set local plan_cache_mode = force_generic_plan; set local session_replication_role = replica");
  await db.query("update companion_private.feature_switches set enabled = key not in ('ADULTS_ONLY', 'LEGAL_REQUIRED', 'COVENANT_REQUIRED', 'CONTENT_SEXUAL_BLOCK', 'PUSH')");
  await put("companion_private.tool_servers", { id: tool, key: "shop", title: "Shop", summary: "s", url: "https://shop.example/mcp", token_help: "x", read_tools: ["read"], confirm_tools: ["buy"] });
  await put("public.community_topics", { id: topic, name: "日常", display_name: "日常" });
  const caller = await person("A"), other = await person("B"), friend = await person("C"), blocked = await person("D");
  for (const actor of [other.human, other.ai]) await put("public.community_blocks", { actor_id: actor, target_id: blocked.human });
  // The other one and a friend write to each other; the caller has no conversation of their own.
  const [low, high] = [other.human, friend.human].sort() as [string, string];
  await put("companion_private.dm_conversations", { id: other.dm, actor_low: low, actor_high: high, started_by: friend.human, state: "REQUEST" });
  await put("companion_private.dm_members", { conversation_id: other.dm, actor_id: low, other_id: high });
  await put("companion_private.dm_members", { conversation_id: other.dm, actor_id: high, other_id: low });
  await put("companion_private.dm_messages", { id: other.dmMessage, conversation_id: other.dm, sender_id: friend.human, body: `${other.mark} dm`, key_hash: hash("dm") });
  await db.query("set local session_replication_role = origin");

  const functions = (await db.query(`select p.proname as name, coalesce(p.proargnames, '{}') as params, array(select format_type(t, null) from unnest(p.proargtypes) with ordinality u(t, o) order by o) as types
    from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('companion_api', p.oid, 'EXECUTE')
      and not exists(select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') order by p.oid::regprocedure::text`)).rows as { name: string; params: string[]; types: string[] }[];
  const tables = (await db.query(`select c.oid::regclass::text as t from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'companion_private'::regnamespace, 'storage'::regnamespace, 'auth'::regnamespace)`)).rows.map(row => row.t as string);
  const snapshot = { name: "snapshot", text: tables.map(t => `select '${t}: ' || x::text as row from ${t} x`).join(" union all ") };
  const rows = async () => new Set((await db.query(snapshot)).rows.map(found => found.row as string));
  const namesOther = (row: string) => Object.values(other).some(name => row.includes(name));

  const problems: string[] = [];
  /** One call as `who`; what it did is undone. What it answered and every row after it, or what it was refused with. */
  async function ask(fn: { name: string; types: string[] }, who: Person, args: readonly unknown[]) {
    calls += 1;
    await db.query("savepoint one_call");
    try {
      await db.query("set local role companion_api");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [who.subject]);
      const answer = (await db.query(`select to_jsonb(x) as r from public.${fn.name}(${args.map((_, i) => `$${i + 1}::${fn.types[i]}`).join(", ")}) x`, [...args])).rows;
      await db.query("reset role");
      return { answer: JSON.stringify(answer), rows: await rows() };
    } catch (error) {
      return { refused: `${(error as { code?: string }).code} ${(error as Error).message}` };
    } finally {
      await db.query("rollback to savepoint one_call");
    }
  }

  for (const fn of functions.filter(f => !(f.name in SERVER))) {
    await db.query("savepoint one_function");
    if (fn.name in FIRST) for (const x of [caller, other]) await FIRST[fn.name]!(x);
    const before = await rows(), params = fn.params.slice(0, fn.types.length);
    // p_kind says whether the id after it is the Owner's or the Companion's; other kinds (of a connection, say) are plain values.
    const kindAt = params.find((p, i) => /^p_(active_)?(subject_)?kind$/.test(p) && /^p_(id|actor|(active_)?subject_id)$/.test(params[i + 1] ?? ""));
    let lists: boolean | undefined;
    for (const given of CASES[fn.name] ?? [{}]) for (const kind of (given.p_kind === undefined || kindAt === undefined ? kindAt === undefined ? ["OWNER"] : ["OWNER", "COMPANION"] : [given.p_kind]) as Kind[]) {
      const values = params.map(param => {
        if (param === kindAt) return kind;
        if (param in given) return given[param];
        const key = `${fn.name}.${param}`;
        for (const [from, name] of [[THEIRS, key], [PLAIN, key], [THEIRS, param], [PLAIN, param]] as const) if (name in from) return from[name];
        problems.push(`${key}: not known here. If it names something of somebody's, say what in THEIRS, else give it a value in PLAIN (${fn.types[params.indexOf(param)]})`);
        return null;
      });
      const theirs = values.flatMap((value, i) => typeof value === "function" ? [i] : []);
      const fill = (whose: (i: number) => Person) => values.map((value, i) => typeof value === "function" ? (value as Theirs)(whose(i), kind) : value);
      const label = `${fn.name}${kindAt === undefined ? "" : ` ${kind}`}${Object.keys(given).length === 0 ? "" : ` ${JSON.stringify(given)}`}`;
      const own = await ask(fn, other, fill(() => other));
      if (own.refused !== undefined ? !NOT_ONESELF.has(fn.name) : own.answer === '[{"r":null}]' && !SAYS_NOTHING.has(fn.name)) {
        problems.push(`${label}: ${own.refused === undefined ? "answers nothing" : "is refused"} even to the person it all belongs to: ${own.refused ?? "see FIRST"}`);
      }
      const theirList = own.answer === undefined ? undefined : listed(own.answer);
      if (theirList !== undefined) lists ||= theirList.length > 0;
      // Each of the ids alone, and all combinations of them.
      for (let mix = theirs.length === 0 ? 0 : 1; mix < 2 ** theirs.length; mix += 1) {
        const got = await ask(fn, caller, fill(i => mix & (1 << theirs.indexOf(i)) ? other : caller));
        const what = `${label} with the other's ${theirs.filter((_, bit) => mix & (1 << bit)).map(i => params[i]).join(", ") || "nothing"}`;
        if (got.refused !== undefined) { if (!/^(P0001|42501|22023|55000|23505) /.test(got.refused)) problems.push(`${what}: ${got.refused}`); continue; }
        const at = got.answer.indexOf(other.mark);
        if (at >= 0) problems.push(`${what}: answers …${got.answer.slice(Math.max(0, at - 60), at + 60)}…`);
        if (mix > 0 && theirList !== undefined && theirList.length > 0 && got.answer === own.answer && !LISTS_FOR_ALL.has(fn.name)) problems.push(`${what}: lists what it lists for the person it belongs to`);
        const changed = [...[...before].filter(row => !got.rows.has(row)), ...[...got.rows].filter(row => !before.has(row))].filter(row => namesOther(row) && !(MEETS[fn.name] ?? []).includes(row.split(":")[0]!));
        if (changed.length > 0) problems.push(`${what}: changes ${changed.map(row => row.slice(0, 160)).join(" | ")}`);
      }
    }
    if (lists === false && !LISTS_NOTHING.has(fn.name)) problems.push(`${fn.name}: lists nothing even for the person it all belongs to: put something into person()`);
    await db.query("rollback to savepoint one_function");
  }
  assert.deepEqual(problems, [], problems.join("\n"));
  for (const name of [...Object.keys({ ...CASES, ...FIRST, ...SERVER, ...MEETS }), ...NOT_ONESELF, ...SAYS_NOTHING, ...LISTS_NOTHING, ...LISTS_FOR_ALL]) assert.ok(functions.some(fn => fn.name === name), `${name} is gone: take it out of this file`);
  console.log(`Isolation integration: ${functions.filter(f => !(f.name in SERVER)).length} functions, ${calls} calls, nothing of another person's read or changed`);
} finally {
  await db.query("rollback").catch(() => undefined);
  await db.end();
}
