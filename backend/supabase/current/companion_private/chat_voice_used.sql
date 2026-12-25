CREATE OR REPLACE FUNCTION companion_private.chat_voice_used(p_owner boolean)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); p companion_private.wallet_policy%rowtype; v_next numeric; v_left numeric;
begin
  -- A minute heard, or the longest voice message, as in chat_voice_left.
  select case when p_owner then v.hear_cents_per_hour / 60 else 720 / 1000000.0 * v.speak_cents_per_million end into v_next
    from companion_private.voice_prices v;
  v_left := companion_private.day_money_left(o);
  select * into p from companion_private.wallet_policy;
  if p.enabled then
    v_left := greatest(0, v_left) + coalesce((select companion_private.wallet_spendable(w) from companion_private.wallets w where w.owner_id = o),
      p.welcome_credits) / p.credits_per_cent::numeric;
  end if;
  if v_left < v_next then return 1000000000; end if;
  return (select greatest(count(*), case when p_owner then ceil(coalesce(sum(u.amount), 0) / 60000.0) else 0 end)
    from companion_private.voice_usage u
    where u.owner_id = o and u.kind = case when p_owner then 'HEAR' else 'SPEAK' end
      and not u.sample and u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
end $function$
;
-- called by: nobody but other functions
