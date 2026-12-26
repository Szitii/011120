CREATE OR REPLACE FUNCTION companion_private.support_of(p_owner uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f uuid;
begin
  select id into f from companion_private.feedback where owner_id = p_owner;
  if found then return f; end if;
  insert into companion_private.feedback(owner_id, status, owner_read_at)
    select o.id, 'CLOSED', o.created_at from public.owners o where o.id = p_owner
    on conflict (owner_id) do nothing returning id into f;
  if f is null then select id into f from companion_private.feedback where owner_id = p_owner; end if;
  if f is null then raise exception using errcode='P0001', message='owner not found'; end if;
  return f;
end $function$
;
-- called by: nobody but other functions
