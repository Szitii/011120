CREATE OR REPLACE FUNCTION public.push_receipts_done(p_receipts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_settled jsonb; v_forgotten integer; r record;
begin
  -- The phones first, as when one signs out: its tickets go with it. One that somebody is changing right now is
  -- left for the next time (half an hour later), so this never waits for a phone while it holds others. The lock
  -- lets push_done add tickets for the same phones meanwhile.
  with answers as (
    select distinct on (x.id) x.id, x.error from jsonb_to_recordset(p_receipts) as x(id text, error text) order by x.id),
  held as (
    select k.id from companion_private.push_tickets k join answers a on a.id = k.id
      join companion_private.push_devices d on d.owner_id = k.owner_id and d.installation_id = k.installation_id
      for no key update of d skip locked),
  settled as (
    delete from companion_private.push_tickets k using held, answers a where k.id = held.id and a.id = k.id
      returning k.owner_id, k.installation_id, k.token, k.platform, k.sent_at, a.error)
  select coalesce(jsonb_agg(to_jsonb(s)), '[]') into v_settled from settled s;
  -- In one order, so two servers do not wait for each other's counts.
  for r in select (s.sent_at at time zone 'UTC')::date as day, s.platform,
      case when s.error is null then 'OK' when s.error ~ '^[A-Za-z0-9_ ]{1,60}$' then s.error else 'unknown reason' end as result, count(*)::integer as n
    from jsonb_to_recordset(v_settled) as s(platform text, sent_at timestamptz, error text) group by 1, 2, 3 order by 1, 2, 3
  loop
    perform companion_private.push_count(r.day, r.platform, 'RECEIPT', r.result, r.n);
  end loop;
  -- After all of them are counted: the other tickets of a phone go with it.
  delete from companion_private.push_devices d using (
      select s.owner_id, s.installation_id, s.token, max(s.sent_at) as sent_at
      from jsonb_to_recordset(v_settled) as s(owner_id uuid, installation_id text, token text, sent_at timestamptz, error text)
      where s.error = 'DeviceNotRegistered' group by 1, 2, 3) x
    where d.owner_id = x.owner_id and d.installation_id = x.installation_id and d.token = x.token and d.updated_at <= x.sent_at;
  get diagnostics v_forgotten = row_count;
  return jsonb_build_object('settled', jsonb_array_length(v_settled), 'forgotten', v_forgotten);
end $function$
;
-- called by: companion_api
