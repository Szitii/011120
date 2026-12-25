CREATE OR REPLACE FUNCTION public.feedback_read(p_feedback uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.feedback_owner();
begin
  update companion_private.feedback set owner_read_at = now() where id = p_feedback and owner_id = o;
  if not found then raise exception using errcode='P0001', message='feedback not found'; end if;
  return companion_private.feedback_json(p_feedback);
end $function$
;
-- called by: companion_api
