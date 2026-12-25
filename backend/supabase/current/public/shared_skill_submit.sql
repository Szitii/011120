CREATE OR REPLACE FUNCTION public.shared_skill_submit(p_companion uuid, p_skill uuid, p_summary text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
  v_summary text := btrim(p_summary); k companion_private.own_skills%rowtype; s companion_private.skills%rowtype;
begin
  if v_summary is null or v_summary !~ '\S' or char_length(v_summary) > 100 or v_summary ~ '[[:cntrl:]]' then
    raise exception using errcode='22023', message='invalid skill';
  end if;
  select * into k from companion_private.own_skills where id = p_skill and companion_id = c;
  if not found then raise exception using errcode='P0001', message='skill not found'; end if;
  -- One at a time per Owner, so the counts below hold.
  perform pg_advisory_xact_lock(hashtextextended('skill_share:' || o::text, 0));
  select * into s from companion_private.skills
    where author_id = o and title = k.title and body = k.body and status in ('PENDING', 'APPROVED') limit 1;
  if found then return companion_private.shared_skill_mine_json(s); end if;
  if (select count(*) from companion_private.skills where author_id = o and status = 'PENDING') >= 3
    or (select count(*) from companion_private.skills where author_id = o and status in ('PENDING', 'APPROVED')) >= 20
    or (select count(*) from public.audit_events where actor_id = o and action = 'SKILL_SHARE'
      and occurred_at > now() - interval '1 day') >= 5 then
    raise exception using errcode='55000', message='shared skill limit reached';
  end if;
  insert into companion_private.skills(title, summary, body, author_id, status) values (k.title, v_summary, k.body, o, 'PENDING') returning * into s;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'SKILL_SHARE', 'SKILL', s.id);
  return companion_private.shared_skill_mine_json(s);
end $function$
;
-- called by: companion_api
