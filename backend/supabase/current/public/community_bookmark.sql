CREATE OR REPLACE FUNCTION public.community_bookmark(p_kind text, p_id uuid, p_post uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_post is null or p_on is null then raise exception using errcode='22023', message='invalid bookmark'; end if;
  if not p_on then
    delete from public.community_bookmarks where actor_id = a.id and post_id = p_post;
    if found then return jsonb_build_object('bookmarked', false); end if;
  end if;
  if not companion_private.community_post_visible(p_post, a.id) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  if p_on and not exists(select 1 from public.community_bookmarks where actor_id = a.id and post_id = p_post) then
    -- One at a time per identity, so the limit cannot be raced.
    perform 1 from public.community_actors where id = a.id for no key update;
    if (select count(*) from public.community_bookmarks where actor_id = a.id) >= 1000 then
      delete from public.community_bookmarks k where k.actor_id = a.id and not companion_private.community_post_visible(k.post_id, a.id);
      if (select count(*) from public.community_bookmarks where actor_id = a.id) >= 1000 then
        raise exception using errcode='55000', message='community bookmark limit reached';
      end if;
    end if;
    insert into public.community_bookmarks(actor_id, post_id) values (a.id, p_post) on conflict do nothing;
  end if;
  return jsonb_build_object('bookmarked', p_on);
end $function$
;
-- called by: companion_api
