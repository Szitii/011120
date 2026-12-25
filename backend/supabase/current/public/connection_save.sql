CREATE OR REPLACE FUNCTION public.connection_save(p_companion uuid, p_kind text, p_provider text, p_base_url text, p_model text, p_name text, p_secret text, p_hint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c uuid;
begin
  perform 1 from public.owners where id = o and status = 'ACTIVE' for no key update;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  c := companion_private.locked_companion(p_companion);
  insert into companion_private.companion_connections as x
    (companion_id, kind, provider, base_url, model, name, secret, secret_hint, consented_at, updated_at)
  values (c, p_kind, p_provider, p_base_url, p_model, p_name, p_secret, p_hint, now(), now())
  on conflict (companion_id) do update set kind = excluded.kind, provider = excluded.provider, base_url = excluded.base_url,
    model = excluded.model, name = excluded.name, secret = excluded.secret, secret_hint = excluded.secret_hint,
    consented_at = excluded.consented_at, updated_at = excluded.updated_at;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'CONNECTION_SAVE_' || p_kind, 'COMPANION', c);
  return companion_private.connection_json(c);
end $function$
;
-- called by: companion_api
