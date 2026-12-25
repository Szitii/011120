CREATE OR REPLACE FUNCTION companion_private.start_compute_transaction(p_owner_id uuid, p_transaction_id uuid)
 RETURNS TABLE(ledger_entry_id uuid, ledger_sequence integer, decision text, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  compute_transaction public.compute_transactions%rowtype;
  latest_entry public.compute_ledger_entries%rowtype;
  new_entry_id uuid := gen_random_uuid();
begin
  select * into compute_transaction
  from public.compute_transactions as candidate
  where candidate.id = p_transaction_id and candidate.owner_id = p_owner_id
  for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'compute transaction not found for Owner';
  end if;

  select * into latest_entry
  from public.compute_ledger_entries as entry
  where entry.transaction_id = p_transaction_id
  order by entry.sequence desc
  limit 1;

  if latest_entry.status = 'STARTED' then
    return query select latest_entry.id, latest_entry.sequence, latest_entry.status, true;
    return;
  end if;

  if latest_entry.entry_type <> 'RESERVATION' or latest_entry.status <> 'RESERVED' then
    raise exception using errcode = '55000', message = 'only a reserved compute transaction may start';
  end if;

  insert into public.compute_ledger_entries (
    id, owner_id, transaction_id, sequence, entry_type, status
  ) values (
    new_entry_id, p_owner_id, p_transaction_id, latest_entry.sequence + 1, 'START', 'STARTED'
  );

  return query select new_entry_id, latest_entry.sequence + 1, 'STARTED'::text, false;
end;
$function$
;
-- called by: service_role
