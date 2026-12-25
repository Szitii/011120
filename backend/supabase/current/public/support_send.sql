CREATE OR REPLACE FUNCTION public.support_send(p_body text, p_app_version text, p_platform text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.feedback_owner(); v_body text := companion_private.feedback_body(p_body);
  f uuid; m companion_private.feedback_messages%rowtype;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' or (p_platform is not null and p_platform not in ('IOS', 'ANDROID', 'WEB')) then
    raise exception using errcode='22023', message='invalid feedback';
  end if;
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  select * into m from companion_private.feedback_messages where feedback_id = f and key_hash = p_key;
  if not found then
    perform companion_private.feedback_room(o);
    insert into companion_private.feedback_messages(feedback_id, author, body, key_hash) values (f, 'OWNER', v_body, p_key) returning * into m;
    update companion_private.feedback set status = 'OPEN', updated_at = now(), owner_read_at = now(),
      app_version = coalesce(nullif(btrim(p_app_version), ''), app_version), platform = coalesce(p_platform, platform) where id = f;
  elsif m.body <> v_body then raise exception using errcode='23505', message='idempotency conflict';
  end if;
  return jsonb_build_object('id', m.id, 'kind', m.author, 'body', m.body, 'createdAt', m.created_at);
end $function$
;
-- called by: companion_api
