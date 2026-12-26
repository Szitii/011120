CREATE OR REPLACE FUNCTION public.life_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c uuid := companion_private.owned_companion(p_companion);
  v_today date; l companion_private.companion_life%rowtype; v_refusal text; v_context jsonb;
begin
  perform companion_private.locked_companion(c);
  -- Attempts left hanging (any day, also while switched off) give back what they booked first.
  perform 1 from companion_private.companion_life where companion_id = c and status = 'WRITING' for update;
  perform companion_private.chat_abandon_compute(o, l2.compute_tx) from companion_private.companion_life l2
    where l2.companion_id = c and l2.status = 'WRITING' and l2.tried_at <= now() - interval '3 minutes';
  update companion_private.companion_life set status = 'FAILED', claim_id = null, compute_tx = null
    where companion_id = c and status = 'WRITING' and tried_at <= now() - interval '3 minutes';
  v_refusal := companion_private.life_refusal(c);
  if v_refusal is not null then return jsonb_build_object('status', v_refusal); end if;
  v_today := companion_private.owner_today(c);
  delete from companion_private.companion_life where companion_id = c and day < v_today - 7;
  select * into l from companion_private.companion_life where companion_id = c and day = v_today for update;
  if found then
    if l.status = 'DONE' then return jsonb_build_object('status', 'DONE'); end if;
    if l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    if l.status = 'FAILED' and l.tried_at > now() - interval '1 hour' then return jsonb_build_object('status', 'NOT_DUE'); end if;
    update companion_private.companion_life set status = 'WRITING', claim_id = gen_random_uuid(), compute_tx = null, tried_at = now()
      where id = l.id returning * into l;
  else
    insert into companion_private.companion_life(companion_id, day, status, claim_id)
      values (c, v_today, 'WRITING', gen_random_uuid()) returning * into l;
  end if;
  v_context := companion_private.chat_owner_context(o, c);
  return jsonb_build_object('status', 'WRITE', 'lifeId', l.id, 'claimId', l.claim_id, 'day', l.day,
    'companion', companion_private.chat_companion_json(c)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = c))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(c))),
    'timeZone', v_context->'timeZone', 'ownerName', v_context->'ownerName', 'mood', v_context->'mood',
    'recent', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'body', x.body) order by x.day)
      from companion_private.companion_life x where x.companion_id = c and x.status = 'DONE'
        and x.day < v_today and x.day >= v_today - 3), '[]'));
end $function$
;
-- called by: companion_api
