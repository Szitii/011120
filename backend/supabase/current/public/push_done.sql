CREATE OR REPLACE FUNCTION public.push_done(p_sent uuid[], p_dead text[], p_results jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_sent integer; v_dead integer; r record;
begin
  -- Before the dead ones are forgotten: a result is counted for the platform of its phone. A notification
  -- must not go out a second time because counting failed, so whatever goes wrong here is let go.
  begin
    for r in select d.platform, case when x.error is null then 'OK' when x.error ~ '^[A-Za-z0-9_ ]{1,60}$' then x.error else 'unknown reason' end as result,
        count(*)::integer as n
      from jsonb_to_recordset(p_results) as x(token text, id text, error text)
      join companion_private.push_devices d on d.provider = 'EXPO' and d.token = x.token
      group by 1, 2 order by 1, 2
    loop
      perform companion_private.push_count((now() at time zone 'UTC')::date, r.platform, 'SEND', r.result, r.n);
    end loop;
  exception when others then
    raise warning 'push results not counted: %', sqlstate;
  end;
  delete from companion_private.push_outbox where id = any(coalesce(p_sent, '{}'));
  get diagnostics v_sent = row_count;
  delete from companion_private.push_devices where token = any(coalesce(p_dead, '{}'));
  get diagnostics v_dead = row_count;
  -- Last, and only for phones nobody is changing right now: this holds on to phones, and must not wait for
  -- one while it does. A phone that is signing out needs no receipt.
  begin
    insert into companion_private.push_tickets(id, owner_id, installation_id, token, platform)
      select x.id, d.owner_id, d.installation_id, d.token, d.platform
      from jsonb_to_recordset(p_results) as x(token text, id text, error text)
      join companion_private.push_devices d on d.provider = 'EXPO' and d.token = x.token
      where x.error is null and x.id ~ '^[A-Za-z0-9_-]{8,100}$'
      for key share of d skip locked
      on conflict (id) do nothing;
  exception when others then
    raise warning 'push tickets not kept: %', sqlstate;
  end;
  return jsonb_build_object('sent', v_sent, 'forgotten', v_dead);
end $function$
;
-- called by: companion_api
