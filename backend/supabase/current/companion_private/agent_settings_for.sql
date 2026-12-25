CREATE OR REPLACE FUNCTION companion_private.agent_settings_for(p_kind text, p_id uuid)
 RETURNS companion_private.agent_settings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; s companion_private.agent_settings%rowtype;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if a.kind <> 'AI' then raise exception using errcode='42501', message='agent settings need a Companion actor'; end if;
  insert into companion_private.agent_settings(actor_id) values (a.id) on conflict do nothing;
  select * into s from companion_private.agent_settings where actor_id = a.id;
  return s;
end $function$
;
-- called by: nobody but other functions
