CREATE OR REPLACE FUNCTION companion_private.penalty_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_text text := companion_private.penalty_text(new); f uuid;
begin
  if v_text is null or new.owner_id is null or not exists(select 1 from public.owners where id = new.owner_id and status <> 'DELETED') then return null; end if;
  f := companion_private.support_of(new.owner_id);
  insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values (f, 'NOTICE', new.operator, v_text || case when new.action in ('RESOLVE_CHAT_REPORT', 'RESOLVE_DM_REPORT')
      then E'\n说明：' || new.reason || E'\n如果还有问题，可以直接在这里回复。'
      when new.action like 'RESTORE\_%' then ''
      else E'\n原因：' || new.reason || E'\n如果你觉得处理有误，可以直接在这里回复申诉，我们会再看一次。' end);
  update companion_private.feedback set updated_at = now() where id = f;
  return null;
end $function$
;
-- called by: nobody but other functions
