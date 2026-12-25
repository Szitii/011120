CREATE OR REPLACE FUNCTION companion_admin.template_delete(p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before jsonb;
begin
  delete from companion_private.persona_templates t where t.id = p_id returning to_jsonb(t) - 'id' - 'updated_at' into v_before;
  if v_before is null then raise exception using errcode='P0001', message='template not found'; end if;
  perform companion_private.admin_note('TEMPLATE_DELETE', 'TEMPLATE', p_id::text, null, p_reason, jsonb_build_object('before', v_before));
end $function$
;
-- called by: companion_admin
