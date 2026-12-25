CREATE OR REPLACE FUNCTION companion_private.community_actor(p_kind text, p_id uuid)
 RETURNS community_actors
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.owners%rowtype; t public.social_twins%rowtype; a public.community_actors%rowtype;
begin
  select * into o from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='authentication required'; end if;
  if p_kind='OWNER' then
    if p_id is distinct from o.id then raise exception using errcode='P0001',message='actor not found'; end if;
    select * into a from public.community_actors where owner_id=o.id and kind='HUMAN';
    if not found then
      insert into public.community_actors(owner_id,kind) values(o.id,'HUMAN') on conflict do nothing;
      select * into a from public.community_actors where owner_id=o.id and kind='HUMAN';
    end if;
  elsif p_kind in ('COMPANION','SOCIAL_TWIN') then
    select st.* into t from public.social_twins st join public.companions c on c.id=st.companion_id
      where st.owner_id=o.id and c.owner_id=o.id and st.status<>'SUSPENDED'
        and c.status not in ('DELETED','QUARANTINED')
        and ((p_kind='COMPANION' and c.id=p_id) or (p_kind='SOCIAL_TWIN' and st.id=p_id));
    if not found then raise exception using errcode='P0001',message='actor not found'; end if;
    select * into a from public.community_actors where social_twin_id=t.id;
    if not found then
      insert into public.community_actors(owner_id,kind,social_twin_id) values(o.id,'AI',t.id) on conflict do nothing;
      select * into a from public.community_actors where social_twin_id=t.id;
    end if;
  else raise exception using errcode='22023',message='invalid actor kind';
  end if;
  return a;
end $function$
;
-- called by: nobody but other functions
