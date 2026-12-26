CREATE OR REPLACE FUNCTION companion_private.community_shut_out(p_author uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $function$
begin
  return (with me as (select a.id, a.owner_id from public.community_actors a where a.id = p_author)
    select array(select w.id from me join public.community_blocks b on b.actor_id = me.id join public.community_actors t on t.id = b.target_id
        join public.community_actors w on w.owner_id = t.owner_id where t.owner_id <> me.owner_id
      union select b.actor_id from me join public.community_actors t on t.owner_id = me.owner_id join public.community_blocks b on b.target_id = t.id
        join public.community_actors w on w.id = b.actor_id where w.owner_id <> me.owner_id));
end $function$
;
-- called by: nobody but other functions
