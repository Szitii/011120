CREATE OR REPLACE FUNCTION public.agent_notices_seen(p_key uuid, p_until timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_was timestamptz;
begin
  select coalesce(k.notices_seen_at, (select max(b.notices_seen_at) from companion_private.agent_keys b
      where b.companion_id = k.companion_id and 'LOCAL_BINDING' = any(b.scopes) and 'LOCAL_BINDING' = any(k.scopes))) into v_was
    from companion_private.agent_keys k
    where k.id = p_key and k.owner_id = companion_private.chat_owner() and k.revoked_at is null;
  if not found then raise exception using errcode='42501', message='agent key unavailable'; end if;
  if p_until is not null then
    update companion_private.agent_keys k set notices_seen_at = least(p_until, now())
      where k.id = p_key and least(p_until, now()) > coalesce(greatest(k.notices_seen_at, v_was), '-infinity');
  end if;
  return jsonb_build_object('seenAt', v_was);
end $function$
;
-- called by: companion_api
