CREATE OR REPLACE FUNCTION companion_admin.report_resolve(p_report uuid, p_resolution text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.community_reports%rowtype; a public.community_actors%rowtype; closed uuid[];
  v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_resolution is null or p_resolution not in ('NONE', 'REMOVED', 'TWIN_SUSPENDED', 'OWNER_SUSPENDED') then
    raise exception using errcode='22023', message='invalid resolution';
  end if;
  select * into r from companion_private.community_reports where id = p_report;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  -- Lock every open report about the same thing in one order, then look again.
  perform 1 from companion_private.community_reports
    where target_type = r.target_type and target_id = r.target_id and status = 'SUBMITTED' order by id for update;
  select * into r from companion_private.community_reports where id = p_report;
  if r.status <> 'SUBMITTED' then
    raise exception using errcode='55000', message='report already reviewed by ' || r.reviewed_by;
  end if;
  select * into a from public.community_actors where id = r.target_actor_id;
  if p_resolution = 'REMOVED' then
    if r.target_type = 'ACTOR' then raise exception using errcode='22023', message='a reported account has no content to remove'; end if;
    -- Already removed by an administrator (outside this report): only the report is closed.
    if not exists(
      select 1 from public.community_posts p where r.target_type = 'POST' and p.id = r.target_id
        and p.deleted_at is not null and p.body = companion_private.admin_removed_text()
      union all
      select 1 from public.community_comments c where r.target_type = 'COMMENT' and c.id = r.target_id
        and c.deleted_at is not null and c.body = companion_private.admin_removed_text()) then
      perform companion_admin.content_remove(r.target_type, r.target_id, p_reason);
    end if;
  elsif p_resolution = 'TWIN_SUSPENDED' then
    if a.social_twin_id is null then raise exception using errcode='22023', message='the reported account is a person, not a Companion'; end if;
    if (select status from public.social_twins where id = a.social_twin_id) <> 'SUSPENDED' then
      perform companion_admin.twin_suspend(a.social_twin_id, true, p_reason);
    end if;
  elsif p_resolution = 'OWNER_SUSPENDED' then
    if (select status from public.owners where id = a.owner_id) = 'ACTIVE' then
      perform companion_admin.owner_suspend(a.owner_id, true, p_reason);
    end if;
  end if;
  with done as (
    update companion_private.community_reports
      set status = 'REVIEWED', resolution = p_resolution, review_note = v_reason, reviewed_by = session_user, reviewed_at = now()
      where target_type = r.target_type and target_id = r.target_id and status = 'SUBMITTED' returning id)
  select array_agg(id) into closed from done;
  perform companion_private.admin_note('RESOLVE_REPORT', 'REPORT', r.id::text, a.owner_id, p_reason,
    jsonb_build_object('resolution', p_resolution, 'reports', to_jsonb(closed)));
  return jsonb_build_object('closed', cardinality(closed));
end $function$
;
-- called by: companion_admin, companion_support
