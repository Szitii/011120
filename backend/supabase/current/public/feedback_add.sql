CREATE OR REPLACE FUNCTION public.feedback_add(p_feedback uuid, p_body text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from companion_private.feedback where id = p_feedback and owner_id = companion_private.feedback_owner()) then
    raise exception using errcode='P0001', message='feedback not found';
  end if;
  perform public.support_send(p_body, null, null, p_key);
  return companion_private.feedback_json(p_feedback);
end $function$
;
-- called by: companion_api
