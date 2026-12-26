CREATE OR REPLACE FUNCTION companion_private.community_comment_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.post_id is not null and not companion_private.community_post_visible(new.post_id, new.actor_id) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
