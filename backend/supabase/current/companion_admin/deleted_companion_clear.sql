CREATE OR REPLACE FUNCTION companion_admin.deleted_companion_clear(p_companion uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.companions%rowtype; v_faces text[];
begin
  perform companion_private.data_need('CLEAR');
  -- The Owner first, as account_purge_step does.
  perform 1 from public.owners where id = (select owner_id from public.companions where id = p_companion) for update;
  select * into c from public.companions where id = p_companion and status = 'DELETED' for update;
  if not found then raise exception using errcode='P0001', message='deleted companion not found'; end if;
  if not companion_private.companion_left(c) then raise exception using errcode='55000', message='nothing left to delete'; end if;
  v_faces := array(select companion_private.companion_faces(c.id));
  -- updated_at stays: it is the day the Companion was deleted.
  update public.companions set avatar = null where id = c.id and avatar is not null;
  update public.companion_identities set identity_document = '{}' where companion_id = c.id and identity_document <> '{}';
  update public.social_personas set public_document = '{}' where companion_id = c.id and public_document <> '{}';
  perform companion_private.import_forget(i.id) from companion_private.companion_imports i where i.companion_id = c.id;
  insert into companion_private.media_trash(object_name) select f.name from storage.objects f
    where f.bucket_id = 'media' and f.name = any(v_faces) and public.media_avatar_unused(f.name) on conflict do nothing;
  perform companion_private.admin_note('CLEAR_DELETED_COMPANION', 'COMPANION', c.id::text, c.owner_id, p_reason);
end $function$
;
-- called by: companion_admin, companion_support
