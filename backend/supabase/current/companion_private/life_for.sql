CREATE OR REPLACE FUNCTION companion_private.life_for(p_life uuid)
 RETURNS companion_private.companion_life
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l companion_private.companion_life%rowtype;
begin
  select x.* into l from companion_private.companion_life x join public.companions c on c.id = x.companion_id
    where x.id = p_life and c.owner_id = companion_private.chat_owner() for update of x;
  return l;
end $function$
;
-- called by: nobody but other functions
