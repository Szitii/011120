CREATE OR REPLACE FUNCTION public.ack_life_event_inbox_item(p_item_id uuid)
 RETURNS TABLE(item jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype; inbox public.life_event_inbox%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  update public.life_event_inbox set read_at=coalesce(read_at,statement_timestamp())
    where id=p_item_id and owner_id=actor.id returning * into inbox;
  if not found then return; end if;
  return query select companion_private.owner_notice_json(inbox);
end $function$
;
-- called by: companion_api, service_role
