CREATE OR REPLACE FUNCTION companion_admin.billing_plan_set(p_code text, p_title text, p_rank integer, p_daily_calls integer, p_daily_cost_minor bigint, p_owner_daily_calls integer, p_owner_daily_cost_minor bigint, p_daily_voice integer, p_daily_images integer, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before jsonb := (select to_jsonb(p) - '{code,updated_at}'::text[] from companion_private.billing_plans p where p.code = p_code); m uuid;
begin
  insert into companion_private.billing_plans(code, title, rank, daily_calls, daily_cost_minor, owner_daily_calls, owner_daily_cost_minor, daily_voice, daily_images)
    values (p_code, btrim(p_title), p_rank, p_daily_calls, p_daily_cost_minor, p_owner_daily_calls, p_owner_daily_cost_minor, p_daily_voice, p_daily_images)
    on conflict (code) do update set title = excluded.title, rank = excluded.rank, daily_calls = excluded.daily_calls, daily_cost_minor = excluded.daily_cost_minor,
      owner_daily_calls = excluded.owner_daily_calls, owner_daily_cost_minor = excluded.owner_daily_cost_minor, daily_voice = excluded.daily_voice,
      daily_images = excluded.daily_images, updated_at = now();
  -- Members have it at once, today included.
  for m in select distinct x.owner_id from companion_private.billing_memberships x join companion_private.billing_products g on g.code = x.product
      where g.plan = p_code and x.owner_id is not null and x.state in ('ACTIVE', 'GRACE') order by 1 loop
    perform companion_private.owner_quota_today(m);
  end loop;
  perform companion_private.admin_note('BILLING_PLAN', 'BILLING_PLAN', p_code, null, p_reason,
    (select to_jsonb(p) - '{code,updated_at}'::text[] from companion_private.billing_plans p where p.code = p_code) || jsonb_build_object('before', v_before));
end $function$
;
-- called by: companion_admin
