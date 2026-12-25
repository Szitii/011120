CREATE OR REPLACE FUNCTION companion_private.dm_me()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); me uuid := companion_private.owner_human_actor(o);
begin
  if not companion_private.feature_on('USER_DMS') then raise exception using errcode='55000', message='user dms off'; end if;
  if me is not null then return me; end if;
  insert into public.community_actors(owner_id, kind) values (o, 'HUMAN') on conflict do nothing;
  return companion_private.owner_human_actor(o);
end $function$
;
-- called by: nobody but other functions
