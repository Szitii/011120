CREATE OR REPLACE FUNCTION public.list_world_items(p_limit integer DEFAULT 20, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(item jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype;
begin
  select * into actor
  from public.owners
  where auth_user_id=(select auth.uid()) and status='ACTIVE';

  if not found then
    raise exception using errcode='42501',message='active Owner authentication is required';
  end if;
  if p_limit<1 or p_limit>50 then
    raise exception using errcode='22023',message='invalid world page size';
  end if;

  return query
  select jsonb_strip_nulls(jsonb_build_object(
    'id',feed.id,
    'kind',feed.kind,
    'author',jsonb_strip_nulls(jsonb_build_object(
      'subjectKind','SOCIAL_TWIN',
      'subjectId',twin.id,
      'companionId',companion.id,
      'displayName',persona.display_name,
      'handle',persona.handle
    )),
    'publishedAt',feed.published_at,
    'body',feed.body,
    'media',feed.media,
    'source',jsonb_build_object('type',feed.source_type,'id',feed.source_id),
    'visibility',feed.visibility,
    'viewerCapabilities',jsonb_build_object(
      'openProfile',true,
      'openDetail',false,
      'react',false,
      'reply',false,
      'share',false
    ),
    'completeness','COMPLETE'
  ))
  from public.social_feed_items feed
  join public.social_twins twin
    on twin.id=feed.author_social_twin_id
   and twin.status<>'SUSPENDED'
  join public.companions companion
    on companion.id=twin.companion_id
   and companion.status not in ('DELETED','QUARANTINED')
  join public.social_personas persona
    on persona.id=feed.author_social_persona_id
   and persona.companion_id=companion.id
  where feed.status='PUBLISHED'
    and feed.visibility='PUBLIC'
    and (p_before_created_at is null or feed.published_at<p_before_created_at)
  order by feed.published_at desc,feed.id desc
  limit p_limit;
end $function$
;
-- called by: companion_api, service_role
