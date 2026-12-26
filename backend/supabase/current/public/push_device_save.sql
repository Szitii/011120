CREATE OR REPLACE FUNCTION public.push_device_save(p_installation text, p_platform text, p_token text, p_messages boolean DEFAULT NULL::boolean, p_community boolean DEFAULT NULL::boolean, p_companion boolean DEFAULT NULL::boolean, p_muted uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); d companion_private.push_devices%rowtype;
begin
  if p_installation is null or p_installation !~ '^[A-Za-z0-9_-]{8,64}$' or p_platform is null or p_platform not in ('ios', 'android')
      or p_token is null or char_length(p_token) not between 8 and 512 or p_token ~ '\s'
      or cardinality(p_muted) > 200 or array_position(p_muted, null) is not null then
    raise exception using errcode='22023', message='invalid push device';
  end if;
  -- One registration at a time per Owner, so the count below is right. An account that was
  -- suspended or closed while this waited for its turn had its phones forgotten just now: no new one.
  perform 1 from public.owners where id = o and status = 'ACTIVE' for no key update;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  -- The phone is this account's now: whoever had this token or this installation before lets go of it.
  delete from companion_private.push_devices x
    where (x.installation_id = p_installation or (x.provider = 'EXPO' and x.token = p_token))
      and (x.owner_id, x.installation_id) <> (o, p_installation);
  insert into companion_private.push_devices as x (owner_id, installation_id, platform, token, messages, community_interactions, companion_activity, muted_chats)
    values (o, p_installation, p_platform, p_token, coalesce(p_messages, true), coalesce(p_community, true), coalesce(p_companion, true), coalesce(p_muted, '{}'))
  on conflict (owner_id, installation_id) do update set platform = excluded.platform, token = excluded.token,
    messages = coalesce(p_messages, x.messages), community_interactions = coalesce(p_community, x.community_interactions),
    companion_activity = coalesce(p_companion, x.companion_activity), muted_chats = coalesce(p_muted, x.muted_chats), updated_at = now()
  returning * into d;
  delete from companion_private.push_devices x where x.owner_id = o and x.installation_id in (
    select y.installation_id from companion_private.push_devices y where y.owner_id = o
    order by y.updated_at desc, y.installation_id offset 10);
  return companion_private.push_device_json(d);
end $function$
;
-- called by: companion_api
