CREATE OR REPLACE FUNCTION companion_admin.crisis_handle(p_id uuid, p_seen timestamp with time zone, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_reason text := companion_private.admin_reason(p_reason); v_owner uuid; n integer;
begin
  if p_seen is null then raise exception using errcode='22023', message='invalid moment'; end if;
  select owner_id into v_owner from companion_private.crisis_events where id = p_id;
  if not found or companion_private.data_hidden(v_owner) then raise exception using errcode='P0001', message='crisis event not found'; end if;
  update companion_private.crisis_events set handled_at = now(), handled_by = session_user, handled_note = v_reason
    where owner_id = v_owner and handled_at is null and created_at <= p_seen;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception using errcode='55000', message='crisis already handled by ' || coalesce((select x.handled_by from companion_private.crisis_events x
      where x.owner_id = v_owner and x.handled_at is not null order by x.handled_at desc limit 1), '?');
  end if;
  perform companion_private.admin_note('HANDLE_CRISIS', 'CRISIS', p_id::text, v_owner, v_reason, jsonb_build_object('events', n));
  return jsonb_build_object('handled', n);
end $function$
;
-- called by: companion_admin, companion_support
