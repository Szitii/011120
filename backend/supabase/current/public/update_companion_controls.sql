CREATE OR REPLACE FUNCTION public.update_companion_controls(p_companion_id uuid, p_if_match bigint, p_patch jsonb, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype; controls public.companion_controls%rowtype; existing companion_private.controls_idempotency%rowtype; result jsonb;
  twin_row public.social_twins%rowtype; persona_row public.social_personas%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_if_match is null or p_if_match<1 or p_patch is null or jsonb_typeof(p_patch)<>'object'
    or p_patch='{}'::jsonb or p_idempotency_key_hash!~'^[a-f0-9]{64}$' or p_request_hash!~'^[a-f0-9]{64}$' then
    raise exception using errcode='22023',message='invalid Controls update request';
  end if;
  if exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('socialTwinVisibility','socialAutonomyMode','memorySharingScope','notificationsEnabled')) then
    raise exception using errcode='22023',message='unsupported Controls field';
  end if;
  if p_patch?'socialTwinVisibility' and p_patch->>'socialTwinVisibility' not in ('PRIVATE','FRIENDS','PUBLIC') then
    raise exception using errcode='22023',message='invalid Social Twin visibility';
  end if;
  if p_patch?'socialAutonomyMode' and p_patch->>'socialAutonomyMode' not in ('QUIET','NORMAL','ACTIVE','CUSTOM') then
    raise exception using errcode='22023',message='invalid social autonomy mode';
  end if;
  if p_patch?'memorySharingScope' and p_patch->>'memorySharingScope'<>'PERMISSION_GATED_SOCIAL_ONLY' then
    raise exception using errcode='22023',message='unsupported Memory sharing scope';
  end if;
  if p_patch?'notificationsEnabled' and jsonb_typeof(p_patch->'notificationsEnabled')<>'boolean' then
    raise exception using errcode='22023',message='invalid notification preference';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.controls_idempotency where owner_id=actor.id and idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.companion_id<>p_companion_id or existing.request_hash<>p_request_hash then
      raise exception using errcode='23505',message='Controls idempotency key reused with a different request';
    end if;
    return query select existing.result_payload; return;
  end if;

  perform 1 from public.companions where id=p_companion_id and owner_id=actor.id for no key update; -- fix 2: projection's lock order
  controls:=companion_private.ensure_companion_controls(actor.id,p_companion_id);
  if controls.revision<>p_if_match then raise exception using errcode='23505',message='stale Controls revision'; end if;

  update public.companion_controls set
    social_twin_visibility=case when p_patch?'socialTwinVisibility' then p_patch->>'socialTwinVisibility' else controls.social_twin_visibility end,
    social_autonomy_mode=case when p_patch?'socialAutonomyMode' then p_patch->>'socialAutonomyMode' else controls.social_autonomy_mode end,
    memory_sharing_scope=case when p_patch?'memorySharingScope' then p_patch->>'memorySharingScope' else controls.memory_sharing_scope end,
    notifications_enabled=case when p_patch?'notificationsEnabled' then (p_patch->>'notificationsEnabled')::boolean else controls.notifications_enabled end,
    revision=controls.revision+1,
    updated_at=statement_timestamp()
  where owner_id=actor.id and companion_id=p_companion_id
  returning * into controls;

  if p_patch?'socialAutonomyMode' then
    update public.social_twins set autonomy_mode=controls.social_autonomy_mode,updated_at=statement_timestamp()
    where owner_id=actor.id and companion_id=p_companion_id;
  end if;

  -- fix 2: a visibility change activates a copy of the current persona with that visibility.
  select * into twin_row from public.social_twins where owner_id=actor.id and companion_id=p_companion_id for update;
  if found then
    select * into persona_row from public.social_personas where id=twin_row.active_social_persona_id;
    if persona_row.profile_visibility<>controls.social_twin_visibility then
      persona_row.supersedes_social_persona_id:=persona_row.id;
      persona_row.id:=gen_random_uuid();
      persona_row.version:=(select max(version)+1 from public.social_personas where companion_id=p_companion_id);
      persona_row.profile_visibility:=controls.social_twin_visibility;
      persona_row.approved_by_owner_at:=statement_timestamp();
      persona_row.created_at:=statement_timestamp();
      persona_row.content_hash:=encode(sha256(convert_to(jsonb_build_object(
        'companionId',persona_row.companion_id,'version',persona_row.version,'handle',persona_row.handle,
        'displayName',persona_row.display_name,'publicDocument',persona_row.public_document,
        'profileVisibility',persona_row.profile_visibility,'sourceIdentityVersionId',persona_row.source_identity_version_id,
        'sourceIdentityVersion',persona_row.source_identity_version,'projectionManifest',persona_row.projection_manifest
      )::text,'UTF8')),'hex');
      insert into public.social_personas select (persona_row).*;
      update public.social_twins set active_social_persona_id=persona_row.id,updated_at=statement_timestamp() where id=twin_row.id;
      insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
      values(gen_random_uuid(),actor.id,p_companion_id,'OWNER',actor.id,'SOCIAL_PERSONA_VISIBILITY_CHANGED','SOCIAL_PERSONA',
        persona_row.id,persona_row.content_hash,statement_timestamp());
    end if;
  end if;

  result:=companion_private.controls_payload(controls);
  insert into companion_private.controls_idempotency(owner_id,companion_id,idempotency_key_hash,request_hash,result_revision,result_payload)
  values(actor.id,p_companion_id,p_idempotency_key_hash,p_request_hash,controls.revision,result);
  return query select result;
end $function$
;
-- called by: companion_api, service_role
