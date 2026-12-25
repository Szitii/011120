CREATE OR REPLACE FUNCTION public.chat_models_enabled(p_providers text[], p_models text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(companion_private.model_enabled(t.provider, t.model) order by t.i), '[]')
  from unnest(p_providers, p_models) with ordinality as t(provider, model, i)
  where companion_private.chat_owner() is not null
$function$
;
-- called by: companion_api
