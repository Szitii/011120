CREATE OR REPLACE FUNCTION companion_admin.wallet_adjust(p_owner uuid, p_credits bigint, p_reason text, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w companion_private.wallets%rowtype; v_delta bigint; l companion_private.support_limits%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_credits is null or p_credits = 0 or abs(p_credits) > 100000000 or p_request is null then
    raise exception using errcode='22023', message='credits must be a non-zero whole number';
  end if;
  if not exists(select 1 from public.owners where id = p_owner) then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  -- A 客服 stays within the limits a 主管 set: per change, and in all their changes of the UTC day.
  if not companion_private.admin_supervisor() then
    perform pg_advisory_xact_lock(hashtextextended('credit-limit:' || session_user, 0));
    select * into l from companion_private.support_limits;
    if abs(p_credits) > l.credits_per_action or abs(p_credits) + coalesce((select sum(abs((x.detail->>'credits')::bigint))
        from companion_private.admin_log x where x.action = 'WALLET_ADJUST' and x.operator = session_user
          and x.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0) > l.credits_per_day then
      raise exception using errcode='55000', message='over the credit limit';
    end if;
  end if;
  w := companion_private.wallet_for(p_owner);
  v_delta := greatest(p_credits, -w.free_credits);
  if not companion_private.wallet_book(p_owner, 'ADJUST', p_request::text, v_delta, 0, null, null, null, v_reason) then
    raise exception using errcode='55000', message='this adjustment was already made';
  end if;
  perform companion_private.admin_note('WALLET_ADJUST', 'OWNER', p_owner::text, p_owner, v_reason,
    jsonb_build_object('credits', v_delta, 'before', w.free_credits));
  return jsonb_build_object('freeCredits', w.free_credits + v_delta, 'paidCredits', w.paid_credits, 'credits', v_delta);
end $function$
;
-- called by: companion_admin, companion_support
