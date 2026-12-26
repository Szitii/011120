CREATE OR REPLACE FUNCTION public.shared_skill_report(p_skill uuid, p_reason text, p_details text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_details text := btrim(coalesce(p_details, ''), E' \t\r\n');
begin
  if p_reason is null or p_reason not in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER') or char_length(v_details) > 1000 then
    raise exception using errcode='22023', message='invalid report';
  end if;
  -- One at a time per Owner, so the count below holds; and the skill locked against being taken off
  -- at this moment, so no report is left on a skill that is no longer on the shelf.
  perform pg_advisory_xact_lock(hashtextextended('skill_report:' || o::text, 0));
  perform 1 from companion_private.skills s where s.id = p_skill and s.author_id <> o and companion_private.skill_live(s) for share;
  if not found then raise exception using errcode='P0001', message='skill not found'; end if;
  if exists(select 1 from companion_private.skill_reports where skill_id = p_skill and owner_id = o) then
    return jsonb_build_object('reported', true);
  end if;
  if (select count(*) from public.audit_events where actor_id = o and action = 'SKILL_REPORT'
      and occurred_at > now() - interval '1 day') >= 20 then
    raise exception using errcode='55000', message='report limit reached';
  end if;
  insert into companion_private.skill_reports(skill_id, owner_id, reason, details) values (p_skill, o, p_reason, v_details);
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (o, 'OWNER', o, 'SKILL_REPORT', 'SKILL', p_skill);
  return jsonb_build_object('reported', true);
end $function$
;
-- called by: companion_api
