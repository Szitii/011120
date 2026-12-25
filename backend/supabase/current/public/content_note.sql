CREATE OR REPLACE FUNCTION public.content_note(p_surface text, p_category text, p_outcome text, p_item uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  delete from companion_private.content_hits where created_at < now() - interval '180 days';
  if p_outcome = 'REFUSED' and (select count(*) from companion_private.content_hits h where h.owner_id = o and h.outcome = 'REFUSED'
        and h.category = p_category and h.created_at > now() - interval '24 hours') >= 50
    or p_outcome = 'COUNTED' and p_item is null and exists(select 1 from companion_private.content_hits h where h.outcome = 'COUNTED' and h.item_id is null
        and h.surface = p_surface and h.category = p_category and h.created_at > now() - interval '1 minute')
    or p_surface = 'REPLY' and not exists(select 1 from companion_private.chat_messages m where m.id = p_item) then return; end if;
  insert into companion_private.content_hits(owner_id, surface, category, outcome, item_id)
    values (case when p_outcome <> 'COUNTED' or p_surface in ('POST', 'COMMENT', 'COMPANION_POST') then o end, p_surface, p_category, p_outcome, p_item)
    on conflict (item_id, surface, category) where item_id is not null do nothing;
end $function$
;
-- called by: companion_api
