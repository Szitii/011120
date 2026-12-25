CREATE OR REPLACE FUNCTION companion_private.owner_quota(p_owner uuid)
 RETURNS companion_private.chat_quota
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q companion_private.chat_quota%rowtype; p companion_private.billing_plans%rowtype;
begin
  select * into q from companion_private.chat_quota;
  select x.* into p from companion_private.billing_products g join companion_private.billing_plans x on x.code = g.plan
    where g.code = (companion_private.billing_member(p_owner)).product;
  if found then
    q.daily_calls := greatest(p.daily_calls, q.daily_calls);
    q.daily_cost_minor := greatest(p.daily_cost_minor, q.daily_cost_minor);
    q.owner_daily_calls := greatest(p.owner_daily_calls, q.owner_daily_calls);
    q.owner_daily_cost_minor := greatest(p.owner_daily_cost_minor, q.owner_daily_cost_minor);
    q.daily_voice := greatest(p.daily_voice, q.daily_voice);
    q.daily_images := greatest(p.daily_images, q.daily_images);
  end if;
  return q;
end $function$
;
-- called by: nobody but other functions
