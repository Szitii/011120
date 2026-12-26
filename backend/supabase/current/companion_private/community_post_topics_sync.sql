CREATE OR REPLACE FUNCTION companion_private.community_post_topics_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' or old.body is distinct from new.body then
    perform companion_private.community_post_topics_set(new.id, new.body);
  end if;
  return null;
end $function$
;
-- called by: nobody but other functions
