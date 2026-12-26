CREATE OR REPLACE FUNCTION public.dm_list(p_box text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := companion_private.dm_me(); items jsonb; n integer;
begin
  if p_box is null or p_box not in ('INBOX', 'REQUESTS') or (p_before_at is null) <> (p_before_id is null) then
    raise exception using errcode='22023', message='invalid dm list';
  end if;
  select coalesce(jsonb_agg(companion_private.dm_conversation_json(q.c, me) order by (q.c).last_at desc, (q.c).id desc), '[]'), count(*)
    into items, n
    from (select c from companion_private.dm_conversations c
      join companion_private.dm_members mm on mm.conversation_id = c.id and mm.actor_id = me
      where (p_before_at is null or (c.last_at, c.id) < (p_before_at, p_before_id))
        and case when p_box = 'INBOX' then c.state = 'OPEN' or c.started_by = me
          else c.state = 'REQUEST' and c.started_by <> me and not companion_private.dm_blocked(me, mm.other_id)
            and not companion_private.dm_minor_blocked(me, mm.other_id) end
      order by c.last_at desc, c.id desc limit 31) q;
  if n > 30 then items := items - 30; end if;
  return jsonb_build_object('items', items, 'next', case when n > 30
    then jsonb_build_object('at', items->29->'updatedAt', 'id', items->29->'id') end);
end $function$
;
-- called by: companion_api
