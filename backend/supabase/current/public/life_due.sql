CREATE OR REPLACE FUNCTION public.life_due(p_limit integer, p_platform boolean, p_versions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.feature_on('COMPANION_LIFE') then return '[]'; end if;
  -- (materialized: life_refusal costs the most, and is asked about these only, not about every Companion.)
  return (with lately as materialized (
      select c.id, o.auth_user_id as subject, (select max(l.day) from companion_private.companion_life l where l.companion_id = c.id) as last_day
      from companion_private.chats ch
      join public.companions c on c.id = ch.direct_companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      where ch.direct_companion_id is not null and ch.active_at > now() - interval '3 days'
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id))
        and exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.companion_id is null
          and h.status = 'SENT' and h.shown_at > now() - interval '3 days')
        and not exists(select 1 from companion_private.companion_life l where l.companion_id = c.id
          and l.day = companion_private.owner_today(c.id)
          and (l.status = 'DONE' or (l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes')
            or (l.status = 'FAILED' and l.tried_at > now() - interval '1 hour')))
        and companion_private.owner_around(o.id)
        and companion_private.owner_let_in(o.id, p_versions))
    select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.last_day nulls first, d.id), '[]')
    from (select * from lately where companion_private.life_refusal(id) is null
      order by last_day nulls first, id
      limit greatest(0, least(p_limit, 100))) d);
end $function$
;
-- called by: companion_api
