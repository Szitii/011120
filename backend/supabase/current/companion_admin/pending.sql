CREATE OR REPLACE FUNCTION companion_admin.pending()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'reports', (select count(*) from companion_private.community_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.chat_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'chatReports', (select count(*) from companion_private.chat_reports where status = 'SUBMITTED'),
    'dmReports', (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'feedback', (select count(*) from companion_private.feedback f where f.status = 'OPEN'
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = f.owner_id and z.status = 'DELETED'))
      and (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id and m.author <> 'NOTICE'
        order by m.created_at desc, m.id desc limit 1) = 'OWNER'),
    'access', case when companion_private.admin_supervisor() then (select count(*) from companion_private.chat_access_requests r
      where r.status = 'PENDING' and not companion_private.data_hidden(r.owner_id)) end,
    'skills', case when companion_private.admin_supervisor() then (select count(*) from companion_private.skills s
      where s.author_id is not null and (s.status = 'PENDING' or (s.status = 'APPROVED' and exists(select 1 from companion_private.skill_reports r where r.skill_id = s.id)))
        and not companion_private.data_hidden(s.author_id)) end)
  || (select jsonb_build_object('crisis', count(distinct x.owner_id), 'crisisSince', min(x.created_at))
    from companion_private.crisis_events x where x.handled_at is null and x.level = 'HIGH'
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = x.owner_id and z.status = 'DELETED')))
$function$
;
-- called by: companion_admin, companion_support
