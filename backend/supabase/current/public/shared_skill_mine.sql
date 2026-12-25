CREATE OR REPLACE FUNCTION public.shared_skill_mine()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(companion_private.shared_skill_mine_json(s) order by s.created_at desc, s.id desc)
      from (select * from companion_private.skills where author_id = o order by created_at desc, id desc limit 100) s), '[]'),
    'waiting', (select count(*) from companion_private.skills where author_id = o and status = 'PENDING'), 'maxWaiting', 3,
    'shared', (select count(*) from companion_private.skills where author_id = o and status in ('PENDING', 'APPROVED')), 'maxShared', 20,
    'todayLeft', greatest(5 - (select count(*) from public.audit_events where actor_id = o and action = 'SKILL_SHARE'
      and occurred_at > now() - interval '1 day'), 0)::integer);
end $function$
;
-- called by: companion_api
