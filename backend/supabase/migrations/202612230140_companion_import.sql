begin;

-- 带已有家机入驻 (bringing a companion from elsewhere): the database's part.
--
-- 1. An import review says how much of a text was cut (keptCharacters of totalCharacters on the
--    finding), so the app can tell the Owner. Once it is approved it keeps which parts there were, and
--    none of their text: what the Owner ticked lives in the Companion, where they can change and delete
--    it, and what they left out is nowhere. (One never approved goes after 7 days: 0139.)
--    A card's description, personality and scenario now arrive as one persona text when they are long;
--    approved into a Companion that still has the older separate fields, that text replaces them.
-- 2. The Owner's local agent (0105-0129):
--    a. A turn that nobody takes ends. Its message shows as failed, may be tried again (failure ERROR)
--       and says why (connectionFailure): AGENT_OFFLINE, the turn waited five minutes and the agent has
--       not checked in for two; AGENT_KEY_EXPIRED, the agent's key has run out. This is noticed when the
--       chat is next claimed, that is when the Owner sends or looks: a message nobody looks at still
--       waits for the agent and is answered when it comes back.
--    b. A key that has run out is still the Owner's choice of who answers. Until now the platform's
--       model took over from then on without the Owner having agreed to that; it does not any more. The
--       Owner renews the key (agent_key_rotate), or disconnects the agent, and then the platform
--       answers. A reminder that comes due meanwhile is delivered in plain words, without a model.
--    c. A failed message may be tried again with the renewed key, whose id is another one.
--    d. A claimed turn carries the last 30 messages said before it ('history'), so an agent that was
--       started again knows what was said. The API server screens and shortens them.
-- 3. Words the Owner typed by hand and sent with an agent key are marked OWNER_PROXY and not
--    AI_AUTONOMOUS, directly published or as a draft (agent_handwritten_command).

-- ---------- 1. how much of a text was cut ----------

alter table companion_private.import_findings add column kept_characters integer, add column total_characters integer,
  add constraint import_findings_cut_check check ((kept_characters is null) = (total_characters is null)
    and (kept_characters is null or (kept_characters >= 0 and total_characters > kept_characters)));

-- As in 0022, plus the two numbers.
create or replace function companion_private.import_review_payload(p_import companion_private.companion_imports)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_import.id,
    'status',p_import.status,
    'statusHistory',p_import.status_history,
    'originalSha256',p_import.original_sha256,
    'byteLength',p_import.byte_length,
    'parserVersion',p_import.parser_version,
    'policyVersion',p_import.policy_version,
    'sourceFormat',p_import.source_format,
    'draft',p_import.normalized_draft,
    'findings',coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id',f.finding_key,'type',f.finding_type,'severity',f.severity,
        'sourcePath',f.source_path,'action',f.action,'evidenceHash',f.evidence_hash,
        'safePreview',f.safe_preview,'keptCharacters',f.kept_characters,'totalCharacters',f.total_characters
      )) order by f.created_at,f.id)
      from companion_private.import_findings f where f.import_id=p_import.id
    ),'[]'::jsonb),
    'rejectionCode',p_import.rejection_code,
    'approvedIdentityId',p_import.approved_identity_id
  ))
$$;

-- As in 0050, plus the two numbers.
create or replace function public.create_companion_import(
  p_raw_payload text,
  p_original_sha256 text,
  p_byte_length integer,
  p_parser_version text,
  p_policy_version text,
  p_source_format text,
  p_draft jsonb,
  p_findings jsonb,
  p_idempotency_key_hash text,
  p_request_hash text
) returns table(payload jsonb)
language plpgsql security definer set search_path='' as $$
declare actor public.owners%rowtype; existing companion_private.companion_imports%rowtype; created companion_private.companion_imports%rowtype; f jsonb; new_id uuid:=gen_random_uuid();
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_raw_payload is null or p_byte_length<1 or p_byte_length>262144
    or p_original_sha256!~'^[a-f0-9]{64}$' or p_idempotency_key_hash!~'^[a-f0-9]{64}$'
    or p_request_hash!~'^[a-f0-9]{64}$' or p_source_format not in ('CHARACTER_CARD_JSON_V2','LEGACY_CHARACTER_JSON')
    or p_draft is null or jsonb_typeof(p_draft)<>'object' or p_findings is null or jsonb_typeof(p_findings)<>'array' then
    raise exception using errcode='22023',message='invalid sanitized Companion import';
  end if;
  if octet_length(convert_to(p_raw_payload,'UTF8'))<>p_byte_length
    or encode(sha256(convert_to(p_raw_payload,'UTF8')),'hex')<>p_original_sha256 then
    raise exception using errcode='22023',message='Companion import payload attribution mismatch';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.companion_imports
    where owner_id=actor.id and import_idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.request_hash<>p_request_hash or existing.original_sha256<>p_original_sha256 then
      raise exception using errcode='23505',message='Companion import idempotency key reused with a different request';
    end if;
    return query select companion_private.import_review_payload(existing); return;
  end if;

  insert into companion_private.companion_imports(
    id,owner_id,status,status_history,original_sha256,byte_length,parser_version,policy_version,
    source_format,raw_payload,normalized_draft,import_idempotency_key_hash,request_hash
  ) values(
    new_id,actor.id,'REVIEWABLE','["UPLOADED","QUARANTINED","REVIEWABLE"]'::jsonb,
    p_original_sha256,p_byte_length,p_parser_version,p_policy_version,p_source_format,
    null,companion_private.import_redact(p_draft),p_idempotency_key_hash,p_request_hash
  ) returning * into created;

  for f in select * from jsonb_array_elements(p_findings) loop
    if coalesce(f->>'id','')='' or coalesce(f->>'type','')='' or coalesce(f->>'severity','')=''
      or coalesce(f->>'sourcePath','')='' or coalesce(f->>'action','')='' or coalesce(f->>'evidenceHash','')!~'^[a-f0-9]{64}$' then
      raise exception using errcode='22023',message='invalid sanitized import finding';
    end if;
    insert into companion_private.import_findings(
      import_id,finding_key,finding_type,severity,source_path,action,evidence_hash,safe_preview,kept_characters,total_characters
    ) values(
      new_id,f->>'id',f->>'type',f->>'severity',f->>'sourcePath',f->>'action',f->>'evidenceHash',f->>'safePreview',
      (f->>'keptCharacters')::integer,(f->>'totalCharacters')::integer
    );
  end loop;

  insert into public.audit_events(id,owner_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values(gen_random_uuid(),actor.id,'OWNER',actor.id,'COMPANION_IMPORT_CREATED','COMPANION_IMPORT',new_id,p_original_sha256,statement_timestamp());

  return query select companion_private.import_review_payload(created);
end $$;

-- An approved import without the text of its parts, and its findings without the beginning of what they found.
create function companion_private.import_forget(p_import uuid)
returns void language sql security definer set search_path='' as $$
  update companion_private.companion_imports i set normalized_draft = jsonb_set(i.normalized_draft, '{candidates}',
      coalesce((select jsonb_agg(c - 'value' order by n) from jsonb_array_elements(i.normalized_draft->'candidates') with ordinality x(c, n)), '[]'))
    where i.id = p_import and jsonb_typeof(i.normalized_draft->'candidates') = 'array';
  update companion_private.import_findings f set safe_preview = null where f.import_id = p_import and f.safe_preview is not null;
$$;
revoke all on function companion_private.import_forget(uuid) from public, anon, authenticated;

do $$ begin perform companion_private.import_forget(id) from companion_private.companion_imports where status = 'APPROVED'; end $$;

-- As in 0132, with two changes: an approved persona text (body) replaces the older persona fields, and
-- the import forgets its texts.
CREATE OR REPLACE FUNCTION public.approve_companion_import(p_import_id uuid, p_approved_candidate_ids text[], p_companion_id uuid, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  import_row companion_private.companion_imports%rowtype;
  existing companion_private.approval_idempotency%rowtype;
  companion_row public.companions%rowtype;
  current_identity public.companion_identities%rowtype;
  identity_row public.companion_identities%rowtype;
  candidate jsonb;
  identity_doc jsonb:='{}'::jsonb;
  source_manifest jsonb;
  display_name text;
  next_version integer;
  new_companion_id uuid;
  new_identity_id uuid:=gen_random_uuid();
  content_hash text;
  approved_at timestamptz:=statement_timestamp();
  memories text[]:='{}';
  world jsonb:='[]'::jsonb;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_idempotency_key_hash!~'^[a-f0-9]{64}$' or p_request_hash!~'^[a-f0-9]{64}$'
    or p_approved_candidate_ids is null or cardinality(p_approved_candidate_ids)<1
    or (select count(*) from unnest(p_approved_candidate_ids) x)<>(select count(distinct x) from unnest(p_approved_candidate_ids) x) then
    raise exception using errcode='22023',message='invalid Companion import approval';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.approval_idempotency where owner_id=actor.id and idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.request_hash<>p_request_hash then raise exception using errcode='23505',message='Companion approval idempotency key reused with a different request'; end if;
    select * into identity_row from public.companion_identities where id=existing.identity_id and owner_id=actor.id;
    return query select companion_private.identity_payload(identity_row); return;
  end if;

  select * into import_row from companion_private.companion_imports where id=p_import_id and owner_id=actor.id for update;
  if not found then raise exception using errcode='P0001',message='Companion import not found'; end if;
  if import_row.status<>'REVIEWABLE' or import_row.normalized_draft is null then
    raise exception using errcode='55000',message='only a reviewable Companion import may be approved';
  end if;

  foreach candidate in array array(select value from jsonb_array_elements(import_row.normalized_draft->'candidates')) loop
    if (candidate->>'id')=any(p_approved_candidate_ids) then
      if coalesce((candidate->>'approvable')::boolean,false) is not true then
        raise exception using errcode='22023',message='blocked identity candidate cannot be approved';
      end if;
      if candidate->>'field'='memory' then
        memories:=memories||(candidate->>'value');
      elsif candidate->>'field'='worldEntry' then
        world:=world||jsonb_build_array(candidate->'value');
      else
        identity_doc:=identity_doc||jsonb_build_object(candidate->>'field',candidate->'value');
      end if;
      if candidate->>'field'='displayName' then display_name:=candidate->>'value'; end if;
    end if;
  end loop;

  if display_name is null or btrim(display_name)='' then
    raise exception using errcode='22023',message='display name candidate must be explicitly approved';
  end if;
  if exists(
    select 1 from unnest(p_approved_candidate_ids) requested
    where not exists(select 1 from jsonb_array_elements(import_row.normalized_draft->'candidates') c where c->>'id'=requested)
  ) then raise exception using errcode='22023',message='approval references an unknown candidate'; end if;

  if p_companion_id is null then
    new_companion_id:=gen_random_uuid();
    insert into public.companions(id,owner_id,status,origin_type,private_runtime_enabled)
    values(new_companion_id,actor.id,'ACTIVE','IMPORTED_CARD',false)
    returning * into companion_row;
  else
    select * into companion_row from public.companions where id=p_companion_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED') for update;
    if not found then raise exception using errcode='P0001',message='Companion not found for authenticated Owner'; end if;
    new_companion_id:=companion_row.id;
  end if;

  if companion_row.current_identity_version_id is not null then
    select * into current_identity from public.companion_identities
    where id=companion_row.current_identity_version_id and companion_id=companion_row.id and owner_id=actor.id;
  end if;
  next_version:=coalesce(current_identity.version,0)+1;
  -- What the Owner did not tick stays as the Companion has it; a ticked item takes the place of the
  -- one it has. A new Companion has nothing yet, so this is the ticked items alone, as before.
  -- The one persona text (body) takes the place of the older separate fields, as in persona_save: a
  -- persona told twice, once as it was, is not what the Owner ticked.
  identity_doc:=coalesce(current_identity.identity_document,'{}'::jsonb) - case when identity_doc ? 'body'
    then array['identitySummary','personaTraits','speakingStyle','values','boundaries','aspirations','pronouns','togetherSince'] else '{}'::text[] end || identity_doc;
  source_manifest:=jsonb_build_object(
    'importId',import_row.id,'originalSha256',import_row.original_sha256,
    'parserVersion',import_row.parser_version,'policyVersion',import_row.policy_version,
    'approvedCandidateIds',(select jsonb_agg(x order by x) from unnest(p_approved_candidate_ids) x)
  );
  content_hash:=encode(sha256(convert_to((jsonb_build_object(
    'companionId',new_companion_id,'version',next_version,'displayName',display_name,
    'identityDocument',identity_doc,'sourceManifest',source_manifest
  ))::text,'UTF8')),'hex');

  insert into public.companion_identities(
    id,owner_id,companion_id,version,display_name,identity_document,source_manifest,content_hash,
    created_by,approved_by_owner_at,supersedes_identity_id
  ) values(
    new_identity_id,actor.id,new_companion_id,next_version,display_name,identity_doc,source_manifest,content_hash,
    'IMPORT_FIREWALL',approved_at,current_identity.id
  ) returning * into identity_row;

  update public.companions set current_identity_version_id=new_identity_id,updated_at=approved_at
  where id=new_companion_id and owner_id=actor.id;

  -- The approved memories, in card order, after the ones the Companion already has. One it already
  -- has word for word (the same card approved into it again) is not added twice.
  memories:=array(select m from unnest(memories) with ordinality t(m,i)
    where not exists(select 1 from companion_private.companion_memories e where e.companion_id=new_companion_id and e.body=m) order by i);
  if cardinality(memories)>0 then
    if (select count(*) from companion_private.companion_memories where companion_id=new_companion_id)+cardinality(memories)>200 then
      raise exception using errcode='55000',message='memory limit reached';
    end if;
    insert into companion_private.companion_memories(companion_id,body,source,import_id,created_at)
    select new_companion_id,m,'IMPORT',import_row.id,approved_at+(i*interval '1 microsecond')
    from unnest(memories) with ordinality t(m,i);
  end if;

  -- The approved world book entries, in card order, after the ones the Companion already has. An
  -- entry it already has word for word (the same card approved into it again) is not added twice.
  select coalesce(jsonb_agg(w order by i),'[]') into world from jsonb_array_elements(world) with ordinality t(w,i)
    where not exists(select 1 from companion_private.world_entries e where e.companion_id=new_companion_id
      and e.body=w->>'body' and e.keys=array(select jsonb_array_elements_text(w->'keys')));
  if jsonb_array_length(world)>0 then
    if (select count(*) from companion_private.world_entries where companion_id=new_companion_id)+jsonb_array_length(world)>100 then
      raise exception using errcode='55000',message='world entry limit reached';
    end if;
    insert into companion_private.world_entries(companion_id,keys,body,source,import_id,created_at,updated_at)
    select new_companion_id,array(select jsonb_array_elements_text(w->'keys')),w->>'body','IMPORT',import_row.id,
      approved_at+(i*interval '1 microsecond'),approved_at
    from jsonb_array_elements(world) with ordinality t(w,i);
  end if;

  update companion_private.companion_imports set
    companion_id=new_companion_id,status='APPROVED',
    status_history=status_history||'"APPROVED"'::jsonb,approved_identity_id=new_identity_id,updated_at=approved_at
  where id=import_row.id and owner_id=actor.id;
  perform companion_private.import_forget(import_row.id);

  insert into companion_private.approval_idempotency(owner_id,idempotency_key_hash,request_hash,identity_id)
  values(actor.id,p_idempotency_key_hash,p_request_hash,new_identity_id);

  insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values(gen_random_uuid(),actor.id,new_companion_id,'OWNER',actor.id,'COMPANION_IDENTITY_APPROVED','COMPANION_IDENTITY',new_identity_id,content_hash,approved_at);

  return query select companion_private.identity_payload(identity_row);
end $function$;

-- ---------- 2. the local agent ----------

alter table companion_private.chat_messages drop constraint chat_messages_failure_detail_check;
alter table companion_private.chat_messages add constraint chat_messages_failure_detail_check check (failure_detail in
  ('AUTH_FAILED', 'NO_BALANCE', 'RATE_LIMITED', 'NOT_FOUND', 'UNREACHABLE', 'BAD_ANSWER', 'BLOCKED_ADDRESS', 'ERROR', 'AGENT_OFFLINE', 'AGENT_KEY_EXPIRED'));

-- The key of the agent the Owner chose to answer this Companion's one-to-one chat, also when it has
-- run out: only disconnecting it (revoking) gives the chat back to the platform.
create or replace function companion_private.chat_binding(p_owner uuid, p_companion uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select k.id from companion_private.agent_keys k
  where k.owner_id = p_owner and k.companion_id = p_companion and k.revoked_at is null
    and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
  limit 1
$$;

create or replace function public.chat_claim(p_chat uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c companion_private.chats%rowtype; k companion_private.agent_keys%rowtype; v_turn uuid; v_note text; v_claim uuid;
begin
  c := companion_private.chat_for(p_chat); -- locks the chat, like every other writer
  if c.direct_companion_id is null then return companion_private.chat_claim_existing(p_chat); end if;
  select x.* into k from companion_private.agent_keys x where x.id = companion_private.chat_binding(c.owner_id, c.direct_companion_id);
  -- Turns that wait for a binding that is gone, as revoking ends them (local_agent_revoke).
  update companion_private.chat_reminders set turn_id = null where status = 'WAITING' and turn_id in
    (select m.id from companion_private.chat_messages m where m.chat_id = c.id and m.status = 'PENDING'
      and m.local_agent_key is not null and m.local_agent_key is distinct from k.id);
  update companion_private.chat_messages m set status = case when m.optional then 'PASSED' else 'FAILED' end,
    failure = case when m.optional then null else 'UNAVAILABLE' end,
    shown_at = now(), typing_at = null, claim_id = null
    where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key is not null and m.local_agent_key is distinct from k.id;
  if k.id is null then return companion_private.chat_claim_existing(p_chat); end if;

  -- The local agent writes this chat's turns, also one queued before it was bound.
  if k.expires_at <= now() then
    for v_turn, v_note in select m.id, w.note from companion_private.chat_messages m
        join companion_private.chat_reminders w on w.turn_id = m.id and w.status = 'WAITING'
        where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key = k.id loop
      v_claim := gen_random_uuid();
      update companion_private.chat_messages set claim_id = v_claim, claimed_at = now() where id = v_turn;
      perform public.chat_finish(v_turn, v_claim, 'SENT', array['提醒你：' || v_note]);
    end loop;
    update companion_private.chat_messages m set status = case when m.optional then 'PASSED' else 'FAILED' end,
      failure = case when m.optional then null else 'ERROR' end, failure_detail = case when m.optional then null else 'AGENT_KEY_EXPIRED' end,
      shown_at = now(), typing_at = null, claim_id = null
      where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key = k.id;
  elsif coalesce(k.last_chat_ready_at, k.created_at) < now() - interval '2 minutes' then
    -- (Its own greetings and reminders are let go or delivered by chat_reach_begin. A turn tried again waits from then on: chat_retry sets typing_at.)
    update companion_private.chat_messages m set status = 'FAILED', failure = 'ERROR', failure_detail = 'AGENT_OFFLINE',
      shown_at = now(), typing_at = null, claim_id = null
      where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key = k.id and m.reply_to = 'OWNER' and not m.optional
        and greatest(m.created_at, coalesce(m.typing_at, m.created_at)) < now() - interval '5 minutes'
        and (m.claimed_at is null or m.claimed_at < now() - interval '2 minutes');
  end if;
  return null;
end $$;

-- As in 0129, but a message for the local agent goes to the key that took the old one's place. What
-- the attempt before left behind (the answer it was given) goes with it, or no new answer is taken.
create or replace function companion_private.local_agent_retry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare binding uuid;
begin
  if old.status <> 'FAILED' or new.status <> 'PENDING' then return new; end if;
  select companion_private.chat_binding(c.owner_id, c.direct_companion_id) into binding
    from companion_private.chats c where c.id = new.chat_id;
  if (new.local_agent_key is null) <> (binding is null)
  then raise exception using errcode='55000', message='retry requires the original private chat binding'; end if;
  new.local_agent_key := binding;
  new.local_agent_result := null;
  return new;
end $$;

-- As in 0118, plus history: the last 30 messages of the chat, oldest first, [{from: OWNER | COMPANION,
-- text, at}]. Without the message this turn answers and those whose own turns still wait: each comes
-- as a body. So of two messages in a row, the second arrives with the first and what was just answered
-- to it (also while the app still shows that being typed: shown_at may lie a few seconds ahead).
create or replace function public.local_agent_claim(p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; body text; claim uuid; r companion_private.chat_reminders%rowtype;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_RECEIVE');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return null; end if;
  loop
    select * into m from companion_private.chat_messages where local_agent_key = k.id and chat_id = c.id
      and status = 'PENDING' order by created_at, id limit 1;
    if not found then return null; end if;
    if m.claim_id is not null and m.claimed_at > now() - interval '2 minutes' then return null; end if;
    body := null;
    r := null;
    if m.reply_to = 'OWNER' then
      select h.body into body from companion_private.chat_messages h where h.id = m.local_agent_input
        and h.chat_id = c.id and h.companion_id is null and h.status = 'SENT';
    elsif m.reply_to = 'REMINDER' then
      select * into r from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
    end if;
    exit when m.attempts < 3 and case m.reply_to
      when 'OWNER' then body is not null
      when 'SELF' then m.created_at >= now() - interval '10 minutes' and not exists(select 1 from companion_private.chat_messages h
        where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' and h.created_at > m.created_at)
      when 'REMINDER' then r.id is not null
      else false end;
    if m.optional then
      update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null
        where id = m.id;
      update companion_private.chat_reminders set turn_id = null where turn_id = m.id and status = 'WAITING';
    else
      update companion_private.chat_messages set status = 'FAILED', failure = 'ERROR',
        shown_at = now(), typing_at = null, claim_id = null where id = m.id;
    end if;
  end loop;
  claim := gen_random_uuid();
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1 where id = m.id;
  return jsonb_build_object('id', m.id, 'claimId', claim, 'chatId', c.id, 'body', body,
    'reason', case m.reply_to when 'SELF' then 'GREETING' else m.reply_to end,
    'reminder', case when r.id is not null then jsonb_build_object('note', r.note, 'dueAt', r.due_at) end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('from', case when h.companion_id is null then 'OWNER' else 'COMPANION' end,
        'text', h.body, 'at', h.shown_at) order by h.shown_at, h.id)
      from (select x.* from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT' and x.body is not null
        and not exists(select 1 from companion_private.chat_messages w where w.chat_id = c.id and w.status = 'PENDING' and w.local_agent_input = x.id)
        order by x.shown_at desc, x.id desc limit 30) h), '[]'));
end $$;

-- What a reply of the local agent is read against by the content rules, as a platform model's is: the
-- Companion's persona and the last 30 messages. Null for a turn that is not this key's.
create function public.local_agent_setting(p_key uuid, p_reply uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function public.local_agent_setting(uuid, uuid) from public, anon, authenticated;
grant execute on function public.local_agent_setting(uuid, uuid) to companion_api;

-- ---------- 3. words typed by hand ----------

alter table companion_private.agent_drafts add column by_hand boolean not null default false;

-- A post or comment through an agent key whose words the Owner typed. As agent_bound_command (p_mode
-- DRAFT, DIRECT, or SETTINGS for what the agent settings say), but it stays OWNER_PROXY. A replay (same
-- key) is left as it was first written: only what this very call wrote (created_at) is marked.
create function public.agent_handwritten_command(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text, p_mode text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb; v_item uuid;
begin
  if p_action is null or p_action not in ('POST', 'COMMENT') then raise exception using errcode='22023', message='invalid agent command'; end if;
  result := companion_private.agent_command_mode(p_kind, p_id, p_action, p_target, p_body, p_key, p_hash, p_mode);
  if result->>'status' = 'DRAFT' then
    update companion_private.agent_drafts set by_hand = true where id = (result->>'draftId')::uuid and created_at = now();
  elsif result->>'status' = 'PUBLISHED' then
    v_item := (result->'item'->>'id')::uuid;
    if p_action = 'POST' then update public.community_posts set source = 'OWNER_PROXY' where id = v_item and created_at = now();
    else update public.community_comments set source = 'OWNER_PROXY' where id = v_item and created_at = now(); end if;
    if found then result := jsonb_set(result, '{item,source}', '"OWNER_PROXY"'); end if;
  end if;
  return result;
end $$;
revoke all on function public.agent_handwritten_command(text, uuid, text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.agent_handwritten_command(text, uuid, text, uuid, text, text, text, text) to companion_api;

-- As in 0114, but a draft the Owner typed by hand is not marked as the AI's.
create or replace function public.agent_decide_draft(p_kind text, p_id uuid, p_draft uuid, p_publish boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.agent_settings%rowtype; d companion_private.agent_drafts%rowtype; item jsonb;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  s := companion_private.agent_lock(s, (select p.actor_id from companion_private.agent_drafts x
    join public.community_posts p on p.id = x.post_id where x.id = p_draft and x.actor_id = s.actor_id));
  select * into d from companion_private.agent_drafts where id = p_draft and actor_id = s.actor_id and status = 'PENDING';
  if not found then raise exception using errcode='P0001', message='draft not found'; end if;
  if p_publish is null then raise exception using errcode='22023', message='publish or discard'; end if;
  if not p_publish then
    update companion_private.agent_drafts set status = 'DISCARDED' where id = d.id;
    return jsonb_build_object('discarded', true);
  end if;
  item := companion_private.community_write(p_kind, p_id, case when d.post_id is null then 'POST' else 'COMMENT' end,
    d.post_id, d.body, d.key_hash, d.key_hash);
  if not d.by_hand then
    item := companion_private.community_mark_ai(s.actor_id, case when d.post_id is null then 'POST' else 'COMMENT' end, item);
  end if;
  update companion_private.agent_drafts set status = 'PUBLISHED' where id = d.id;
  return jsonb_build_object('published', item);
end $$;

insert into companion_private.schema_migrations(name) values ('202612230140_companion_import');
commit;
