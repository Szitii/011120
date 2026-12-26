CREATE OR REPLACE FUNCTION companion_private.feedback_owner()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid;
begin
  select id into o from public.owners where auth_user_id = (select auth.uid()) and status in ('ACTIVE', 'SUSPENDED');
  if o is null then raise exception using errcode='42501', message='authentication required'; end if;
  return o;
end $function$
;
-- called by: nobody but other functions
