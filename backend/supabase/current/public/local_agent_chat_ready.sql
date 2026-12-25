CREATE OR REPLACE FUNCTION public.local_agent_chat_ready(p_key uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype;
begin
  k := companion_private.local_agent_key(p_key,'CHAT_RECEIVE');
  if not k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    raise exception using errcode='42501', message='local agent chat permissions unavailable';
  end if;
  update companion_private.agent_keys set last_chat_ready_at = now() where id = k.id;
end $function$
;
-- called by: companion_api
