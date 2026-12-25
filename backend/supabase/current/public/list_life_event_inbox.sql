CREATE OR REPLACE FUNCTION public.list_life_event_inbox(p_limit integer DEFAULT 20, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(item jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_limit<1 or p_limit>50 or ((p_before_created_at is null)<>(p_before_id is null)) then
    raise exception using errcode='22023',message='invalid Life Event Inbox page';
  end if;
  return query
  select companion_private.owner_notice_json(inbox)
  from public.life_event_inbox inbox
  where inbox.owner_id=actor.id
    and (p_before_created_at is null or (inbox.created_at,inbox.id)<(p_before_created_at,p_before_id))
  order by inbox.created_at desc,inbox.id desc
  limit p_limit;
end $function$
;
-- called by: companion_api, service_role
