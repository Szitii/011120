CREATE OR REPLACE FUNCTION public.dm_answer(p_conversation uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype;
begin
  if p_accept is null then raise exception using errcode='22023', message='invalid answer'; end if;
  c := companion_private.dm_mine(p_conversation, me);
  if (c.state <> 'OPEN' and c.started_by = me) or (c.state = 'OPEN' and not p_accept) then
    raise exception using errcode='55000', message='not a request to answer';
  end if;
  if p_accept and c.state <> 'OPEN'
      and companion_private.dm_minor_blocked(me, case when c.actor_low = me then c.actor_high else c.actor_low end) then
    raise exception using errcode='55000', message=case when companion_private.owner_minor(companion_private.chat_owner()) then 'dm minor protected' else 'dm unavailable' end;
  end if;
  update companion_private.dm_conversations set state = case when p_accept then 'OPEN' else 'DECLINED' end
    where id = c.id returning * into c;
  return companion_private.dm_conversation_json(c, me);
end $function$
;
-- called by: companion_api
