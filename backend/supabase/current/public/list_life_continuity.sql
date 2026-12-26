CREATE OR REPLACE FUNCTION public.list_life_continuity(p_active_subject_kind text DEFAULT 'OWNER'::text, p_active_subject_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30, p_before_occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(item jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  active_companion public.companions%rowtype;
  active_twin public.social_twins%rowtype;
  scope_companion_id uuid;
begin
  select * into actor
  from public.owners
  where auth_user_id=(select auth.uid()) and status='ACTIVE';

  if not found then
    raise exception using errcode='42501',message='active Owner authentication is required';
  end if;
  if p_active_subject_kind not in ('OWNER','COMPANION','SOCIAL_TWIN') then
    raise exception using errcode='22023',message='invalid Life active subject kind';
  end if;
  if p_active_subject_kind='OWNER' then
    if p_active_subject_id is not null and p_active_subject_id<>actor.id then
      raise exception using errcode='P0001',message='active subject not found';
    end if;
    scope_companion_id:=null;
  elsif p_active_subject_kind='COMPANION' then
    select * into active_companion
    from public.companions
    where id=p_active_subject_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED');
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;
    scope_companion_id:=active_companion.id;
  else
    select * into active_twin
    from public.social_twins
    where id=p_active_subject_id and owner_id=actor.id and status<>'SUSPENDED';
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;
    scope_companion_id:=active_twin.companion_id;
  end if;

  if p_limit<1 or p_limit>50 or ((p_before_occurred_at is null)<>(p_before_id is null)) then
    raise exception using errcode='22023',message='invalid Life continuity page';
  end if;

  return query
  with life_rows as (
    select
      le.id,
      'LIFE_EVENT'::text kind,
      le.title,
      null::text summary,
      le.occurred_at,
      le.companion_id,
      ci.display_name companion_display_name,
      null::uuid counterpart_companion_id,
      null::text counterpart_display_name,
      null::text counterpart_handle,
      inbox.id inbox_item_id,
      inbox.read_at,
      'AVAILABLE'::text status,
      'LIFE_EVENT'::text linked_type,
      le.id linked_id,
      false open_detail
    from public.life_events le
    join public.companions c
      on c.id=le.companion_id and c.owner_id=actor.id
    join public.companion_identities ci
      on ci.id=c.current_identity_version_id and ci.companion_id=c.id
    left join public.life_event_inbox inbox
      on inbox.life_event_id=le.id and inbox.owner_id=actor.id
    where le.owner_id=actor.id
      and (scope_companion_id is null or le.companion_id=scope_companion_id)
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'id',id,
    'kind',kind,
    'title',title,
    'summary',summary,
    'occurredAt',occurred_at,
    'companion',jsonb_build_object(
      'companionId',companion_id,
      'displayName',companion_display_name
    ),
    'counterpart',
      case when counterpart_companion_id is null then null
      else jsonb_strip_nulls(jsonb_build_object(
        'companionId',counterpart_companion_id,
        'displayName',counterpart_display_name,
        'handle',counterpart_handle
      )) end,
    'inboxItemId',inbox_item_id,
    'readAt',read_at,
    'status',status,
    'linkedObject',jsonb_build_object('type',linked_type,'id',linked_id),
    'viewerCapabilities',jsonb_build_object('openDetail',open_detail),
    'completeness','COMPLETE'
  ))
  from life_rows
  where p_before_occurred_at is null
     or (occurred_at,id)<(p_before_occurred_at,p_before_id)
  order by occurred_at desc,id desc
  limit p_limit;
end $function$
;
-- called by: companion_api, service_role
