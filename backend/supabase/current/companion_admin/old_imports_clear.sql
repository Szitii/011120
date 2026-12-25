CREATE OR REPLACE FUNCTION companion_admin.old_imports_clear(p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_old uuid[]; n integer;
begin
  perform companion_private.data_need('CLEAR');
  v_old := array(select i.id from companion_private.companion_imports i where companion_private.import_old(i) for update);
  n := coalesce(array_length(v_old, 1), 0);
  if n = 0 then raise exception using errcode='55000', message='nothing left to delete'; end if;
  delete from companion_private.companion_imports where id = any(v_old) and status = 'REVIEWABLE';
  perform companion_private.import_forget(id) from unnest(v_old) id;
  perform companion_private.admin_note('CLEAR_OLD_IMPORTS', 'IMPORTS', 'from_before', null, p_reason, jsonb_build_object('imports', n));
  return n;
end $function$
;
-- called by: companion_admin, companion_support
