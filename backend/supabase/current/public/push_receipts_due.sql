CREATE OR REPLACE FUNCTION public.push_receipts_due(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; r record;
begin
  for r in with gone as (
      delete from companion_private.push_tickets where id in (
        select id from companion_private.push_tickets where sent_at < now() - interval '24 hours' for update skip locked) returning platform, sent_at)
    select (sent_at at time zone 'UTC')::date as day, platform, count(*)::integer as n from gone group by 1, 2 order by 1, 2
  loop
    perform companion_private.push_count(r.day, r.platform, 'RECEIPT', 'NONE', r.n);
  end loop;
  with due as (
    select t.id from companion_private.push_tickets t where t.check_at <= now()
    order by t.check_at, t.id limit greatest(0, least(coalesce(p_limit, 0), 1000)) for update skip locked),
  taken as (
    update companion_private.push_tickets t set check_at = now() + interval '30 minutes' from due where t.id = due.id returning t.id)
  select coalesce(jsonb_agg(id order by id), '[]') into result from taken;
  return result;
end $function$
;
-- called by: companion_api
