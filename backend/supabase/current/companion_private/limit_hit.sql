CREATE OR REPLACE FUNCTION companion_private.limit_hit(p_kind text, p_subject text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_today date := (now() at time zone 'UTC')::date;
begin
  insert into companion_private.limit_hits as h (day, kind, subject) values (v_today, p_kind, p_subject)
    on conflict (day, kind, subject) do update set hits = h.hits + 1, last_at = now();
  delete from companion_private.limit_hits where day < v_today - 30;
end $function$
;
-- called by: nobody but other functions
