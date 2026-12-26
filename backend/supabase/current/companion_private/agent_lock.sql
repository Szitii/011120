CREATE OR REPLACE FUNCTION companion_private.agent_lock(s companion_private.agent_settings, p_other uuid)
 RETURNS companion_private.agent_settings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare locked companion_private.agent_settings%rowtype;
begin
  if p_other is not null then perform companion_private.community_lock_pair(s.actor_id, p_other); end if;
  perform 1 from public.community_actors where id = s.actor_id for no key update;
  select * into locked from companion_private.agent_settings where actor_id = s.actor_id;
  return locked;
end $function$
;
-- called by: nobody but other functions
