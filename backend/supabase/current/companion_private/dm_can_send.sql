CREATE OR REPLACE FUNCTION companion_private.dm_can_send(c companion_private.dm_conversations, p_me uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.dm_reachable(x.other) and not companion_private.dm_blocked(p_me, x.other)
    and (c.state = 'OPEN' or c.started_by <> p_me or companion_private.dm_mutual(p_me, x.other))
    and not companion_private.dm_minor_blocked(p_me, x.other)
  from (select case when c.actor_low = p_me then c.actor_high else c.actor_low end as other) x
$function$
;
-- called by: nobody but other functions
