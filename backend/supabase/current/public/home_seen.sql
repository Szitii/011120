CREATE OR REPLACE FUNCTION public.home_seen(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  insert into companion_private.home_seen(companion_id, seen_at) values (c, now())
    on conflict (companion_id) do update set seen_at = excluded.seen_at;
  return jsonb_build_object('seenAt', now());
end $function$
;
-- called by: companion_api
