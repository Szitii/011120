CREATE OR REPLACE FUNCTION companion_private.support_unread(p_owner uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select companion_private.support_read_at(p_owner) as at)
  select ((select count(*) from companion_private.feedback_messages m join companion_private.feedback f on f.id = m.feedback_id, r
      where f.owner_id = p_owner and m.author <> 'OWNER' and m.created_at > r.at)
    + (select count(*) from companion_private.announcements a, r
      where companion_private.announcement_live(a) and a.created_at > r.at))::integer
$function$
;
-- called by: nobody but other functions
