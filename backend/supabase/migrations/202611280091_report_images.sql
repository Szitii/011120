begin;

-- The images of a reported post, for the operators (#137).
--
-- 1. Evidence. When a post is reported, its images are held for the report: for 90 days from the
--    report, the author cannot delete the files (even after deleting the post), so the operators
--    can still look at what was reported. After 90 days the hold ends by itself and its row is
--    cleared the next time a report comes in. Chat images (#123) never come into this.
-- 2. Looking. No server holds a Storage key, and the operators get no read access to the bucket.
--    The console signs in to Supabase as a reviewer account: a sign-in that is nobody's account in
--    the app. Opening a reported image gives that sign-in 10 minutes to read the held files of that
--    one report, and the console passes the picture on to the operator's browser. Who opened what,
--    and when, stays in media_review_grants.
-- 3. Taking one image down. companion_admin.report_image_set hides one image of the reported post
--    from everyone but its author (post_media.review_status REMOVED), or shows it again; the rest of
--    the post stays. Both are in the console's log with the operator and the reason.

create table companion_private.report_media (
  report_id uuid not null references companion_private.community_reports(id) on delete cascade,
  object_name text not null,
  position smallint not null,
  held_until timestamptz not null,
  primary key (report_id, position)
);
create index report_media_held on companion_private.report_media(object_name, held_until);
alter table companion_private.report_media enable row level security;
alter table companion_private.report_media force row level security;
revoke all on companion_private.report_media from public, anon, authenticated;

create table companion_private.media_review_grants (
  object_name text not null,
  viewer uuid not null,
  report_id uuid not null,
  granted_by text not null default session_user,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (object_name, viewer, created_at)
);
create index media_review_grants_open on companion_private.media_review_grants(object_name, viewer, expires_at);
alter table companion_private.media_review_grants enable row level security;
alter table companion_private.media_review_grants force row level security;
revoke all on companion_private.media_review_grants from public, anon, authenticated;

-- A new report on a post holds the post's images (shown or not) for 90 days.
create function companion_private.report_media_hold()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.report_media where held_until < now();
  if new.target_type = 'POST' then
    insert into companion_private.report_media(report_id, object_name, position, held_until)
      select new.id, m.object_name, m.position, new.created_at + interval '90 days'
      from companion_private.post_media m where m.post_id = new.target_id;
  end if;
  return null;
end $$;
create trigger community_reports_media_hold after insert on companion_private.community_reports
  for each row execute function companion_private.report_media_hold();

-- As in 0061, and not while a report holds the file.
create or replace function public.media_can_delete(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select public.media_own(p_name) and not exists(
    select 1 from companion_private.post_media m join public.community_posts p on p.id = m.post_id
    where m.object_name = p_name and (p.deleted_at is null or p.body = companion_private.admin_removed_text()))
  and not exists(select 1 from companion_private.report_media h where h.object_name = p_name and h.held_until > now())
$$;

-- What the reviewer sign-in may read: a file opened for it in the last 10 minutes.
create function public.media_review_can_read(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from companion_private.media_review_grants g
    where g.object_name = p_name and g.viewer = (select auth.uid()) and g.expires_at > now())
$$;
-- As in 0086, or a file opened to the reviewer.
alter policy media_read on storage.objects
  using (bucket_id = 'media' and (public.media_can_read(name)
    or (owner_id::text = (select auth.uid())::text and (public.media_is_avatar(name) or public.media_is_chat(name)))
    or public.media_review_can_read(name)));

-- The held images of a report, in the post's order: [{position, path, status, heldUntil}].
create function companion_private.report_media_json(p_report uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('position', h.position, 'path', h.object_name,
      'status', coalesce(m.review_status, 'GONE'), 'heldUntil', h.held_until) order by h.position), '[]')
  from companion_private.report_media h left join companion_private.post_media m on m.object_name = h.object_name
  where h.report_id = p_report and h.held_until > now()
$$;

-- Opens one held image of a report to the reviewer sign-in for 10 minutes and answers its path.
-- The reviewer must be a sign-in that is no Owner's, so no app account can be given someone's image.
create function companion_admin.report_image_open(p_report uuid, p_position integer, p_viewer uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_path text;
begin
  if p_viewer is null or not exists(select 1 from auth.users u where u.id = p_viewer)
      or exists(select 1 from public.owners o where o.auth_user_id = p_viewer) then
    raise exception using errcode='22023', message='the image reviewer must be a sign-in that is no account in the app';
  end if;
  select h.object_name into v_path from companion_private.report_media h
    where h.report_id = p_report and h.position = p_position and h.held_until > now();
  if not found then raise exception using errcode='P0001', message='image not found'; end if;
  delete from companion_private.media_review_grants where expires_at < now() - interval '90 days';
  insert into companion_private.media_review_grants(object_name, viewer, report_id, expires_at)
    values (v_path, p_viewer, p_report, now() + interval '10 minutes');
  return jsonb_build_object('path', v_path);
end $$;

-- Hides one held image of a report from everyone but its author (p_visible false), or shows it again.
create function companion_admin.report_image_set(p_report uuid, p_position integer, p_visible boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_path text; v_status text; v_post uuid; v_owner uuid;
begin
  perform companion_private.admin_reason(p_reason);
  if p_visible is null then raise exception using errcode='22023', message='visible must be true or false'; end if;
  select h.object_name, m.review_status, m.post_id, a.owner_id into v_path, v_status, v_post, v_owner
    from companion_private.report_media h
    join companion_private.post_media m on m.object_name = h.object_name
    join public.community_posts p on p.id = m.post_id
    join public.community_actors a on a.id = p.actor_id
    where h.report_id = p_report and h.position = p_position and h.held_until > now()
    for update of m;
  if not found then raise exception using errcode='P0001', message='image not found'; end if;
  if (v_status = 'VISIBLE') = p_visible then raise exception using errcode='55000', message='image already in that state'; end if;
  update companion_private.post_media set review_status = case when p_visible then 'VISIBLE' else 'REMOVED' end where object_name = v_path;
  perform companion_private.admin_note(case when p_visible then 'RESTORE_IMAGE' else 'REMOVE_IMAGE' end, 'IMAGE', v_path,
    v_owner, p_reason, jsonb_build_object('post', v_post, 'report', p_report, 'position', p_position));
  return jsonb_build_object('status', case when p_visible then 'VISIBLE' else 'REMOVED' end);
end $$;

-- As in 0042, plus each report's held images (`media`, see report_media_json).
create or replace function companion_admin.reports(p_status text default 'SUBMITTED')
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'pending', (select count(*) from companion_private.community_reports where status = 'SUBMITTED'),
    'items', coalesce((select jsonb_agg(q.item order by q.n) from (
      select row_number() over (order by case when r.status = 'SUBMITTED' then r.created_at end, r.reviewed_at desc, r.id) as n,
        jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
          'targetType', r.target_type, 'targetId', r.target_id, 'evidence', r.evidence, 'status', r.status,
          'resolution', r.resolution, 'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at,
          'reporter', companion_private.admin_actor_json(r.actor_id),
          'target', companion_private.admin_actor_json(r.target_actor_id),
          -- Whether the reported post or comment can still be seen (null for a reported account).
          'live', case r.target_type
            when 'POST' then exists(select 1 from public.community_posts p where p.id = r.target_id and p.deleted_at is null)
            when 'COMMENT' then exists(select 1 from public.community_comments c where c.id = r.target_id and c.deleted_at is null) end,
          'others', (select count(*) from companion_private.community_reports x where x.target_type = r.target_type
            and x.target_id = r.target_id and x.status = 'SUBMITTED' and x.id <> r.id),
          'media', companion_private.report_media_json(r.id)) as item
      from companion_private.community_reports r where r.status = p_status
      order by 1 limit 100) q), '[]'))
$$;

revoke all on function companion_private.report_media_hold(), public.media_review_can_read(text),
  companion_private.report_media_json(uuid), companion_admin.report_image_open(uuid, integer, uuid),
  companion_admin.report_image_set(uuid, integer, boolean, text) from public, anon, authenticated;
-- The Storage service asks as the signed-in user, so the policy function is theirs to call.
grant execute on function public.media_review_can_read(text) to authenticated;
grant execute on function companion_admin.report_image_open(uuid, integer, uuid),
  companion_admin.report_image_set(uuid, integer, boolean, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202611280091_report_images');

commit;
