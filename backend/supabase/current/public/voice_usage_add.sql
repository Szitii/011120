CREATE OR REPLACE FUNCTION public.voice_usage_add(p_kind text, p_amount integer, p_sample boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); u companion_private.voice_usage%rowtype; p companion_private.wallet_policy%rowtype;
  w companion_private.wallets%rowtype; v_cents numeric; v_due numeric; v_take bigint; v_free bigint;
begin
  insert into companion_private.voice_usage(owner_id, kind, amount, sample)
    values (o, p_kind, greatest(coalesce(p_amount, 0), 0), coalesce(p_sample, false)) returning * into u;
  select * into p from companion_private.wallet_policy;
  if not p.enabled or u.sample then return; end if;
  w := companion_private.wallet_for(o);
  select least(-companion_private.day_money_left(o), case u.kind when 'SPEAK' then u.amount * v.speak_cents_per_million / 1000000
      else u.amount * v.hear_cents_per_hour / 3600000 end) into v_cents from companion_private.voice_prices v;
  if v_cents <= 0 then return; end if;
  insert into companion_private.voice_carry as k (owner_id, credits) values (o, v_cents * p.credits_per_cent)
    on conflict (owner_id) do update set credits = k.credits + excluded.credits returning k.credits into v_due;
  update companion_private.voice_carry set credits = v_due - floor(v_due) where owner_id = o;
  v_take := least(floor(v_due), companion_private.wallet_spendable(w));
  v_free := least(v_take, w.free_credits);
  if v_take > 0 then
    perform companion_private.wallet_book(o, 'USE', 'voice:' || u.id, -v_free, v_free - v_take, 'VOICE', null,
      companion_private.wallet_price_version(p.credits_per_cent));
  end if;
end $function$
;
-- called by: companion_api
