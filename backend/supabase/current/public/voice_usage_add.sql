CREATE OR REPLACE FUNCTION public.voice_usage_add(p_kind text, p_amount integer, p_sample boolean DEFAULT false)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into companion_private.voice_usage(owner_id, kind, amount, sample)
    values (companion_private.chat_owner(), p_kind, greatest(coalesce(p_amount, 0), 0), coalesce(p_sample, false))
$function$
;
-- called by: companion_api
