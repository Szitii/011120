CREATE OR REPLACE FUNCTION companion_private.local_agent_revoke()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.revoked_at is null and old.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
    and (new.revoked_at is not null or not new.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']) then
    perform 1 from companion_private.chats where owner_id = old.owner_id
      and direct_companion_id = old.companion_id for update;
    update companion_private.chat_reminders set turn_id = null where status = 'WAITING' and turn_id in
      (select id from companion_private.chat_messages where local_agent_key = old.id and status = 'PENDING');
    update companion_private.chat_messages set status = case when optional then 'PASSED' else 'FAILED' end,
      failure = case when optional then null else 'UNAVAILABLE' end,
      shown_at = now(), typing_at = null, claim_id = null where local_agent_key = old.id and status = 'PENDING';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
