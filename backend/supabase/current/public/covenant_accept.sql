CREATE OR REPLACE FUNCTION public.covenant_accept(p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  if p_version is null or p_version <> (select max(version) from companion_private.covenant_versions) then
    raise exception using errcode='55000', message='covenant outdated';
  end if;
  insert into companion_private.covenant_acceptances(owner_id, version) values (o, p_version) on conflict do nothing;
  return companion_private.covenant_json(o);
end $function$
;
-- called by: companion_api
