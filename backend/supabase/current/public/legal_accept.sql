CREATE OR REPLACE FUNCTION public.legal_accept(p_versions jsonb, p_accepted jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  if exists(select 1 from jsonb_each_text(p_accepted) a where (p_versions->>a.key) is distinct from a.value) then
    raise exception using errcode='55000', message='legal documents outdated';
  end if;
  insert into companion_private.legal_acceptances(owner_id, document, version)
    select o, a.key, a.value::integer from jsonb_each_text(p_accepted) a on conflict do nothing;
  return companion_private.legal_json(o, p_versions);
end $function$
;
-- called by: companion_api
