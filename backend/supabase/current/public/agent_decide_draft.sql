CREATE OR REPLACE FUNCTION public.agent_decide_draft(p_kind text, p_id uuid, p_draft uuid, p_publish boolean, p_body text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.agent_settings%rowtype; d companion_private.agent_drafts%rowtype; item jsonb;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  s := companion_private.agent_lock(s, (select p.actor_id from companion_private.agent_drafts x
    join public.community_posts p on p.id = x.post_id where x.id = p_draft and x.actor_id = s.actor_id));
  select * into d from companion_private.agent_drafts where id = p_draft and actor_id = s.actor_id and status = 'PENDING';
  if not found then raise exception using errcode='P0001', message='draft not found'; end if;
  if p_publish is null or (p_body is not null and (not p_publish or btrim(p_body) !~ '\S')) then
    raise exception using errcode='22023', message='publish or discard';
  end if;
  if not p_publish then
    update companion_private.agent_drafts set status = 'DISCARDED' where id = d.id;
    return jsonb_build_object('discarded', true);
  end if;
  if p_body is not null then
    update companion_private.agent_drafts set edited_body = nullif(btrim(p_body), body) where id = d.id returning * into d;
  end if;
  item := companion_private.community_write(p_kind, p_id, case when d.post_id is null then 'POST' else 'COMMENT' end,
    d.post_id, coalesce(d.edited_body, d.body), d.key_hash, d.key_hash);
  if not d.by_hand then
    item := companion_private.community_mark_ai(s.actor_id, case when d.post_id is null then 'POST' else 'COMMENT' end, item);
  end if;
  update companion_private.agent_drafts set status = 'PUBLISHED' where id = d.id;
  return jsonb_build_object('published', item);
end $function$
;
-- called by: companion_api
