CREATE OR REPLACE FUNCTION public.diary_finish(p_entry uuid, p_claim uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e companion_private.diary_entries%rowtype; v_body text := btrim(p_body);
begin
  if p_body is not null and (v_body !~ '\S' or char_length(v_body) > 2000) then
    raise exception using errcode='22023', message='invalid diary entry';
  end if;
  e := companion_private.diary_entry_for(p_entry);
  if e.id is null or e.status <> 'WRITING' or e.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false, 'entry', null);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), e.compute_tx);
  update companion_private.diary_entries set status = case when p_body is null then 'FAILED' else 'DONE' end,
    body = v_body, claim_id = null, compute_tx = null where id = e.id returning * into e;
  return jsonb_build_object('accepted', true,
    'entry', case when e.status = 'DONE' then companion_private.diary_entry_json(e) end);
end $function$
;
-- called by: companion_api
