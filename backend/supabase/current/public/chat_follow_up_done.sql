CREATE OR REPLACE FUNCTION public.chat_follow_up_done(p_reply uuid, p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_companion uuid; n integer;
begin
  if p_ids is null or cardinality(p_ids) > 3 then raise exception using errcode='22023', message='invalid follow-ups'; end if;
  select h.companion_id into v_companion from companion_private.chat_messages h
    join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  if v_companion is null or not companion_private.feature_on('COMPANION_FOLLOW_UP') then
    return jsonb_build_object('done', 0);
  end if;
  delete from companion_private.companion_follow_ups where companion_id = v_companion and id = any(p_ids);
  get diagnostics n = row_count;
  return jsonb_build_object('done', n);
end $function$
;
-- called by: companion_api
