CREATE OR REPLACE FUNCTION companion_private.purge_evidence(p_owner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actors uuid[] := array(select id from public.community_actors where owner_id = p_owner);
  v_until timestamptz := now() - interval '90 days'; v_gone constant text := '（账号已注销，原文已删除）';
begin
  update companion_private.community_reports set evidence = jsonb_build_object('body', v_gone), details = ''
    where target_actor_id = any(v_actors) and created_at < v_until and evidence is distinct from jsonb_build_object('body', v_gone);
  update companion_private.community_reports set details = ''
    where actor_id = any(v_actors) and created_at < v_until and details <> '';
  update companion_private.dm_reports set message = jsonb_build_object('body', v_gone, 'share', null, 'sentAt', message->'sentAt'), details = ''
    where (reported_id = any(v_actors) or reporter_id = any(v_actors)) and created_at < v_until and message->>'body' is distinct from v_gone;
  delete from companion_private.chat_reports where owner_id = p_owner and created_at < v_until;
  update companion_private.admin_log set detail = detail - '{body,title,summary,from,to}'::text[]
    where owner_id = p_owner and detail ?| '{body,title,summary,from,to}'
      and (action not in ('REMOVE_POST', 'REMOVE_COMMENT') or created_at < v_until);
end $function$
;
-- called by: nobody but other functions
