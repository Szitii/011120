CREATE OR REPLACE FUNCTION public.support_read(p_message uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.feedback_owner(); f uuid := companion_private.support_of(o); v_at timestamptz := now();
begin
  if p_message is not null then
    select x.created_at into v_at from (
      select m.created_at from companion_private.feedback_messages m where m.id = p_message and m.feedback_id = f
      union all
      select a.created_at from companion_private.announcements a where a.id = p_message) x;
    if not found then raise exception using errcode='P0001', message='message not found'; end if;
  end if;
  update companion_private.feedback set owner_read_at = greatest(owner_read_at, v_at) where id = f;
  return jsonb_build_object('unread', companion_private.support_unread(o));
end $function$
;
-- called by: companion_api
