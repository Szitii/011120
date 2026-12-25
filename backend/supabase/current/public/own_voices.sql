CREATE OR REPLACE FUNCTION public.own_voices()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'createdAt', v.created_at) order by v.created_at desc, v.id)
      from companion_private.owner_voices v where v.owner_id = o.id and v.status = 'READY'), '[]'::jsonb),
    'limit', q.own_voices,
    'cloning', companion_private.feature_on('VOICE_CLONE'))
  from (select companion_private.chat_owner() as id) o, companion_private.chat_quota q
$function$
;
-- called by: companion_api
