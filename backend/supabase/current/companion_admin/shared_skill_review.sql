CREATE OR REPLACE FUNCTION companion_admin.shared_skill_review(p_id uuid, p_decision text, p_reason text, p_seen timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.skills%rowtype; v_reason text := companion_private.admin_reason(p_reason); v_used bigint; v_closed jsonb := '[]';
begin
  if p_decision is null or p_decision not in ('APPROVE', 'REJECT', 'REMOVE', 'KEEP') or (p_decision = 'KEEP' and p_seen is null) then
    raise exception using errcode='22023', message='invalid decision';
  end if;
  select * into s from companion_private.skills where id = p_id and author_id is not null for update;
  if not found then raise exception using errcode='P0001', message='skill not found'; end if;
  select count(*) into v_used from companion_private.companion_skills where skill_id = p_id;
  if p_decision = 'APPROVE' and s.status <> 'APPROVED' then
    update companion_private.skills set status = 'APPROVED', review_note = null, reviewed_at = now() where id = p_id;
  elsif p_decision = 'REJECT' and s.status = 'PENDING' then
    update companion_private.skills set status = 'REJECTED', review_note = v_reason, reviewed_at = now() where id = p_id;
  elsif p_decision in ('REMOVE', 'KEEP') and s.status = 'APPROVED' then
    with gone as (delete from companion_private.skill_reports r
        where r.skill_id = p_id and (p_decision = 'REMOVE' or r.created_at <= p_seen) returning r.reason, r.details, r.created_at)
      select coalesce(jsonb_agg(jsonb_build_object('reason', g.reason, 'details', g.details) order by g.created_at), '[]') into v_closed from gone g;
    if p_decision = 'REMOVE' then
      update companion_private.skills set status = 'REMOVED', review_note = v_reason, reviewed_at = now() where id = p_id;
      delete from companion_private.companion_skills where skill_id = p_id;
    elsif jsonb_array_length(v_closed) = 0 then
      raise exception using errcode='55000', message='skill is not in that state';
    end if;
  else
    raise exception using errcode='55000', message='skill is not in that state';
  end if;
  perform companion_private.admin_note('SHARED_SKILL_' || p_decision, 'SKILL', p_id::text, s.author_id, p_reason,
    jsonb_build_object('title', s.title, 'summary', s.summary, 'body', s.body, 'before', s.status, 'usedBy', v_used, 'closed', v_closed));
end $function$
;
-- called by: companion_admin
