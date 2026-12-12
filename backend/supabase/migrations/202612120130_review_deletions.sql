begin;

-- Left over from earlier designs, found by the backend review of 2026-12-12. Nothing in the API server,
-- the admin console or the app reads, writes or calls any of these.
--
-- 1. memory_records, memory_permissions, memory_access_receipts: the "social memory" tables of the first
--    design. What a Companion remembers lives in companion_memories. They are dropped only if they are
--    empty; with a row in any of them this migration stops and changes nothing.
-- 2. get_compute_receipt: a receipt for one model call that nobody asks for (the cost page and the
--    wallet read the ledger themselves).
-- 3. release_compute_transaction: gives back a call that was booked and not yet started. A call is booked
--    and started in one step (compute_book), so there is never one to give back; chat_abandon_compute
--    loses the branch that asked for it.
-- 4. companion_admin.wallet_adjust without a form number: the console always sends one, so that a form
--    sent twice adds credits once.

do $$ begin
  if exists(select 1 from companion_private.memory_records) or exists(select 1 from companion_private.memory_permissions)
    or exists(select 1 from public.memory_access_receipts) then
    raise exception 'the old memory tables are not empty: look at them before dropping';
  end if;
end $$;
drop table companion_private.memory_permissions;
drop table public.memory_access_receipts;
drop table companion_private.memory_records;

drop function public.get_compute_receipt(uuid);
drop function companion_admin.wallet_adjust(uuid, bigint, text);

CREATE OR REPLACE FUNCTION companion_private.chat_abandon_compute(p_owner uuid, p_tx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.compute_transactions%rowtype; latest text;
begin
  -- The wallet before the budget, as in chat_settle.
  perform 1 from companion_private.wallets w where w.owner_id = p_owner and exists(select 1
    from companion_private.wallet_holds h where h.compute_tx = p_tx and h.owner_id = p_owner) for update;
  select * into t from public.compute_transactions where id = p_tx and owner_id = p_owner for update;
  if not found then return; end if;
  select status into latest from public.compute_ledger_entries where transaction_id = p_tx order by sequence desc limit 1;
  if latest = 'STARTED' then
    perform companion_private.settle_compute_transaction(p_owner, p_tx, t.estimated_input_tokens, t.max_output_tokens,
      t.reserved_cost_minor, 'FAILED', 'CHAT_ABANDONED', null);
  end if;
  perform companion_private.wallet_close(p_tx, null);
end $function$;
drop function companion_private.release_compute_transaction(uuid, uuid, text);

insert into companion_private.schema_migrations(name) values ('202612120130_review_deletions');
commit;
