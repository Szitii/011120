CREATE OR REPLACE FUNCTION public.community_get_human_profile(p_kind text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.community_actors%rowtype;
begin
  actor := companion_private.community_actor(p_kind, p_actor);
  if actor.kind <> 'HUMAN' then
    raise exception using errcode='42501', message='human profile requires the human actor';
  end if;
  return jsonb_build_object(
    'displayName', coalesce(actor.human_display_name,
      (select display_name from public.owners where id = actor.owner_id), '社区居民'),
    'bio', actor.human_bio,
    'revision', actor.human_profile_revision
  );
end $function$
;
-- called by: companion_api
