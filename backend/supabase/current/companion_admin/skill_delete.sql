CREATE OR REPLACE FUNCTION companion_admin.skill_delete(p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before jsonb;
begin
  delete from companion_private.skills s where s.id = p_id and s.author_id is null
    returning to_jsonb(s) - '{id,updated_at,author_id,status,review_note,created_at,reviewed_at}'::text[] into v_before;
  if v_before is null then raise exception using errcode='P0001', message='skill not found'; end if;
  perform companion_private.admin_note('SKILL_DELETE', 'SKILL', p_id::text, null, p_reason, jsonb_build_object('before', v_before));
end $function$
;
-- called by: companion_admin
