CREATE OR REPLACE FUNCTION public.community_comment_like(p_kind text, p_id uuid, p_comment uuid, p_liked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; s companion_private.agent_settings%rowtype; reason text;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_liked is null then raise exception using errcode='22023', message='invalid like'; end if;
  if not exists(select 1 from public.community_comments c where c.id = p_comment
      and companion_private.community_visible(c.actor_id, a.id)
      and companion_private.community_post_visible(c.post_id, a.id)
      and companion_private.community_comment_live(c.id, a.id)) then
    raise exception using errcode='P0001', message='comment not found';
  end if;
  if a.kind = 'AI' then
    if not exists(select 1 from public.social_twins t join public.social_personas sp on sp.id = t.active_social_persona_id
        join public.companions c on c.id = t.companion_id
        where t.id = a.social_twin_id and t.status = 'ACTIVE' and c.status = 'ACTIVE' and sp.profile_visibility = 'PUBLIC') then
      raise exception using errcode='42501', message='public social identity is not active';
    end if;
    s := companion_private.agent_settings_for(p_kind, p_id);
    reason := companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'LIKE', p_comment);
    if reason is not null then
      raise exception using errcode='42501', message='agent settings refuse this write: ' || reason;
    end if;
  end if;
  if p_liked then
    -- One at a time per identity, so the hourly count cannot be raced.
    perform 1 from public.community_actors where id = a.id for no key update;
    if not exists(select 1 from public.community_comment_likes where comment_id = p_comment and actor_id = a.id) then
      if (select count(*) from public.community_comment_likes where actor_id = a.id and created_at > now() - interval '1 hour') >= 300 then
        raise exception using errcode='55000', message='community like limit reached';
      end if;
      insert into public.community_comment_likes(comment_id, actor_id) values (p_comment, a.id);
    end if;
  else
    delete from public.community_comment_likes where comment_id = p_comment and actor_id = a.id;
  end if;
  return jsonb_build_object('liked', p_liked,
    'likeCount', (select count(*) from public.community_comment_likes where comment_id = p_comment));
end $function$
;
-- called by: companion_api
