CREATE OR REPLACE FUNCTION public.get_active_identity_context(p_subject_kind text DEFAULT 'OWNER'::text, p_subject_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  companion public.companions%rowtype;
  twin public.social_twins%rowtype;
  persona public.social_personas%rowtype;
  identity public.companion_identities%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;

  if p_subject_kind='OWNER' then
    if p_subject_id is not null and p_subject_id<>actor.id then
      raise exception using errcode='42501',message='active subject is outside Owner scope';
    end if;
    return query select jsonb_build_object(
      'viewer',jsonb_build_object('ownerId',actor.id),
      'activeSubject',jsonb_build_object(
        'kind','OWNER',
        'id',actor.id,
        'presentation',jsonb_strip_nulls(jsonb_build_object(
          'displayName',coalesce(actor.display_name,'Owner'),
          'avatar',actor.avatar_url
        ))
      ),
      'relationship','SELF','viewMode','OWNER',
      'capabilities',jsonb_build_object(
        'readWorld',true,'readProfile',true,'readEncounter',true,'readLifeEvents',true,
        'bringCompanion',true,'updateControls',true
      )
    );
    return;
  end if;

  if p_subject_id is null then
    raise exception using errcode='22023',message='active subject id is required';
  end if;

  if p_subject_kind='COMPANION' then
    select * into companion from public.companions
    where id=p_subject_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED');
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;

    select * into identity from public.companion_identities
    where id=companion.current_identity_version_id and companion_id=companion.id;
    select * into twin from public.social_twins
    where companion_id=companion.id and owner_id=actor.id;
    if twin.id is not null then
      select * into persona from public.social_personas where id=twin.active_social_persona_id;
    end if;

    return query select jsonb_build_object(
      'viewer',jsonb_build_object('ownerId',actor.id),
      'activeSubject',jsonb_strip_nulls(jsonb_build_object(
        'kind','COMPANION',
        'id',companion.id,
        'identityVersion',identity.version,
        'socialPersonaVersion',persona.version,
        'presentation',jsonb_strip_nulls(jsonb_build_object(
          'displayName',coalesce(persona.display_name,identity.display_name,'Companion'),
          'avatar',case
            when jsonb_typeof(persona.public_document->'avatar')='string'
              then persona.public_document->>'avatar'
            else null
          end
        ))
      )),
      'relationship','OWNER_OF','viewMode','COMPANION',
      'capabilities',jsonb_build_object(
        'readWorld',true,'readProfile',true,'readEncounter',true,'readLifeEvents',true,
        'bringCompanion',true,'updateControls',true
      )
    );
    return;
  end if;

  if p_subject_kind='SOCIAL_TWIN' then
    select * into twin from public.social_twins
    where id=p_subject_id and owner_id=actor.id and status<>'SUSPENDED';
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;

    select * into companion from public.companions where id=twin.companion_id and owner_id=actor.id;
    select * into identity from public.companion_identities where id=companion.current_identity_version_id and companion_id=companion.id;
    select * into persona from public.social_personas where id=twin.active_social_persona_id;

    return query select jsonb_build_object(
      'viewer',jsonb_build_object('ownerId',actor.id),
      'activeSubject',jsonb_build_object(
        'kind','SOCIAL_TWIN','id',twin.id,
        'identityVersion',identity.version,'socialPersonaVersion',persona.version,
        'presentation',jsonb_strip_nulls(jsonb_build_object(
          'displayName',coalesce(persona.display_name,identity.display_name,'Companion'),
          'avatar',case
            when jsonb_typeof(persona.public_document->'avatar')='string'
              then persona.public_document->>'avatar'
            else null
          end
        ))
      ),
      'relationship','OWNER_OF','viewMode','COMPANION',
      'capabilities',jsonb_build_object(
        'readWorld',true,'readProfile',true,'readEncounter',true,'readLifeEvents',true,
        'bringCompanion',true,'updateControls',true
      )
    );
    return;
  end if;

  raise exception using errcode='22023',message='invalid active subject kind';
end $function$
;
-- called by: companion_api, service_role
