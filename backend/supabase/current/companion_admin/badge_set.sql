CREATE OR REPLACE FUNCTION companion_admin.badge_set(p_id text, p_title text, p_description text, p_metric text, p_threshold integer, p_position integer, p_enabled boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare old companion_private.badges%rowtype;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  select * into old from companion_private.badges where id = p_id for update;
  if found and (old.metric <> p_metric or old.threshold <> p_threshold)
    and exists(select 1 from companion_private.companion_badges where badge_id = p_id) then
    raise exception using errcode='55000', message='badge already earned';
  end if;
  begin
    insert into companion_private.badges(id, title, description, metric, threshold, position, enabled)
      values (p_id, btrim(p_title), btrim(p_description), p_metric, p_threshold, p_position, p_enabled)
      on conflict (id) do update set title = excluded.title, description = excluded.description, metric = excluded.metric,
        threshold = excluded.threshold, position = excluded.position, enabled = excluded.enabled, updated_at = now();
  exception when check_violation or not_null_violation then
    raise exception using errcode='22023', message='invalid badge';
  end;
  perform companion_private.admin_note('BADGE_SET', 'BADGE', p_id, null, p_reason, jsonb_build_object('title', btrim(p_title),
    'description', btrim(p_description), 'metric', p_metric, 'threshold', p_threshold, 'position', p_position, 'enabled', p_enabled));
end $function$
;
-- called by: companion_admin
