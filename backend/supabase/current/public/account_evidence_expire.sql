CREATE OR REPLACE FUNCTION public.account_evidence_expire()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p companion_private.account_purges%rowtype;
begin
  delete from companion_private.companion_imports where status = 'REVIEWABLE' and not from_before and created_at < now() - interval '7 days';
  delete from companion_private.report_media h where h.held_until < now()
    and exists(select 1 from companion_private.media_trash t where t.object_name = h.object_name);
  for p in select * from companion_private.account_purges where finished_at is not null and evidence_cleared_at is null
    for update skip locked loop
    perform companion_private.purge_evidence(p.owner_id);
    if p.finished_at < now() - interval '90 days' then
      update companion_private.account_purges set evidence_cleared_at = now() where owner_id = p.owner_id;
    end if;
  end loop;
end $function$
;
-- called by: companion_api
