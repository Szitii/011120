CREATE OR REPLACE FUNCTION companion_admin.profile_clear(p_actor uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; v_name text; v_neutral constant text := '社区居民'; v_reason text := companion_private.admin_reason(p_reason);
begin
  select * into a from public.community_actors where id = p_actor for update;
  if not found or companion_private.data_hidden(a.owner_id) then raise exception using errcode='P0001', message='community account not found'; end if;
  if a.kind <> 'HUMAN' then raise exception using errcode='55000', message='a Companion has no profile to clear here'; end if;
  select coalesce(a.human_display_name, o.display_name, v_neutral) into v_name from public.owners o where o.id = a.owner_id and o.status <> 'DELETED';
  if v_name is null then raise exception using errcode='55000', message='owner is deleted'; end if;
  if v_name = v_neutral and a.human_bio = '' then raise exception using errcode='55000', message='profile already cleared'; end if;
  update public.community_actors set human_display_name = v_neutral, human_bio = '', human_profile_revision = human_profile_revision + 1 where id = a.id;
  -- Under `body`, like a removed post: the log shows it to nobody once the account is closed, and it goes when that is emptied.
  perform companion_private.admin_note('CLEAR_PROFILE', 'ACTOR', a.id::text, a.owner_id, v_reason,
    jsonb_build_object('body', '名字：' || v_name || case when a.human_bio = '' then '' else E'\n简介：' || a.human_bio end));
  return jsonb_build_object('displayName', v_neutral);
end $function$
;
-- called by: companion_admin, companion_support
