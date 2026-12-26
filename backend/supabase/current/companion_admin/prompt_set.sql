CREATE OR REPLACE FUNCTION companion_admin.prompt_set(p_key text, p_body text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before text;
begin
  select body into v_before from companion_private.prompt_texts where key = p_key for update;
  if p_body is null then
    if v_before is null then raise exception using errcode='55000', message='already the built-in wording'; end if;
    delete from companion_private.prompt_texts where key = p_key;
  else
    insert into companion_private.prompt_texts as t (key, body) values (p_key, p_body)
      on conflict (key) do update set body = excluded.body, updated_at = now();
  end if;
  perform companion_private.admin_note('PROMPT_SET', 'PROMPT', p_key, null, p_reason,
    jsonb_build_object('before', v_before, 'body', p_body));
end $function$
;
-- called by: companion_admin
