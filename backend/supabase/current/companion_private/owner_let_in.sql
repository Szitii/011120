CREATE OR REPLACE FUNCTION companion_private.owner_let_in(p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.feature_on('ADULTS_ONLY') then return true; end if;
  return not companion_private.owner_minor(p_owner)
    and exists(select 1 from companion_private.owner_birth_dates b where b.owner_id = p_owner);
end $function$
;
-- called by: nobody but other functions

CREATE OR REPLACE FUNCTION companion_private.owner_let_in(p_owner uuid, p_versions jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.owner_let_in(p_owner) then return false; end if;
  if p_versions is null or not companion_private.feature_on('LEGAL_REQUIRED') then return true; end if;
  return not exists(select 1 from jsonb_each_text(p_versions) v where not exists(select 1 from companion_private.legal_acceptances a
    where a.owner_id = p_owner and a.document = v.key and a.version >= v.value::integer));
end $function$
;
-- called by: nobody but other functions
