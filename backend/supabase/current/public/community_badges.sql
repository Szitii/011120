CREATE OR REPLACE FUNCTION public.community_badges(p_kind text, p_id uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; c uuid;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_target is null or not companion_private.community_visible(p_target, a.id) then
    raise exception using errcode='P0001', message='profile not found';
  end if;
  select t.companion_id into c from public.community_actors x join public.social_twins t on t.id = x.social_twin_id where x.id = p_target;
  if c is null then return jsonb_build_object('public', true, 'items', '[]'::jsonb); end if;
  if not companion_private.badge_shown(c) then return jsonb_build_object('public', false, 'items', '[]'::jsonb); end if;
  perform companion_private.badges_award(c);
  return jsonb_build_object('public', true,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'description', b.description, 'earnedAt', e.earned_at)
      order by b.position, b.id)
      from companion_private.companion_badges e join companion_private.badges b on b.id = e.badge_id where e.companion_id = c), '[]'));
end $function$
;
-- called by: companion_api
