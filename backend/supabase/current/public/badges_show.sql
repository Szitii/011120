CREATE OR REPLACE FUNCTION public.badges_show(p_companion uuid, p_public boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion);
begin
  if p_public is null then raise exception using errcode='22023', message='invalid badge wall'; end if;
  if p_public then delete from companion_private.badge_walls where companion_id = c;
  else insert into companion_private.badge_walls(companion_id, public) values (c, false) on conflict (companion_id) do nothing;
  end if;
  return public.badges_get(c);
end $function$
;
-- called by: companion_api
