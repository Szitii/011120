CREATE OR REPLACE FUNCTION companion_private.feedback_room(p_owner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select count(*) from companion_private.feedback_messages m join companion_private.feedback f on f.id = m.feedback_id
      where f.owner_id = p_owner and m.author = 'OWNER' and m.created_at > now() - interval '1 day') >= 20 then
    raise exception using errcode='55000', message='too much feedback today';
  end if;
end $function$
;
-- called by: nobody but other functions
