CREATE OR REPLACE FUNCTION companion_admin.model_keys()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'box', (select b.public_key from companion_private.model_key_box b),
    'keys', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'tail', k.tail, 'setAt', k.set_at, 'setBy', k.set_by,
        'used', k.used, 'unreadable', k.unreadable, 'balance', k.balance, 'reportedAt', k.reported_at) order by k.name)
      from companion_private.model_keys k), '[]'))
$function$
;
-- called by: companion_admin
