CREATE OR REPLACE FUNCTION public.memory_auto_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); a companion_private.memory_notes%rowtype;
  s companion_private.chat_settings%rowtype; k companion_private.chat_quota%rowtype; v_chat uuid; v_until timestamptz := now();
  v_ask boolean := companion_private.feature_on('COMPANION_FOLLOW_UP');
begin
  a := companion_private.memory_notes_for(p_companion);
  s := companion_private.chat_settings_for(p_companion);
  if a.claim_id is not null then
    if a.claimed_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('status', case when s.auto_memory = 'OFF' then 'OFF' else 'NOT_DUE' end);
  end if;
  if s.auto_memory = 'OFF' then return jsonb_build_object('status', 'OFF'); end if;
  if a.failed_at > now() - interval '10 minutes' then return jsonb_build_object('status', 'NOT_DUE'); end if;
  select id into v_chat from companion_private.chats where owner_id = o and direct_companion_id = p_companion;
  if companion_private.memory_ready(v_chat, a.covers_until, s.auto_memory) is not true then return jsonb_build_object('status', 'NOT_DUE'); end if;
  select * into k from companion_private.chat_quota;
  -- Read in the order it was said. (20: whose words they are, and the time lines between them.)
  select max(q.shown_at) into v_until from (
    select h.shown_at, row_number() over w as n, sum(char_length(h.body) + 20) over w as size
    from (select y.id, y.body, y.shown_at from companion_private.chat_messages y
      where y.chat_id = v_chat and y.body is not null and y.status = 'SENT'
        and y.shown_at > coalesce(a.covers_until, '-infinity') and y.shown_at <= v_until
      order by y.shown_at, y.id limit 400) h
    window w as (order by h.shown_at, h.id)) q
  where q.n = 1 or q.size <= k.memory_batch_chars;
  update companion_private.memory_notes set claim_id = gen_random_uuid(), claimed_at = now(), pending_until = v_until, compute_tx = null
    where companion_id = p_companion returning * into a;
  return jsonb_build_object('status', 'WRITE', 'claimId', a.claim_id,
    'companion', companion_private.chat_companion_json(p_companion),
    'timeZone', companion_private.chat_owner_context(o, p_companion)->'timeZone',
    'messages', coalesce((select jsonb_agg(jsonb_build_object('companionId', h.companion_id, 'body', h.body, 'action', null,
        'sentAt', h.shown_at) order by h.shown_at, h.id)
      from companion_private.chat_messages h
      where h.chat_id = v_chat and h.body is not null and h.status = 'SENT'
        and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until), '[]'),
    'known', coalesce((select jsonb_agg(companion_private.memory_json(m) order by m.created_at desc, m.id desc)
      from companion_private.companion_memories m where m.companion_id = p_companion), '[]'),
    'summary', (select x.body from companion_private.chat_summaries x where x.chat_id = v_chat),
    'maxNotes', k.memory_notes,
    'canAsk', v_ask,
    'followUps', case when not v_ask then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'askOn', f.ask_on) order by f.ask_on, f.created_at, f.id)
      from companion_private.companion_follow_ups f
      where f.companion_id = p_companion and f.ask_on > companion_private.owner_today(p_companion) - companion_private.follow_up_days()), '[]') end);
end $function$
;
-- called by: companion_api
