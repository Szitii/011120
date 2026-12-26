CREATE OR REPLACE FUNCTION companion_private.dm_badges(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := case when companion_private.feature_on('USER_DMS') then companion_private.owner_human_actor(p_owner) end;
begin
  return jsonb_build_object(
    'dms', (select count(*) from companion_private.dm_members mm
      join companion_private.dm_conversations c on c.id = mm.conversation_id
      join companion_private.dm_messages m on m.conversation_id = c.id and m.sender_id <> me and m.created_at > coalesce(mm.read_at, '-infinity')
      where mm.actor_id = me and (c.state = 'OPEN' or c.started_by = me)),
    -- Who is blocked is asked about these few only, not about every conversation there is.
    'dmRequests', (with asked as materialized (select mm.other_id from companion_private.dm_members mm
        join companion_private.dm_conversations c on c.id = mm.conversation_id
        where mm.actor_id = me and c.state = 'REQUEST' and c.started_by <> me
          and exists(select 1 from companion_private.dm_messages m where m.conversation_id = c.id and m.sender_id <> me
            and m.created_at > coalesce(mm.read_at, '-infinity')))
      select count(*) from asked where not companion_private.dm_blocked(me, other_id) and not companion_private.dm_minor_blocked(me, other_id)));
end $function$
;
-- called by: nobody but other functions
