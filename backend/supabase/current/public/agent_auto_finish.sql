CREATE OR REPLACE FUNCTION public.agent_auto_finish(p_run uuid, p_claim uuid, p_body text, p_nothing boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.agent_runs%rowtype; v_body text := btrim(p_body); outcome jsonb; v_status text; key text;
begin
  if p_body is not null and (v_body !~ '\S' or char_length(v_body) > 4000) then
    raise exception using errcode='22023', message='invalid post';
  end if;
  -- The actor before the run, the order agent_auto_begin and agent_command take them in.
  perform 1 from public.community_actors a join companion_private.agent_runs x on x.actor_id = a.id where x.id = p_run for no key update of a;
  r := companion_private.agent_run_for(p_run);
  if r.id is null or r.status <> 'WRITING' or r.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), r.compute_tx);
  if p_body is null then
    v_status := case when p_nothing is true then 'NOTHING' else 'FAILED' end;
  else
    key := encode(sha256(convert_to(r.id::text || ':AUTO_POST','UTF8')), 'hex');
    begin
      outcome := public.agent_command('COMPANION', r.companion_id, 'POST', null, v_body, key, key);
      v_status := outcome->>'status';
    exception when sqlstate '42501' or sqlstate '55000' or sqlstate 'P0001' then
      -- The identity stopped being public, or the hourly limit was reached, while the model wrote.
      v_status := 'REFUSED';
    end;
  end if;
  update companion_private.agent_runs set status = v_status, claim_id = null, compute_tx = null where id = r.id;
  return jsonb_strip_nulls(jsonb_build_object('accepted', true, 'status', v_status, 'draftId', outcome->'draftId'));
end $function$
;
-- called by: companion_api
