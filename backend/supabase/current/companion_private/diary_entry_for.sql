CREATE OR REPLACE FUNCTION companion_private.diary_entry_for(p_entry uuid)
 RETURNS companion_private.diary_entries
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.* from companion_private.diary_entries e join public.companions c on c.id = e.companion_id
  where e.id = p_entry and c.owner_id = companion_private.chat_owner() for update of e
$function$
;
-- called by: nobody but other functions
