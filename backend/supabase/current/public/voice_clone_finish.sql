CREATE OR REPLACE FUNCTION public.voice_clone_finish(p_id text, p_provider text, p_provider_voice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v companion_private.owner_voices%rowtype;
begin
  update companion_private.owner_voices set status = 'READY', provider = p_provider, provider_voice = p_provider_voice
    where id = p_id and owner_id = companion_private.chat_owner() and status = 'CLONING' returning * into v;
  if not found then raise exception using errcode='P0001', message='voice not found'; end if;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (v.owner_id, 'OWNER', v.owner_id, 'VOICE_CLONE', 'OWNER', v.owner_id);
  return jsonb_build_object('id', v.id, 'name', v.name, 'createdAt', v.created_at);
end $function$
;
-- called by: companion_api
