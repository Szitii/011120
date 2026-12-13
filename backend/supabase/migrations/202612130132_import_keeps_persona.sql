begin;

-- 更新导入资料 (approving an import into a Companion the Owner already has) made the new identity
-- version out of the ticked items alone. The app ticks only the name by default, so a rename, which
-- has no other way, threw away the persona: the one text (body), the example dialogue and every
-- other field were not in the current version any more. The earlier versions were kept, but the app
-- has no way back to them.
--
-- Now the new version starts from the current one and the ticked items are put over it: what was not
-- ticked stays. Memories and world book entries were already added to what the Companion has.
--
-- A Companion whose persona is one text (body, 0119) can so get a ticked 简介 or 性格 beside it. The
-- API server tells the models, and shows the Owner, the one text and then those fields (prompt.ts,
-- persona and personaTexts); the next save of the persona in the app makes one text of it again
-- (persona_save takes the separate fields out).
--
-- The function is the one from 0129 with one line added (identity_doc := current || ticked).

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
  identity_doc:=coalesce(current_identity.identity_document,'{}'::jsonb)||identity_doc;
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

  insert into companion_private.approval_idempotency(owner_id,idempotency_key_hash,request_hash,identity_id)
  values(actor.id,p_idempotency_key_hash,p_request_hash,new_identity_id);

  insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values(gen_random_uuid(),actor.id,new_companion_id,'OWNER',actor.id,'COMPANION_IDENTITY_APPROVED','COMPANION_IDENTITY',new_identity_id,content_hash,approved_at);

  return query select companion_private.identity_payload(identity_row);
end $function$;

insert into companion_private.schema_migrations(name) values ('202612130132_import_keeps_persona');
commit;
