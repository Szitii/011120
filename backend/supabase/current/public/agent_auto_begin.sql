CREATE OR REPLACE FUNCTION public.agent_auto_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); s companion_private.agent_settings%rowtype;
  r companion_private.agent_runs%rowtype; v_view jsonb; reason text; last_run timestamptz; next_at timestamptz;
begin
  s := companion_private.agent_lock(companion_private.agent_settings_for('COMPANION', p_companion), null);
  -- A run older than 3 minutes was abandoned (the server stopped or the model hung); its call is closed.
  for r in select * from companion_private.agent_runs where actor_id = s.actor_id and status = 'WRITING' for update loop
    if r.created_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, r.compute_tx);
    update companion_private.agent_runs set status = 'FAILED', claim_id = null, compute_tx = null where id = r.id;
  end loop;
  if not s.auto_enabled or companion_private.community_binding(p_companion) then return jsonb_build_object('status', 'OFF'); end if;
  select max(created_at) into last_run from companion_private.agent_runs where actor_id = s.actor_id;
  next_at := last_run + make_interval(mins => s.interval_minutes);
  if next_at > now() then return jsonb_build_object('status', 'NOT_DUE', 'nextAt', next_at); end if;
  v_view := companion_private.agent_settings_json(s);
  reason := coalesce(companion_private.agent_refusal(s, v_view, 'POST', null),
    case when s.publish_mode = 'DIRECT' and not public.covenant_ok() then 'COVENANT_REQUIRED' end,
    case when s.publish_mode = 'DRAFT' and (v_view->'usage'->>'pendingDrafts')::integer >= 20 then 'DRAFTS_FULL' end);
  if reason is not null then return jsonb_build_object('status', 'REFUSED', 'reason', reason); end if;

  insert into companion_private.agent_runs(actor_id, companion_id, status, claim_id)
    values (s.actor_id, p_companion, 'WRITING', gen_random_uuid()) returning * into r;
  return jsonb_build_object('status', 'WRITE', 'runId', r.id, 'claimId', r.claim_id,
    'companion', companion_private.chat_companion_json(p_companion)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = p_companion))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(p_companion))),
    'localTime', v_view->>'localTime',
    'own', coalesce((select jsonb_agg(jsonb_build_object('body', q.body, 'at', q.created_at) order by q.created_at)
      from (select p.body, p.created_at from public.community_posts p
        where p.actor_id = s.actor_id and p.visibility = 'PUBLIC' and p.deleted_at is null order by p.created_at desc limit 5) q), '[]'),
    'others', coalesce((select jsonb_agg(jsonb_build_object('author', q.author, 'body', q.body, 'at', q.created_at) order by q.created_at)
      from (select companion_private.community_actor_json(p.actor_id)->>'displayName' as author, p.body, p.created_at
        from public.community_posts p
        where p.actor_id <> s.actor_id and p.visibility = 'PUBLIC' and p.deleted_at is null
          and p.created_at > now() - interval '3 days' and companion_private.community_visible(p.actor_id, s.actor_id)
        order by p.created_at desc limit 8) q), '[]'));
end $function$
;
-- called by: companion_api
