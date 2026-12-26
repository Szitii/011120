CREATE OR REPLACE FUNCTION companion_private.voice_to_forget(v companion_private.owner_voices)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.provider_voice is not null and case (select o.status from public.owners o where o.id = v.owner_id)
    when 'DELETED' then v.status = 'REMOVED' and exists(select 1 from companion_private.account_purges p where p.owner_id = v.owner_id and p.started_at is not null)
    else (v.status = 'REMOVED' and v.removed_at < now() - interval '10 minutes') or (v.status = 'CLONING' and v.created_at < now() - interval '10 minutes') end
$function$
;
-- called by: nobody but other functions
