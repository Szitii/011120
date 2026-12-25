CREATE OR REPLACE FUNCTION public.life_finish(p_life uuid, p_claim uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l companion_private.companion_life%rowtype; v_body text := btrim(p_body);
begin
  if p_body is not null and (v_body !~ '\S' or char_length(v_body) > 300) then
    raise exception using errcode='22023', message='invalid life';
  end if;
  l := companion_private.life_for(p_life);
  if l.id is null or l.status <> 'WRITING' or l.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), l.compute_tx);
  update companion_private.companion_life set status = case when p_body is null then 'FAILED' else 'DONE' end,
    body = v_body, claim_id = null, compute_tx = null, tried_at = now() where id = l.id;
  return jsonb_build_object('accepted', true);
end $function$
;
-- called by: companion_api
