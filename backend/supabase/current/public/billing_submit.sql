CREATE OR REPLACE FUNCTION public.billing_submit(p_purchase jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.billing_record(p_purchase, companion_private.chat_owner())
$function$
;
-- called by: companion_api
