CREATE OR REPLACE FUNCTION public.persona_template_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform companion_private.chat_owner(); -- signed-in Owners only
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'summary', t.summary,
      'card', jsonb_build_object('spec', 'chara_card_v2', 'spec_version', '2.0', 'data', jsonb_strip_nulls(jsonb_build_object(
        'name', t.name, 'description', t.description, 'personality', nullif(t.personality, ''), 'mes_example', nullif(t.example, '')))))
      order by t.position, t.title, t.id)
    from companion_private.persona_templates t where t.enabled), '[]'));
end $function$
;
-- called by: companion_api
