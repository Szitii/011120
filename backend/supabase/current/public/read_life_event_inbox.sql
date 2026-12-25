CREATE OR REPLACE FUNCTION public.read_life_event_inbox(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); n integer;
begin
  update public.life_event_inbox set read_at = now()
    where owner_id = o and read_at is null
      and date_trunc('milliseconds', created_at) <= least(coalesce(p_before, now()), now());
  get diagnostics n = row_count;
  return jsonb_build_object('read', n);
end $function$
;
-- called by: companion_api
