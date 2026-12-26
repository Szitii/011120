CREATE OR REPLACE FUNCTION public.memory_auto_save(p_companion uuid, p_claim uuid, p_notes jsonb, p_follow_ups jsonb DEFAULT NULL::jsonb, p_summary text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a companion_private.memory_notes%rowtype; note jsonb; v_body text; v_id uuid; v_old smallint; v_importance smallint; v_summary text := btrim(p_summary);
  added integer := 0; replaced integer := 0; asked integer := 0; f jsonb; v_on date; v_today date;
begin
  if jsonb_typeof(p_notes) = 'null' then p_notes := null; end if;
  if p_notes is not null and (jsonb_typeof(p_notes) <> 'array' or jsonb_array_length(p_notes) > 20
      or exists(select 1 from jsonb_array_elements(p_notes) e
        where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'body') is distinct from 'string'
          or (e->>'body') !~ '\S' or char_length(btrim(e->>'body')) > 500
          or (e->>'replaces') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or (e->>'importance') !~ '^[1-3]$')) then
    raise exception using errcode='22023', message='invalid memories';
  end if;
  if p_follow_ups is not null and (jsonb_typeof(p_follow_ups) <> 'array' or jsonb_array_length(p_follow_ups) > 2
      or exists(select 1 from jsonb_array_elements(p_follow_ups) e
        where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'body') <> 'string' or jsonb_typeof(e->'askOn') <> 'string'
          or btrim(e->>'body') = '' or char_length(btrim(e->>'body')) > 100 or (e->>'askOn') !~ '^\d{4}-\d{2}-\d{2}$')) then
    raise exception using errcode='22023', message='invalid follow-ups';
  end if;
  if v_summary is not null and (v_summary !~ '\S' or char_length(v_summary) > 1500) then
    raise exception using errcode='22023', message='invalid summary';
  end if;
  -- The Companion before its notes, the order memory_add takes them in (it counts under this lock).
  perform companion_private.locked_companion(p_companion);
  a := companion_private.memory_notes_for(p_companion);
  if a.claim_id is null or a.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false, 'added', 0, 'replaced', 0, 'followUps', 0, 'summary', false);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), a.compute_tx);
  if p_notes is null then
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('accepted', true, 'added', 0, 'replaced', 0, 'followUps', 0, 'summary', false);
  end if;
  for note in select * from jsonb_array_elements(p_notes) loop
    v_body := btrim(note->>'body');
    v_importance := coalesce((note->>'importance')::smallint, 2);
    v_old := null;
    if note->>'replaces' is not null then
      delete from companion_private.companion_memories
        where id = (note->>'replaces')::uuid and companion_id = p_companion and source = 'AUTO' and body <> v_body
        returning importance into v_old;
      v_importance := greatest(v_importance, v_old);
    end if;
    if exists(select 1 from companion_private.companion_memories where companion_id = p_companion and body = v_body) then
      -- It already says so elsewhere: the outdated memory is gone, and that is all.
      if v_old is not null then replaced := replaced + 1; end if;
      continue;
    end if;
    if (select count(*) from companion_private.companion_memories where companion_id = p_companion) >= 200 then
      select id into v_id from companion_private.companion_memories
        where companion_id = p_companion and source = 'AUTO' and created_at < now() and importance <= v_importance
        order by importance, created_at, id limit 1;
      continue when not found;
      delete from companion_private.companion_memories where id = v_id;
    end if;
    insert into companion_private.companion_memories(companion_id, body, source, importance) values (p_companion, v_body, 'AUTO', v_importance);
    if v_old is not null then replaced := replaced + 1; else added := added + 1; end if;
  end loop;
  v_today := companion_private.owner_today(p_companion);
  delete from companion_private.companion_follow_ups
    where companion_id = p_companion and ask_on <= v_today - companion_private.follow_up_days();
  if companion_private.feature_on('COMPANION_FOLLOW_UP') then
    for f in select * from jsonb_array_elements(coalesce(p_follow_ups, '[]')) loop
      v_on := case when companion_private.valid_date_text(f->>'askOn') then (f->>'askOn')::date end;
      continue when v_on is null or v_on < v_today or v_on > v_today + 60;
      continue when exists(select 1 from companion_private.companion_follow_ups
        where companion_id = p_companion and body = btrim(f->>'body'));
      exit when (select count(*) from companion_private.companion_follow_ups where companion_id = p_companion) >= 10;
      insert into companion_private.companion_follow_ups(companion_id, body, ask_on) values (p_companion, btrim(f->>'body'), v_on);
      asked := asked + 1;
    end loop;
  end if;
  -- None when the chat was deleted while this was written: there is nothing to sum up any more.
  if v_summary is not null then
    insert into companion_private.chat_summaries(chat_id, body, covers_until)
      select c.id, v_summary, a.pending_until from companion_private.chats c
        where c.direct_companion_id = p_companion and exists(select 1 from companion_private.chat_messages h
          where h.chat_id = c.id and h.shown_at = a.pending_until)
        for key share of c
      on conflict (chat_id) do update set body = excluded.body, covers_until = excluded.covers_until, updated_at = now();
    if not found then v_summary := null; end if;
  end if;
  update companion_private.memory_notes set covers_until = pending_until, pending_until = null, claim_id = null, claimed_at = null,
    compute_tx = null, failed_at = null where companion_id = p_companion;
  return jsonb_build_object('accepted', true, 'added', added, 'replaced', replaced, 'followUps', asked, 'summary', v_summary is not null);
end $function$
;
-- called by: companion_api
