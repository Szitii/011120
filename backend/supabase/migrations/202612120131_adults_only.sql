begin;

-- Adults only, checked by the server (#206). The app asks for the birth date when an account is made
-- and lets nobody under 18 through; a sign-up that goes around the app was asked nothing. With the
-- operators' switch ADULTS_ONLY on:
--   - an Owner who has given no birth date may only give it, write to the team and close the account:
--     everything else answers 403 BIRTH_DATE_REQUIRED;
--   - a birth date that makes the Owner under 18 is refused (403 UNDERAGE) and not kept;
--   - an Owner whose birth date on file makes them under 18 is refused the same way until the day
--     they turn 18 (a wrong date is corrected by the operators, as before).
-- The switch starts off, because the app has to show these refusals first. Off, nothing changes: the
-- birth date stays optional, and someone under 18 is protected in 私信 only.

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE', 'USER_DMS',
    'COMPANION_FOLLOW_UP', 'COMPANION_LIFE', 'ADULTS_ONLY'));
insert into companion_private.feature_switches(key, enabled) values ('ADULTS_ONLY', false);

-- Why the signed-in Owner is not let in, if they are not: asked by the API server with every request.
create function public.owner_age_gate()
returns text language sql security definer set search_path = '' as $$
  select case when not companion_private.feature_on('ADULTS_ONLY') then null
    when b.owner_id is null then 'BIRTH_DATE_REQUIRED'
    when companion_private.owner_minor(o.id) then 'UNDERAGE' end
  from public.owners o left join companion_private.owner_birth_dates b on b.owner_id = o.id
  where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE'
$$;
revoke all on function public.owner_age_gate() from public, anon, authenticated;
grant execute on function public.owner_age_gate() to companion_api;

CREATE OR REPLACE FUNCTION public.owner_birth_date_set(p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_old date;
begin
  if not companion_private.birth_date_valid(p_date) then raise exception using errcode='22023', message='invalid birth date'; end if;
  if companion_private.feature_on('ADULTS_ONLY')
    and extract(year from age((now() at time zone 'Asia/Shanghai')::date, p_date)) < 18 then
    raise exception using errcode='55000', message='underage';
  end if;
  perform 1 from public.owners where id = o for no key update;
  select birth_date into v_old from companion_private.owner_birth_dates where owner_id = o;
  if v_old is null then
    insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values (o, p_date, 'OWNER');
  elsif v_old <> p_date then
    raise exception using errcode='55000', message='birth date set';
  end if;
  return companion_private.owner_birth_date_json(o);
end $function$;

insert into companion_private.schema_migrations(name) values ('202612120131_adults_only');
commit;
