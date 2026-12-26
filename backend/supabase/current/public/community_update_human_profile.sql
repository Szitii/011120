CREATE OR REPLACE FUNCTION public.community_update_human_profile(p_kind text, p_actor uuid, p_name text, p_bio text, p_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.community_actors%rowtype;
  clean_name text := btrim(p_name);
  clean_bio text := btrim(replace(p_bio, E'\r\n', E'\n'));
begin
  actor := companion_private.community_actor(p_kind, p_actor);
  if actor.kind <> 'HUMAN' then
    raise exception using errcode='42501', message='human profile requires the human actor';
  end if;
  if clean_name is null or char_length(clean_name) not between 1 and 80 or clean_name ~ '[[:cntrl:]]'
    or clean_bio is null or char_length(clean_bio) > 500 or translate(clean_bio, E'\n\t', '') ~ '[[:cntrl:]]'
    or p_revision is null or p_revision < 1 then
    raise exception using errcode='22023', message='invalid human profile';
  end if;

  select * into strict actor from public.community_actors where id = actor.id for update;
  -- Resending the same values after a dropped response has no additional effect.
  if actor.human_display_name is not distinct from clean_name and actor.human_bio = clean_bio then
    return jsonb_build_object('displayName', clean_name, 'bio', clean_bio, 'revision', actor.human_profile_revision);
  end if;
  if actor.human_profile_revision <> p_revision then
    raise exception using errcode='23505', message='human profile revision conflict';
  end if;

  update public.community_actors
  set human_display_name = clean_name, human_bio = clean_bio, human_profile_revision = human_profile_revision + 1
  where id = actor.id returning * into actor;

  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
  values(actor.owner_id, 'HUMAN', actor.id, 'COMMUNITY_UPDATE_PROFILE', 'COMMUNITY_ACTOR', actor.id);
  return jsonb_build_object('displayName', clean_name, 'bio', clean_bio, 'revision', actor.human_profile_revision);
end $function$
;
-- called by: companion_api
