CREATE OR REPLACE FUNCTION public.media_trash_claim(p_cleaner uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_names text[];
begin
  if p_cleaner is null or not exists(select 1 from auth.users u where u.id = p_cleaner)
      or exists(select 1 from public.owners o where o.auth_user_id = p_cleaner) then
    raise exception using errcode='22023', message='the media cleaner must be a sign-in that is no account in the app';
  end if;
  with due as (select t.object_name from companion_private.media_trash t
      where not exists(select 1 from companion_private.report_media h where h.object_name = t.object_name and h.held_until > now())
        and (t.opened_until is null or t.opened_until < now())
        and not (public.media_is_avatar(t.object_name) and not public.media_avatar_unused(t.object_name))
        and not (public.media_is_chat(t.object_name) and not public.media_chat_unused(t.object_name))
      order by t.queued_at, t.object_name limit greatest(1, least(p_limit, 500)) for update skip locked),
    opened as (update companion_private.media_trash t set opened_to = p_cleaner, opened_until = now() + interval '10 minutes'
      from due where t.object_name = due.object_name returning t.object_name)
  select array_agg(object_name) into v_names from opened;
  return coalesce(to_jsonb(v_names), '[]');
end $function$
;
-- called by: companion_api
