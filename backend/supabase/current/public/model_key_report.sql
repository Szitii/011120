CREATE OR REPLACE FUNCTION public.model_key_report(p_report jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_report) is distinct from 'object' then raise exception using errcode='22023', message='invalid report'; end if;
  insert into companion_private.model_keys as k (name, used, unreadable, balance, reported_at)
    select r.key, r.value->>'used', coalesce((r.value->>'unreadable')::boolean, false), nullif(r.value->'balance', 'null'::jsonb), now()
      from jsonb_each(p_report) r
    on conflict (name) do update set used = excluded.used, unreadable = excluded.unreadable, balance = excluded.balance,
      reported_at = excluded.reported_at;
end $function$
;
-- called by: companion_api
