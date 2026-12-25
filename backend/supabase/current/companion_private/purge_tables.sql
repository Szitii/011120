CREATE OR REPLACE FUNCTION companion_private.purge_tables()
 RETURNS TABLE(tab text, col name, of_companion boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.conrelid::regclass::text, a.attname, c.confrelid = 'public.companions'::regclass
  from pg_catalog.pg_constraint c join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.contype = 'f' and c.confdeltype = 'c' and c.confrelid in ('public.owners'::regclass, 'public.companions'::regclass)
    and c.conrelid::regclass::text not in ('public.companions', 'companion_private.account_purges',
      'public.audit_events', 'public.compute_budgets', 'public.compute_transactions', 'public.compute_ledger_entries',
      'companion_private.wallets', 'companion_private.cost_carry',
      'companion_private.covenant_acceptances', 'companion_private.legal_acceptances', 'companion_private.chat_log_consents',
      'companion_private.chat_reports', 'companion_private.owner_voices')
  order by 1, 2
$function$
;
-- called by: nobody but other functions
