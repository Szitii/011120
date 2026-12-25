CREATE OR REPLACE FUNCTION companion_private.chat_voice_used(p_owner boolean)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select greatest(count(*), case when p_owner then ceil(coalesce(sum(u.amount), 0) / 60000.0) else 0 end)::bigint
  from companion_private.voice_usage u
  where u.owner_id = companion_private.chat_owner() and u.kind = case when p_owner then 'HEAR' else 'SPEAK' end
    and not u.sample and u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
$function$
;
-- called by: nobody but other functions
