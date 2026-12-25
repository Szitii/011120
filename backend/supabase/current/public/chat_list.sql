CREATE OR REPLACE FUNCTION public.chat_list()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('items', coalesce(jsonb_agg(companion_private.chat_json(c) order by c.active_at desc, c.id desc), '[]'))
  from companion_private.chats c where c.owner_id = companion_private.chat_owner()
$function$
;
-- called by: companion_api
