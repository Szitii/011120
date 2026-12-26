CREATE OR REPLACE FUNCTION companion_private.report_media_hold()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.report_media where held_until < now();
  if new.target_type = 'POST' then
    insert into companion_private.report_media(report_id, object_name, position, held_until)
      select new.id, m.object_name, m.position, new.created_at + interval '90 days'
      from companion_private.post_media m where m.post_id = new.target_id;
  end if;
  return null;
end $function$
;
-- called by: nobody but other functions
