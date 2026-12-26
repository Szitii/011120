CREATE OR REPLACE FUNCTION public.diary_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.diary_settings%rowtype; o uuid := companion_private.chat_owner();
  e companion_private.diary_entries%rowtype; last_done timestamptz; last_failed timestamptz;
  v_from timestamptz; v_until timestamptz := now(); next_at timestamptz; messages jsonb; posts jsonb;
begin
  s := companion_private.diary_settings_for(p_companion); -- checks the Companion and locks its diary
  -- An attempt older than 3 minutes was abandoned (the server stopped or the model hung). Its call
  -- is closed even when the diary was turned off meanwhile. Locked, so a finish racing this wins or waits.
  for e in select * from companion_private.diary_entries where companion_id = p_companion and status = 'WRITING' for update loop
    if e.created_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, e.compute_tx);
    update companion_private.diary_entries set status = 'FAILED', claim_id = null, compute_tx = null where id = e.id;
  end loop;
  if s.frequency = 'OFF' then return jsonb_build_object('status', 'OFF'); end if;
  if companion_private.chat_binding(o, p_companion) is not null then return jsonb_build_object('status', 'LOCAL_AGENT'); end if;
  select max(created_at) filter (where status in ('DONE', 'DELETED')), max(created_at) filter (where status = 'FAILED'),
      max(covers_until) filter (where status in ('DONE', 'DELETED'))
    into last_done, last_failed, v_from
    from companion_private.diary_entries where companion_id = p_companion;
  next_at := greatest(last_done + companion_private.diary_interval(s.frequency), last_failed + interval '10 minutes');
  if next_at > now() then return jsonb_build_object('status', 'NOT_DUE', 'nextAt', next_at); end if;
  v_from := greatest(v_from, now() - interval '3 days');

  -- The one-to-one chat; of several actions of the Owner in a row only the last, as in chat_claim.
  select coalesce(jsonb_agg(jsonb_build_object('companionId', q.companion_id, 'body', q.body, 'action', q.action,
      'sentAt', q.shown_at,
      'images', (select jsonb_agg(jsonb_build_object('path', i.object_name, 'description', i.description, 'tries', i.attempts) order by i.position)
        from companion_private.chat_images i where i.message_id = q.id)) order by q.shown_at, q.id), '[]') into messages
  from (select h.* from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where c.owner_id = o and c.direct_companion_id = p_companion and h.status = 'SENT'
      and h.shown_at > v_from and h.shown_at <= v_until
      and (h.action is null or h.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
        from companion_private.chat_messages n
        where n.chat_id = h.chat_id and n.status = 'SENT' and (n.shown_at, n.id) > (h.shown_at, h.id)
        order by n.shown_at, n.id limit 1), true))
    order by h.shown_at desc, h.id desc limit 200) q;
  -- Its own community posts and comments (not deleted).
  select coalesce(jsonb_agg(jsonb_build_object('kind', q.kind, 'body', q.body, 'at', q.created_at) order by q.created_at), '[]')
    into posts
  from (select * from (
      select 'POST' as kind, p.body, p.created_at from public.community_posts p
        join public.community_actors a on a.id = p.actor_id join public.social_twins t on t.id = a.social_twin_id
        where t.companion_id = p_companion and p.deleted_at is null and p.created_at > v_from and p.created_at <= v_until
      union all
      select 'COMMENT', m.body, m.created_at from public.community_comments m
        join public.community_actors a on a.id = m.actor_id join public.social_twins t on t.id = a.social_twin_id
        where t.companion_id = p_companion and m.deleted_at is null and m.created_at > v_from and m.created_at <= v_until
    ) x order by x.created_at desc limit 10) q;
  if not exists(select 1 from jsonb_array_elements(messages) m where m->>'companionId' is null)
    and jsonb_array_length(posts) = 0 then
    return jsonb_build_object('status', 'NOTHING_NEW');
  end if;

  insert into companion_private.diary_entries(companion_id, status, covers_from, covers_until, claim_id)
    values (p_companion, 'WRITING', v_from, v_until, gen_random_uuid()) returning * into e;
  return jsonb_build_object('status', 'WRITE', 'entryId', e.id, 'claimId', e.claim_id,
    'companion', companion_private.chat_companion_json(p_companion)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = p_companion))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(p_companion))),
    'messages', messages, 'posts', posts,
    'lastEntry', (select left(x.body, 200) from companion_private.diary_entries x where x.companion_id = p_companion and x.status = 'DONE'
      order by x.created_at desc, x.id desc limit 1))
    || companion_private.chat_owner_context(o, p_companion);
end $function$
;
-- called by: companion_api
