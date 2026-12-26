CREATE OR REPLACE FUNCTION companion_private.companion_comment_likes_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from public.community_comment_likes k using public.community_actors a, public.social_twins t
    where k.actor_id = a.id and a.social_twin_id = t.id and t.companion_id = new.id;
  return null;
end $function$
;
-- called by: nobody but other functions
