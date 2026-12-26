CREATE OR REPLACE FUNCTION companion_private.badges_award(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n jsonb := companion_private.badge_numbers(p_companion);
begin
  if current_setting('transaction_read_only') = 'on' then return n; end if;
  insert into companion_private.companion_badges(companion_id, badge_id)
    select p_companion, b.id from companion_private.badges b
    where b.enabled and b.metric <> 'MANUAL' and (n->>b.metric)::integer >= b.threshold
    on conflict do nothing;
  return n;
end $function$
;
-- called by: nobody but other functions
