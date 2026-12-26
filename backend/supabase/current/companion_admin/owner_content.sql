CREATE OR REPLACE FUNCTION companion_admin.owner_content(p_owner uuid, p_type text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_type is null or p_type not in ('POST', 'COMMENT') then raise exception using errcode='22023', message='invalid content type'; end if;
  if (p_at is null) <> (p_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  if companion_private.data_hidden(p_owner) then return jsonb_build_object('items', '[]'::jsonb, 'next', null); end if;
  return companion_private.owner_content_page(p_owner, p_type, p_at, p_id);
end $function$
;
-- called by: companion_admin, companion_support
