begin;

-- Two operators have the same settings page open. One saves; the other, still looking at the old values,
-- saves too, and what the first one changed is gone without a word. So a form of the console says up to
-- where its page had seen the log (every change of a setting writes there, in the same transaction), and a
-- change is refused when somebody changed the same setting after that.
--
-- One lock for all settings: whoever changes one holds it until the change is committed, and whoever reads
-- where the log ends waits for that. A page can therefore not miss a change that has its number in the log
-- already but is not visible yet. Changing settings is rare and takes milliseconds.

-- Where the log ends now. Read it before what the page shows.
create function companion_admin.settings_seen()
returns bigint language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('companion_admin.settings', 0));
  return coalesce((select max(id) from companion_private.admin_log), 0);
end $$;

-- First in the transaction that changes a setting: nobody changed it since p_seen, and nobody will until
-- this transaction ends. The setting is named as the log names it; no p_target_id: any of its type. p_action:
-- only that action counts, for something about an Owner, under whose name much else is logged.
create function companion_admin.setting_begin(p_seen bigint, p_target_type text, p_target_id text default null, p_action text default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_by text;
begin
  if p_seen is null or p_target_type is null then raise exception using errcode='22023', message='invalid setting'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('companion_admin.settings', 0));
  select operator into v_by from companion_private.admin_log
    where target_type = p_target_type and (p_target_id is null or target_id = p_target_id) and id > p_seen
      and (p_action is null or action = p_action)
    order by id desc limit 1;
  if found then raise exception using errcode='55000', message='setting changed by ' || v_by; end if;
end $$;

revoke all on function companion_admin.settings_seen(), companion_admin.setting_begin(bigint, text, text, text) from public, anon, authenticated;
grant execute on function companion_admin.settings_seen(), companion_admin.setting_begin(bigint, text, text, text) to companion_admin, companion_support;

insert into companion_private.schema_migrations(name) values ('202612240146_settings_seen');
commit;
