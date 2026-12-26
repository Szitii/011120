CREATE OR REPLACE FUNCTION companion_private.push_support()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid;
begin
  if not companion_private.feature_on('PUSH') then return null; end if;
  select owner_id into v_owner from companion_private.feedback where id = new.feedback_id;
  if not exists(select 1 from companion_private.push_devices d where d.owner_id = v_owner and d.messages) then return null; end if;
  insert into companion_private.push_outbox(owner_id, category, title, body, data, due_at, expires_at)
    values (v_owner, 'MESSAGE', '官方对话', case new.author when 'TEAM' then '客服回复了你' else '有一条系统通知' end,
      jsonb_build_object('kind', 'SUPPORT'), new.created_at + interval '5 seconds', new.created_at + interval '1 day');
  return null;
exception when others then
  return null;
end $function$
;
-- called by: nobody but other functions
