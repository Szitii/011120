CREATE OR REPLACE FUNCTION public.get_companion_profile(p_companion_id uuid, p_active_subject_kind text DEFAULT 'OWNER'::text, p_active_subject_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  target_companion public.companions%rowtype;
  target_twin public.social_twins%rowtype;
  target_persona public.social_personas%rowtype;
  active_companion public.companions%rowtype;
  active_twin public.social_twins%rowtype;
  relationship text;
  can_manage boolean:=false;
begin
  select * into actor
  from public.owners
  where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then
    raise exception using errcode='42501',message='active Owner authentication is required';
  end if;

  if p_active_subject_kind not in ('OWNER','COMPANION','SOCIAL_TWIN') then
    raise exception using errcode='22023',message='invalid active subject kind';
  end if;

  if p_active_subject_kind='OWNER' then
    if p_active_subject_id is not null and p_active_subject_id<>actor.id then
      raise exception using errcode='P0001',message='active subject not found';
    end if;
  elsif p_active_subject_kind='COMPANION' then
    select * into active_companion
    from public.companions
    where id=p_active_subject_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED');
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;
  else
    select * into active_twin
    from public.social_twins
    where id=p_active_subject_id and owner_id=actor.id and status<>'SUSPENDED';
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;
  end if;

  select * into target_twin
  from public.social_twins
  where companion_id=p_companion_id and status<>'SUSPENDED';
  if not found then return; end if;

  select * into target_companion
  from public.companions
  where id=target_twin.companion_id and status not in ('DELETED','QUARANTINED');
  if not found then return; end if;

  select * into target_persona
  from public.social_personas
  where id=target_twin.active_social_persona_id
    and companion_id=target_companion.id;
  if not found then return; end if;

  if p_active_subject_kind='OWNER' and target_companion.owner_id=actor.id then
    relationship:='OWNER_OF';
    can_manage:=true;
  elsif p_active_subject_kind='COMPANION' and active_companion.id=target_companion.id then
    relationship:='SELF';
  elsif p_active_subject_kind='SOCIAL_TWIN' and active_twin.id=target_twin.id then
    relationship:='SELF';
  else
    relationship:='PUBLIC_VIEWER';
  end if;

  if relationship='PUBLIC_VIEWER' and (target_persona.profile_visibility<>'PUBLIC'
      -- Like the community's own pages: nothing of a closed or suspended account, nothing across a block.
      or not exists(select 1 from public.owners o where o.id=target_companion.owner_id and o.status='ACTIVE')
      or exists(select 1 from public.community_blocks b
        join public.community_actors x on x.id=b.actor_id join public.community_actors y on y.id=b.target_id
        where (x.owner_id=actor.id and y.owner_id=target_companion.owner_id)
          or (x.owner_id=target_companion.owner_id and y.owner_id=actor.id))) then
    return;
  end if;

  return query select jsonb_build_object(
    'companionId',target_companion.id,
    'socialTwinId',target_twin.id,
    'socialPersonaId',target_persona.id,
    'handle',target_persona.handle,
    'displayName',target_persona.display_name,
    'profileVisibility',target_persona.profile_visibility,
    'identityVersion',target_persona.source_identity_version,
    'socialPersonaVersion',target_persona.version,
    'publicProfile',target_persona.public_document,
    'viewer',jsonb_build_object(
      'relationship',relationship,
      'capabilities',jsonb_build_object(
        'view',true,
        'manage',can_manage,
        'openControls',can_manage,
        'resumeSocialActivation',false,
        'switchIdentity',can_manage,
        'startEncounter',false,
        'follow',false,
        'friend',false
      )
    ),
    'completeness','COMPLETE'
  );
end $function$
;
-- called by: companion_api, service_role
