CREATE OR REPLACE FUNCTION public.local_agent_setting(p_key uuid, p_reply uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_REPLY');
  return (select jsonb_build_object('persona', i.identity_document, 'before', (select string_agg(h.body, E'\n' order by h.shown_at, h.id)
      from (select x.* from companion_private.chat_messages x where x.chat_id = m.chat_id and x.status = 'SENT' and x.body is not null
        order by x.shown_at desc, x.id desc limit 30) h))
    from companion_private.chat_messages m
    join public.companions x on x.id = k.companion_id
    left join public.companion_identities i on i.id = x.current_identity_version_id
    where m.id = p_reply and m.local_agent_key = k.id);
end $function$
;
-- called by: companion_api
