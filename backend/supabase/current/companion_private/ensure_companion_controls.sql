CREATE OR REPLACE FUNCTION companion_private.ensure_companion_controls(p_owner_id uuid, p_companion_id uuid)
 RETURNS companion_controls
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result public.companion_controls%rowtype; twin public.social_twins%rowtype; persona public.social_personas%rowtype;
begin
  if not exists(select 1 from public.companions where id=p_companion_id and owner_id=p_owner_id and status<>'DELETED') then
    raise exception using errcode='P0001',message='companion not found for Owner';
  end if;
  select * into twin from public.social_twins where companion_id=p_companion_id and owner_id=p_owner_id;
  if twin.id is not null then select * into persona from public.social_personas where id=twin.active_social_persona_id; end if;
  insert into public.companion_controls(owner_id,companion_id,social_twin_visibility,social_autonomy_mode)
  values(p_owner_id,p_companion_id,coalesce(persona.profile_visibility,'PRIVATE'),coalesce(twin.autonomy_mode,'QUIET'))
  on conflict(owner_id,companion_id) do nothing;
  select * into result from public.companion_controls where owner_id=p_owner_id and companion_id=p_companion_id;
  return result;
end $function$
;
-- called by: service_role
