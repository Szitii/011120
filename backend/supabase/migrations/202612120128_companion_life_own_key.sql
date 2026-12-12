begin;

-- 家机自己的生活 for Companions on the Owner's own key, decided 2026-12-12: the Owner chooses.
--
--   - chat_settings.own_key_life (chat settings `ownKeyLife`), off by default. When the Owner turns
--     it on for a Companion on their own key (BYOK), that Companion's day is written too: through
--     the Owner's key, so their provider is paid and gets the persona, and the platform's compute
--     ledger books nothing (as with a diary entry on their key).
--   - An Owner's own agent (EXTERNAL) still has its own life: never written here.
--   - The operators' switch COMPANION_LIFE still comes first.

alter table companion_private.chat_settings add column own_key_life boolean not null default false;

-- As in 0072, plus ownKeyLife.
create or replace function companion_private.chat_settings_json(s companion_private.chat_settings)
returns jsonb language sql immutable as $$
  select jsonb_build_object('groupActivity', s.group_activity, 'companionInteraction', s.companion_interaction,
    'model', s.model, 'voice', s.voice, 'preferredUserTitle', s.owner_title, 'autoMemory', s.auto_memory,
    'proactive', s.proactive, 'replyRules', s.reply_rules, 'ownKeyLife', s.own_key_life, 'revision', s.revision)
$$;

drop function public.chat_update_settings(uuid, text, text, text, text, integer, text, text, text, jsonb);
-- As in 0072, plus p_own_key_life. Null keeps the current value: it comes last with a default, so
-- the API server deployed before this migration keeps working.
create function public.chat_update_settings(p_companion uuid, p_group_activity text, p_companion_interaction text,
  p_model text, p_voice text, p_revision integer, p_owner_title text default null, p_auto_memory text default null,
  p_proactive text default null, p_reply_rules jsonb default null, p_own_key_life boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.chat_settings%rowtype; o uuid := companion_private.chat_owner();
begin
  s := companion_private.chat_settings_for(p_companion);
  update companion_private.chat_settings set group_activity = p_group_activity,
    companion_interaction = p_companion_interaction, model = p_model, voice = p_voice,
    owner_title = case when p_owner_title is null then owner_title else nullif(btrim(p_owner_title), '') end,
    auto_memory = coalesce(p_auto_memory, auto_memory), proactive = coalesce(p_proactive, proactive),
    reply_rules = coalesce(p_reply_rules, reply_rules), own_key_life = coalesce(p_own_key_life, own_key_life),
    revision = revision + 1
  where companion_id = s.companion_id and revision = p_revision returning * into s;
  if not found then raise exception using errcode='23505', message='chat settings revision conflict'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, s.companion_id, 'OWNER', o, 'CHAT_UPDATE_SETTINGS', 'COMPANION', s.companion_id);
  return companion_private.chat_settings_json(s);
end $$;

-- As in 0127, but a Companion on the Owner's key is refused (OWN_MODEL) only while the Owner has not
-- turned ownKeyLife on; one on the Owner's agent always is.
create or replace function companion_private.life_refusal(p_companion uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when not companion_private.feature_on('COMPANION_LIFE') then 'OFF'
    when exists(select 1 from companion_private.companion_connections k where k.companion_id = p_companion
      and (k.kind = 'EXTERNAL' or not coalesce((select s.own_key_life from companion_private.chat_settings s
        where s.companion_id = p_companion), false))) then 'OWN_MODEL'
    when extract(hour from now() at time zone coalesce((select s.time_zone from companion_private.agent_settings s
      join public.community_actors a on a.id = s.actor_id join public.social_twins t on t.id = a.social_twin_id
      where t.companion_id = p_companion order by s.revision desc limit 1), 'Asia/Shanghai')) < companion_private.life_hour() then 'NOT_DUE'
    when not exists(select 1 from companion_private.chat_messages h join companion_private.chats ch on ch.id = h.chat_id
      where ch.direct_companion_id = p_companion and h.companion_id is null and h.status = 'SENT'
        and h.shown_at > now() - interval '3 days') then 'NOT_DUE'
  end
$$;

-- As in 0127, but a Companion on the Owner's key is due also while the server has no platform model.
create or replace function public.life_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.last_day nulls first, d.id), '[]')
  from (
    select c.id, o.auth_user_id as subject, (select max(l.day) from companion_private.companion_life l where l.companion_id = c.id) as last_day
    from public.companions c
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    join companion_private.chats ch on ch.direct_companion_id = c.id
    where (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id))
      and c.status = 'ACTIVE' and companion_private.feature_on('COMPANION_LIFE')
      and exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.companion_id is null
        and h.status = 'SENT' and h.shown_at > now() - interval '3 days')
      and companion_private.life_refusal(c.id) is null
      and not exists(select 1 from companion_private.companion_life l where l.companion_id = c.id
        and l.day = companion_private.owner_today(c.id)
        and (l.status = 'DONE' or (l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes')
          or (l.status = 'FAILED' and l.tried_at > now() - interval '1 hour')))
    order by 3 nulls first, c.id
    limit greatest(0, least(p_limit, 100))) d
$$;

revoke all on function public.chat_update_settings(uuid, text, text, text, text, integer, text, text, text, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.chat_update_settings(uuid, text, text, text, text, integer, text, text, text, jsonb, boolean) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612120128_companion_life_own_key');

commit;
