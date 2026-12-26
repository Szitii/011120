CREATE OR REPLACE FUNCTION public.dm_report(p_message uuid, p_reason text, p_details text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := companion_private.dm_me(); m companion_private.dm_messages%rowtype; r companion_private.dm_reports%rowtype;
  v_details text := btrim(coalesce(p_details, ''));
begin
  if p_reason is null or p_reason not in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER') or char_length(v_details) > 1000 then
    raise exception using errcode='22023', message='invalid dm report';
  end if;
  select x.* into m from companion_private.dm_messages x
    join companion_private.dm_members mm on mm.conversation_id = x.conversation_id and mm.actor_id = me
    where x.id = p_message and x.sender_id <> me;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  perform 1 from public.community_actors where id = me for no key update;
  select * into r from companion_private.dm_reports where reporter_id = me and message_id = m.id;
  if not found then
    if (select count(*) from companion_private.dm_reports where reporter_id = me and created_at > now() - interval '1 day') >= 20 then
      raise exception using errcode='55000', message='too many dm reports today';
    end if;
    insert into companion_private.dm_reports(reporter_id, owner_id, message_id, conversation_id, reported_id, reason, details, message)
      values (me, (select owner_id from public.community_actors where id = me), m.id, m.conversation_id, m.sender_id, p_reason, v_details,
        jsonb_build_object('body', m.body, 'sentAt', m.created_at, 'share', case when m.share_kind is not null
          then jsonb_build_object('kind', m.share_kind, 'postId', m.share_post_id, 'commentId', m.share_comment_id) end))
      returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'createdAt', r.created_at);
end $function$
;
-- called by: companion_api
