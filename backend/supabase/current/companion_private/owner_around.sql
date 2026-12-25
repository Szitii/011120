CREATE OR REPLACE FUNCTION companion_private.owner_around(p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select q.away_days > 0 and v.last_at <= now() - make_interval(days => q.away_days)
    from companion_private.chat_quota q, companion_private.owner_visits v where v.owner_id = p_owner) then return false; end if;
  return companion_private.owner_let_in(p_owner);
end $function$
;
-- called by: nobody but other functions
