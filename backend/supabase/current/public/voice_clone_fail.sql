CREATE OR REPLACE FUNCTION public.voice_clone_fail(p_id text, p_maybe_made boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now()
    where id = p_id and owner_id = o and status = 'CLONING' and p_maybe_made and provider_voice is not null;
  delete from companion_private.owner_voices where id = p_id and owner_id = o and status = 'CLONING';
end $function$
;
-- called by: companion_api
