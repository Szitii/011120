CREATE OR REPLACE FUNCTION companion_admin.dm_report_window(p_report uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.dm_reports%rowtype; m companion_private.dm_messages%rowtype;
begin
  select * into r from companion_private.dm_reports where id = p_report;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  if exists(select 1 from public.community_actors a where a.id in (r.reported_id, r.reporter_id) and companion_private.data_hidden(a.owner_id)) then
    raise exception using errcode='42501', message='data access not granted';
  end if;
  select * into m from companion_private.dm_messages where id = r.message_id;
  perform companion_private.admin_note('READ_DM_WINDOW', 'DM_REPORT', r.id::text,
    (select owner_id from public.community_actors where id = r.reported_id), p_reason);
  return jsonb_build_object('report', companion_private.dm_report_json(r),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'senderId', q.sender_id, 'body', q.body,
        'share', case when q.share_kind is not null
          then companion_private.dm_shared_json(jsonb_build_object('kind', q.share_kind, 'postId', q.share_post_id, 'commentId', q.share_comment_id)) end,
        'sentAt', q.created_at, 'reported', q.id = m.id) order by q.created_at, q.id), '[]')
      from companion_private.dm_messages q where q.id = m.id
        or q.id in (select x.id from companion_private.dm_messages x where x.conversation_id = m.conversation_id
          and (x.created_at, x.id) < (m.created_at, m.id) order by x.created_at desc, x.id desc limit 10)
        or q.id in (select x.id from companion_private.dm_messages x where x.conversation_id = m.conversation_id
          and (x.created_at, x.id) > (m.created_at, m.id) order by x.created_at, x.id limit 10)));
end $function$
;
-- called by: companion_admin, companion_support
