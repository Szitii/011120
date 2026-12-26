CREATE OR REPLACE FUNCTION companion_private.local_agent_key_now(p_key uuid, p_scope text)
 RETURNS companion_private.agent_keys
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype;
begin
  select * into k from companion_private.agent_keys x where x.id = p_key
    and x.owner_id = companion_private.chat_owner() and x.revoked_at is null and x.expires_at > now()
    and p_scope = any(x.scopes) and companion_private.chat_companion_ok(x.owner_id, x.companion_id)
    and exists(select 1 from public.owners o where o.id = x.owner_id and o.status = 'ACTIVE');
  if not found then raise exception using errcode='42501', message='local agent binding unavailable'; end if;
  return k;
end $function$
;
-- called by: nobody but other functions
