CREATE OR REPLACE FUNCTION companion_private.agent_draft_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' and new.status = 'PENDING' then
    insert into public.life_event_inbox(owner_id, companion_id, kind, target_id, title)
    select a.owner_id, t.companion_id, 'AGENT_DRAFT', new.id,
      case when new.post_id is null then '写了一条动态，等你审核' else '写了一条评论，等你审核' end
    from public.community_actors a join public.social_twins t on t.id = a.social_twin_id
    where a.id = new.actor_id;
  elsif tg_op = 'UPDATE' and old.status = 'PENDING' and new.status <> 'PENDING' then
    update public.life_event_inbox set read_at = coalesce(read_at, now()) where kind = 'AGENT_DRAFT' and target_id = new.id;
  end if;
  return null;
end $function$
;
-- called by: nobody but other functions
