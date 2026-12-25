CREATE OR REPLACE FUNCTION companion_private.community_page(p_items jsonb, p_at text, p_id text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('items', case when jsonb_array_length(p_items) > 20 then p_items - 20 else p_items end,
    'nextCursor', case when jsonb_array_length(p_items) > 20 then (p_items->19->>p_at) || '|' || (p_items->19->>p_id) end)
$function$
;
-- called by: nobody but other functions
