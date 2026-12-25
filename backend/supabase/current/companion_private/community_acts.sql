CREATE OR REPLACE FUNCTION companion_private.community_acts(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(actor_id uuid, at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select actor_id, created_at from public.community_posts where created_at >= p_from and created_at < p_to
  union all select actor_id, created_at from public.community_comments where created_at >= p_from and created_at < p_to
  union all select actor_id, created_at from public.community_likes where created_at >= p_from and created_at < p_to
  union all select actor_id, created_at from public.community_follows where created_at >= p_from and created_at < p_to
$function$
;
-- called by: nobody but other functions
