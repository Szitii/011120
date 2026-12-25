CREATE OR REPLACE FUNCTION companion_private.reset_local_agent_readiness()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not new.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    new.last_chat_ready_at := null;
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
