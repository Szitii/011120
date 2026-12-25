CREATE OR REPLACE FUNCTION public.chat_reminder_due(p_limit integer, p_platform boolean, p_versions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.feature_on('COMPANION_REACH') then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.since), '[]')
    from (
      select r.companion_id, o.auth_user_id as subject, min(r.due_at) as since
      from companion_private.chat_reminders r
      join public.companions c on c.id = r.companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      where r.status = 'WAITING' and r.due_at <= now()
        and (r.turn_id is null or exists(select 1 from companion_private.chat_messages t where t.id = r.turn_id
          and t.status = 'PENDING' and coalesce(t.claimed_at, '-infinity') < now() - interval '2 minutes'))
      group by r.companion_id, o.id, o.auth_user_id
      having companion_private.owner_let_in(o.id, p_versions)
      order by min(r.due_at)
      limit greatest(0, least(p_limit, 100))) d);
end $function$
;
-- called by: companion_api
